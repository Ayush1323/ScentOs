import { Controller, Delete, Get, HttpCode, HttpStatus, Injectable, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Prisma } from '@scent/database';
import { hashSecret, randomClaimCode, verifySecret } from '@scent/database';
import { controlsFor, describeStatus, supportedActions, type DeviceCapabilities } from '@scent/device-core';
import { Permission, type CommandStatus } from '@scent/shared-types';
import { commandSchema, parsePairingQr, registerDeviceSchema, updateDeviceSchema, z, type RegisterDeviceInput } from '@scent/validation';
import { AppError, ApiZodBody, PrismaService, UuidPipe, ZBody, badRequest, conflict, forbidden, notFound } from '../common/core';
import { AccessService, Member, RequirePermissions, type MemberContext } from '../common/access';
import { AuditService } from '../audit/audit';
import { CommandEngine } from '../device-commands/command-engine';
import { IotService } from '../iot/iot.service';
import { NotificationsService } from '../notifications/notifications';

const CONFIG_ACTIONS = new Set(['workDuration.set', 'interval.set', 'schedule.set', 'schedule.clear', 'config.reset', 'device.restart']);

const pairSchema = registerDeviceSchema.partial({ serialNumber: true, claimCode: true }).extend({
  qr: z.string().max(500).optional(),
});

export const deviceInclude = {
  model: { include: { manufacturer: true } },
  location: { select: { id: true, name: true, type: true } },
  groups: { include: { group: { select: { id: true, name: true } } } },
  fragrance: { select: { id: true, name: true, family: true } },
  capability: true,
  gateway: { include: { device: { select: { id: true, name: true, serialNumber: true, connectionState: true } } } },
} satisfies Prisma.DeviceInclude;

type DeviceWithIncludes = Prisma.DeviceGetPayload<{ include: typeof deviceInclude }>;

export function presentDevice(d: DeviceWithIncludes) {
  const caps = (d.capability?.capabilities ?? d.model.capabilities) as DeviceCapabilities;
  const state = (d.state ?? {}) as Record<string, unknown>;
  return {
    id: d.id,
    name: d.name,
    serialNumber: d.serialNumber,
    simulated: d.simulated,
    manufacturer: { code: d.model.manufacturer.code, name: d.model.manufacturer.name },
    model: { id: d.model.id, code: d.model.code, name: d.model.name, verificationStatus: d.model.verificationStatus, protocol: d.model.protocol },
    connectionType: d.connectionType,
    connectionState: d.connectionState,
    // Operating state only applies to devices that can be switched on/off (not e.g. gateways).
    operatingState: d.errorCode
      ? 'ERROR'
      : !caps.power
        ? 'NOT_APPLICABLE'
        : state.power === true
          ? state.paused ? 'PAUSED' : 'ACTIVE'
          : state.power === false ? 'INACTIVE' : 'UNKNOWN',
    state,
    errorCode: d.errorCode,
    lastSeenAt: d.lastSeenAt,
    firmwareVersion: d.firmwareVersion,
    location: d.location,
    groups: d.groups.map((g) => g.group),
    fragrance: d.fragrance,
    gateway: d.gateway?.device ?? null,
    capabilities: caps,
    controls: controlsFor(caps),
    liquidLevel: caps.liquidLevel
      ? { percent: d.liquidLevelPercent, source: d.liquidLevelSource, at: d.liquidLevelAt, lowThresholdPercent: caps.liquidLevel.lowThresholdPercent }
      : null,
    notes: d.notes,
    purchaseDate: d.purchaseDate,
    warrantyUntil: d.warrantyUntil,
    createdAt: d.createdAt,
  };
}

@Injectable()
export class DevicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly iot: IotService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Claim-code pairing: proves physical possession/ownership of a provisioned SPP/1 device. */
  async register(m: MemberContext, input: RegisterDeviceInput) {
    this.access.assertLocationAssignable(m, input.locationId);
    if (input.locationId) {
      const loc = await this.prisma.location.findFirst({ where: { id: input.locationId, organizationId: m.organizationId } });
      if (!loc) throw badRequest('INVALID_LOCATION', 'Location not found');
    }
    if (input.manufacturerCode) {
      const model = await this.prisma.deviceModel.findFirst({
        where: { manufacturer: { code: input.manufacturerCode }, ...(input.modelCode ? { code: input.modelCode } : {}) },
      });
      if (!model) {
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'UNSUPPORTED_MODEL',
          'This manufacturer/model has no verified integration yet. It cannot be added until its protocol is documented and tested.');
      }
    }
    const prov = await this.prisma.provisionedDevice.findUnique({ where: { serialNumber: input.serialNumber }, include: { model: { include: { manufacturer: true } } } });
    if (!prov) {
      throw new AppError(HttpStatus.NOT_FOUND, 'DEVICE_NOT_FOUND',
        'No supported device with this serial number was found. Check the serial number, or the model may not be supported yet.');
    }
    if (input.modelCode && prov.model.code !== input.modelCode) throw badRequest('MODEL_MISMATCH', `This serial belongs to a ${prov.model.name}`);
    if (prov.claimedAt || (await this.prisma.device.findUnique({ where: { serialNumber: prov.serialNumber } }))) {
      throw conflict('ALREADY_REGISTERED', 'This device is already registered to an account. Ask its owner to remove or transfer it.');
    }
    if (!(await verifySecret(input.claimCode, prov.claimCodeHash))) {
      await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'device.pairing_failed', entityType: 'ProvisionedDevice', entityId: prov.id });
      throw badRequest('PAIRING_FAILED', 'The claim code does not match this device. Check the label or QR code.');
    }
    // Gateway child? Link it to the gateway if that gateway belongs to this organization.
    const gatewayDevice = await this.prisma.device.findFirst({
      where: { organizationId: m.organizationId, asGateway: { isNot: null }, serialNumber: { not: prov.serialNumber } },
      include: { asGateway: true },
    });
    let gatewayId: string | null = null;
    if (gatewayDevice) {
      const gwProv = await this.prisma.provisionedDevice.findUnique({ where: { serialNumber: gatewayDevice.serialNumber } });
      if (gwProv?.aclSerials.includes(prov.serialNumber)) gatewayId = gatewayDevice.asGateway!.id;
    }
    const isGateway = prov.model.connectionTypes.includes('GATEWAY') && prov.model.adapterId === 'gateway-mqtt';
    const device = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.provisionedDevice.updateMany({ where: { id: prov.id, claimedAt: null }, data: { claimedAt: new Date() } });
      if (claimed.count === 0) throw conflict('ALREADY_REGISTERED', 'This device was just registered by someone else');
      return tx.device.create({
        data: {
          organizationId: m.organizationId,
          modelId: prov.modelId,
          serialNumber: prov.serialNumber,
          name: input.name ?? `${prov.model.name.split(' (')[0]} ${prov.serialNumber.slice(-4)}`,
          locationId: input.locationId ?? null,
          simulated: prov.simulated,
          connectionType: gatewayId ? 'GATEWAY' : prov.simulated ? 'SIMULATED' : 'MQTT',
          gatewayId,
          registeredById: m.userId,
          capability: { create: { capabilities: prov.model.capabilities as Prisma.InputJsonValue } },
          connections: { create: { type: gatewayId ? 'GATEWAY' : 'MQTT', address: prov.mqttUsername } },
          ...(isGateway ? { asGateway: { create: {} } } : {}),
        },
        include: deviceInclude,
      });
    });
    await this.iot.refreshTopology();
    // Connection test: use what the transport currently knows (retained availability).
    const status = await this.iot.transport.getStatus({
      serialNumber: device.serialNumber, manufacturerCode: prov.model.manufacturer.code, modelCode: prov.model.code, simulated: device.simulated,
    });
    if (status.connection !== 'UNKNOWN') await this.iot.setConnection(device.serialNumber, status.connection === 'ONLINE', 'paired');
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'device.registered', entityType: 'Device', entityId: device.id, metadata: { serialNumber: device.serialNumber } });
    await this.notifications.notify({
      organizationId: m.organizationId, type: 'CONFIG_CHANGE', severity: 'INFO', title: `${device.name} added`,
      body: `${device.simulated ? 'Simulated device' : 'Device'} ${device.serialNumber} was registered.`, data: { deviceId: device.id }, locationId: device.locationId, roles: ['OWNER', 'MANAGER'],
    });
    const fresh = await this.prisma.device.findUniqueOrThrow({ where: { id: device.id }, include: deviceInclude });
    return {
      device: presentDevice(fresh),
      connectionTest: {
        state: fresh.connectionState,
        message: fresh.connectionState === 'ONLINE' ? 'Device is online and reachable' : 'Device registered but not online yet. Make sure it is powered and connected.',
      },
    };
  }
}

@ApiTags('devices')
@ApiBearerAuth()
@Controller('devices')
export class DevicesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly devices: DevicesService,
    private readonly commands: CommandEngine,
    private readonly iot: IotService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions(Permission.DEVICES_READ)
  async list(
    @Member() m: MemberContext,
    @Query('q') q?: string,
    @Query('locationId') locationId?: string,
    @Query('groupId') groupId?: string,
    @Query('connectionState') connectionState?: string,
    @Query('status') status?: string,
    @Query('sort') sort = 'name',
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
  ) {
    const scopeLocations = locationId ? await this.access.expandLocations(m.organizationId, [locationId]) : null;
    const where: Prisma.DeviceWhereInput = {
      AND: [
        this.access.deviceWhere(m),
        q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { serialNumber: { contains: q, mode: 'insensitive' } }] } : {},
        scopeLocations ? { locationId: { in: [...scopeLocations] } } : {},
        groupId ? { groups: { some: { groupId } } } : {},
        connectionState && ['ONLINE', 'OFFLINE', 'UNKNOWN'].includes(connectionState) ? { connectionState: connectionState as 'ONLINE' } : {},
        status === 'error' ? { errorCode: { not: null } } : {},
        status === 'active' ? { state: { path: ['power'], equals: true } } : {},
        status === 'inactive' ? { NOT: { state: { path: ['power'], equals: true } } } : {},
      ],
    };
    const orderBy: Prisma.DeviceOrderByWithRelationInput =
      sort === 'recent' ? { createdAt: 'desc' } : sort === 'lastSeen' ? { lastSeenAt: { sort: 'desc', nulls: 'last' } } : { name: 'asc' };
    const p = Math.max(1, Number(page) || 1);
    const size = Math.min(100, Math.max(1, Number(pageSize) || 50));
    const [items, total] = await Promise.all([
      this.prisma.device.findMany({ where, include: deviceInclude, orderBy, skip: (p - 1) * size, take: size }),
      this.prisma.device.count({ where }),
    ]);
    return { items: items.map(presentDevice), total, page: p, pageSize: size };
  }

  @Post('register')
  @RequirePermissions(Permission.DEVICES_MANAGE)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiZodBody(registerDeviceSchema)
  register(@Member() m: MemberContext, @ZBody(registerDeviceSchema) body: RegisterDeviceInput) {
    return this.devices.register(m, body);
  }

  /** Pairing from a scanned QR code (scentos://pair?serial=…&code=…) or serial + claim code. */
  @Post('pair')
  @RequirePermissions(Permission.DEVICES_MANAGE)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiZodBody(pairSchema)
  pair(@Member() m: MemberContext, @ZBody(pairSchema) body: z.infer<typeof pairSchema>) {
    let serialNumber = body.serialNumber;
    let claimCode = body.claimCode;
    if (body.qr) {
      const parsed = parsePairingQr(body.qr);
      if (!parsed) throw badRequest('QR_UNRECOGNISED', 'This QR code is not a ScentOS pairing code');
      serialNumber = parsed.serialNumber;
      claimCode = parsed.claimCode;
    }
    const input = registerDeviceSchema.safeParse({ ...body, serialNumber, claimCode });
    if (!input.success) throw badRequest('PAIRING_INFO_INVALID', input.error.issues.map((i) => i.message).join('; '));
    return this.devices.register(m, input.data);
  }

  /** Online SPP/1 devices seen on the local broker that are not yet registered (dev/simulator only). */
  @Get('discover/network')
  @RequirePermissions(Permission.DEVICES_MANAGE)
  async discover() {
    const seen = await this.iot.transport.discover();
    const serials = seen.map((s) => s.id);
    const [registered, provisioned] = await Promise.all([
      this.prisma.device.findMany({ where: { serialNumber: { in: serials } }, select: { serialNumber: true } }),
      this.prisma.provisionedDevice.findMany({ where: { serialNumber: { in: serials }, simulated: true }, include: { model: true } }),
    ]);
    const taken = new Set(registered.map((r) => r.serialNumber));
    return provisioned
      .filter((p) => !taken.has(p.serialNumber))
      .map((p) => ({ serialNumber: p.serialNumber, model: p.model.name, modelCode: p.model.code, simulated: p.simulated, transport: 'MQTT' }));
  }

  @Get(':id')
  @RequirePermissions(Permission.DEVICES_READ)
  async get(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    await this.access.assertDevice(m, id);
    const d = await this.prisma.device.findUniqueOrThrow({ where: { id }, include: deviceInclude });
    const [plans, lastTelemetry, recentCommands, faultCodes] = await Promise.all([
      this.prisma.maintenancePlan.findMany({ where: { deviceId: id }, orderBy: { nextDueAt: 'asc' } }),
      this.prisma.deviceTelemetry.findFirst({ where: { deviceId: id }, orderBy: { at: 'desc' } }),
      this.prisma.deviceCommand.findMany({ where: { deviceId: id }, orderBy: { createdAt: 'desc' }, take: 10, include: { requestedBy: { select: { fullName: true } } } }),
      d.errorCode ? this.prisma.faultCode.findMany({ where: { modelId: d.modelId, code: d.errorCode } }) : [],
    ]);
    return {
      ...presentDevice(d),
      maintenancePlans: plans,
      lastTelemetry: lastTelemetry ? { ...lastTelemetry, id: lastTelemetry.id.toString() } : null,
      recentCommands: recentCommands.map((c) => ({ ...c, statusText: describeStatus(c.status as CommandStatus) })),
      activeFault: faultCodes[0] ?? null,
      firmwareUpdate: { method: d.model.firmwareUpdateMethod, available: false, note: 'Only manufacturer-approved firmware updates are supported. None is registered for this model.' },
    };
  }

  @Patch(':id')
  @RequirePermissions(Permission.DEVICES_MANAGE)
  @ApiZodBody(updateDeviceSchema)
  async update(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @ZBody(updateDeviceSchema) body: Record<string, unknown>) {
    const device = await this.access.assertDevice(m, id);
    if ('locationId' in body) {
      this.access.assertLocationAssignable(m, body.locationId as string | null);
      if (body.locationId && !(await this.prisma.location.findFirst({ where: { id: body.locationId as string, organizationId: m.organizationId } }))) {
        throw badRequest('INVALID_LOCATION', 'Location not found');
      }
    }
    if (body.fragranceTypeId && !(await this.prisma.fragranceType.findFirst({ where: { id: body.fragranceTypeId as string, organizationId: m.organizationId } }))) {
      throw badRequest('INVALID_FRAGRANCE', 'Fragrance not found');
    }
    const data: Prisma.DeviceUncheckedUpdateInput = {
      ...body,
      purchaseDate: body.purchaseDate === undefined ? undefined : body.purchaseDate ? new Date(body.purchaseDate as string) : null,
      warrantyUntil: body.warrantyUntil === undefined ? undefined : body.warrantyUntil ? new Date(body.warrantyUntil as string) : null,
    };
    const updated = await this.prisma.device.update({ where: { id }, data, include: deviceInclude });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'device.updated', entityType: 'Device', entityId: id, metadata: { before: { name: device.name, locationId: device.locationId }, changes: body } });
    return presentDevice(updated);
  }

  @Delete(':id')
  @RequirePermissions(Permission.DEVICES_MANAGE)
  async remove(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const device = await this.access.assertDevice(m, id);
    await this.prisma.$transaction([
      this.prisma.device.delete({ where: { id } }),
      this.prisma.provisionedDevice.updateMany({ where: { serialNumber: device.serialNumber }, data: { claimedAt: null } }),
    ]);
    await this.iot.refreshTopology();
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'device.removed', entityType: 'Device', entityId: id, metadata: { serialNumber: device.serialNumber, name: device.name } });
    return { ok: true, note: 'The device was released and can be paired again with its original claim code.' };
  }

  /** Transfer: releases the device and returns a NEW one-time claim code for the next owner. */
  @Post(':id/transfer')
  @RequirePermissions(Permission.DEVICES_MANAGE)
  @HttpCode(200)
  async transfer(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    if (m.role !== 'OWNER') throw forbidden('Only the organization owner can transfer devices');
    const device = await this.access.assertDevice(m, id);
    const transferCode = randomClaimCode();
    await this.prisma.$transaction([
      this.prisma.device.delete({ where: { id } }),
      this.prisma.provisionedDevice.update({ where: { serialNumber: device.serialNumber }, data: { claimedAt: null, claimCodeHash: await hashSecret(transferCode) } }),
    ]);
    await this.iot.refreshTopology();
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'device.transferred', entityType: 'Device', entityId: id, metadata: { serialNumber: device.serialNumber } });
    return { serialNumber: device.serialNumber, transferCode, note: 'Give the serial number and this code to the new owner. The old claim code no longer works.' };
  }

  @Get(':id/capabilities')
  @RequirePermissions(Permission.DEVICES_READ)
  async capabilities(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    await this.access.assertDevice(m, id);
    const d = await this.prisma.device.findUniqueOrThrow({ where: { id }, include: { capability: true, model: true } });
    const caps = (d.capability?.capabilities ?? d.model.capabilities) as DeviceCapabilities;
    return { capabilities: caps, controls: controlsFor(caps), supportedActions: supportedActions(caps), source: d.capability?.source ?? 'MODEL', verificationStatus: d.model.verificationStatus, simulated: d.simulated };
  }

  @Get(':id/status')
  @RequirePermissions(Permission.DEVICES_READ)
  async status(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    await this.access.assertDevice(m, id);
    const d = await this.prisma.device.findUniqueOrThrow({ where: { id }, include: deviceInclude });
    const p = presentDevice(d);
    return { id, connectionState: p.connectionState, operatingState: p.operatingState, state: p.state, errorCode: p.errorCode, lastSeenAt: p.lastSeenAt, liquidLevel: p.liquidLevel, simulated: p.simulated, brokerConnected: this.iot.brokerConnected };
  }

  @Get(':id/diagnostics')
  @RequirePermissions(Permission.DEVICES_READ)
  async diagnostics(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const d = await this.access.assertDevice(m, id);
    const adapter = this.commands.adapters.get(d.model.adapterId);
    const identity = { deviceId: d.id, serialNumber: d.serialNumber, manufacturerCode: d.model.manufacturer.code, modelCode: d.model.code, simulated: d.simulated };
    const diag = adapter ? await adapter.getDiagnostics(identity) : null;
    const [history, failures] = await Promise.all([
      this.prisma.deviceStatusHistory.findMany({ where: { deviceId: id }, orderBy: { at: 'desc' }, take: 20 }),
      this.prisma.deviceCommand.count({ where: { deviceId: id, status: { in: ['FAILED', 'TIMED_OUT'] }, createdAt: { gt: new Date(Date.now() - 86_400_000) } } }),
    ]);
    const invalid = this.iot.invalidMessages.get(d.serialNumber);
    return {
      simulated: d.simulated,
      adapter: { id: d.model.adapterId, version: d.model.adapterVersion, verificationStatus: d.model.verificationStatus },
      checks: [
        ...(diag?.checks ?? [{ name: 'Adapter available', ok: false, detail: d.model.adapterId }]),
        { name: 'Failed/timed-out commands (24h)', ok: failures === 0, detail: String(failures) },
        { name: 'Invalid messages rejected', ok: !invalid, detail: invalid ? `${invalid.count} (last: ${invalid.lastReason})` : '0' },
      ],
      connection: diag?.connection ?? null,
      statusHistory: history.map((h) => ({ ...h, id: h.id.toString() })),
      collectedAt: new Date().toISOString(),
    };
  }

  /** Re-checks connectivity; flushes queued commands if the device is reachable. */
  @Post(':id/reconnect')
  @RequirePermissions(Permission.DEVICES_CONTROL)
  @HttpCode(200)
  async reconnect(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const d = await this.access.assertDevice(m, id);
    const status = await this.iot.transport.getStatus({ serialNumber: d.serialNumber, manufacturerCode: d.model.manufacturer.code, modelCode: d.model.code, simulated: d.simulated });
    if (!this.iot.brokerConnected) return { state: 'UNKNOWN', message: 'The platform cannot reach the MQTT broker right now.' };
    if (status.connection !== 'UNKNOWN') await this.iot.setConnection(d.serialNumber, status.connection === 'ONLINE', 'reconnect check');
    return {
      state: status.connection,
      message: status.connection === 'ONLINE' ? 'Device is reachable.' : 'Device is not reachable. Check power and network, then try again.',
    };
  }

  @Get(':id/history')
  @RequirePermissions(Permission.DEVICES_READ)
  async history(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    await this.access.assertDevice(m, id);
    const [status, commands, maintenance, refills, audit] = await Promise.all([
      this.prisma.deviceStatusHistory.findMany({ where: { deviceId: id }, orderBy: { at: 'desc' }, take: 50 }),
      this.prisma.deviceCommand.findMany({ where: { deviceId: id }, orderBy: { createdAt: 'desc' }, take: 50, include: { requestedBy: { select: { fullName: true } } } }),
      this.prisma.maintenanceRecord.findMany({ where: { deviceId: id }, orderBy: { performedAt: 'desc' }, take: 20, include: { performedBy: { select: { fullName: true } } } }),
      this.prisma.refillRecord.findMany({ where: { deviceId: id }, orderBy: { performedAt: 'desc' }, take: 20 }),
      this.prisma.auditLog.findMany({ where: { organizationId: m.organizationId, entityType: 'Device', entityId: id }, orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);
    return {
      status: status.map((s) => ({ ...s, id: s.id.toString() })),
      commands: commands.map((c) => ({ ...c, statusText: describeStatus(c.status as CommandStatus) })),
      maintenance,
      refills,
      audit: audit.map((a) => ({ ...a, id: a.id.toString() })),
    };
  }

  @Get(':id/telemetry')
  @RequirePermissions(Permission.DEVICES_READ)
  async telemetry(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @Query('hours') hours = '24') {
    await this.access.assertDevice(m, id);
    const since = new Date(Date.now() - Math.min(720, Math.max(1, Number(hours) || 24)) * 3600_000);
    const rows = await this.prisma.deviceTelemetry.findMany({ where: { deviceId: id, at: { gte: since } }, orderBy: { at: 'asc' }, take: 2000 });
    return rows.map((r) => ({ ...r, id: r.id.toString() }));
  }

  @Post(':id/commands')
  @RequirePermissions(Permission.DEVICES_CONTROL)
  @ApiZodBody(commandSchema)
  async command(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @ZBody(commandSchema) body: z.infer<typeof commandSchema>) {
    await this.access.assertDevice(m, id);
    if (CONFIG_ACTIONS.has(body.action) && !this.access.has(m, Permission.DEVICES_CONFIGURE)) {
      throw forbidden('Changing device configuration requires the devices.configure permission');
    }
    const cmd = await this.commands.request({
      organizationId: m.organizationId,
      deviceId: id,
      action: body.action,
      params: body.params,
      idempotencyKey: body.idempotencyKey,
      requestedById: m.userId,
      source: 'USER',
    });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'device.command', entityType: 'Device', entityId: id, metadata: { commandId: cmd.id, action: body.action, params: body.params } });
    return { ...cmd, statusText: describeStatus(cmd.status as CommandStatus) };
  }

  @Get(':id/commands')
  @RequirePermissions(Permission.DEVICES_READ)
  async commandHistory(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @Query('page') page = '1') {
    await this.access.assertDevice(m, id);
    const p = Math.max(1, Number(page) || 1);
    const [items, total] = await Promise.all([
      this.prisma.deviceCommand.findMany({ where: { deviceId: id }, orderBy: { createdAt: 'desc' }, skip: (p - 1) * 30, take: 30, include: { requestedBy: { select: { fullName: true } } } }),
      this.prisma.deviceCommand.count({ where: { deviceId: id } }),
    ]);
    return { items: items.map((c) => ({ ...c, statusText: describeStatus(c.status as CommandStatus) })), total, page: p, pageSize: 30 };
  }
}

@ApiTags('devices')
@ApiBearerAuth()
@Controller('commands')
export class CommandsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly commands: CommandEngine,
  ) {}

  private async load(m: MemberContext, id: string) {
    const cmd = await this.prisma.deviceCommand.findFirst({ where: { id, organizationId: m.organizationId } });
    if (!cmd) throw notFound('Command');
    await this.access.assertDevice(m, cmd.deviceId);
    return cmd;
  }

  @Get(':id')
  @RequirePermissions(Permission.DEVICES_READ)
  async get(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const cmd = await this.load(m, id);
    return { ...cmd, statusText: describeStatus(cmd.status as CommandStatus) };
  }

  @Post(':id/cancel')
  @RequirePermissions(Permission.DEVICES_CONTROL)
  @HttpCode(200)
  async cancel(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    await this.load(m, id);
    return this.commands.cancel(id);
  }
}
