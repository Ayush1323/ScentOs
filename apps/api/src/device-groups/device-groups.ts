import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@scent/database';
import { actionSupported, describeStatus, type DeviceCapabilities } from '@scent/device-core';
import { Permission, TERMINAL_COMMAND_STATUSES, type CommandStatus } from '@scent/shared-types';
import { commandSchema, groupMembersSchema, groupSchema, z } from '@scent/validation';
import { ApiZodBody, PrismaService, UuidPipe, ZBody, ZodValidationPipe, badRequest, forbidden, notFound } from '../common/core';
import { AccessService, Member, RequirePermissions, type MemberContext } from '../common/access';
import { AuditService } from '../audit/audit';
import { CommandEngine } from '../device-commands/command-engine';
import { deviceInclude, presentDevice } from '../devices/devices';

const moveSchema = groupMembersSchema.extend({ targetGroupId: z.string().uuid() });
const updateGroupSchema = groupSchema.partial();

export function summarizeGroupCommand(statuses: Array<CommandStatus | 'UNSUPPORTED' | 'FORBIDDEN' | 'REJECTED'>) {
  const total = statuses.length;
  const succeeded = statuses.filter((s) => s === 'SUCCEEDED').length;
  const failed = statuses.filter((s) => !['SUCCEEDED', 'PENDING', 'QUEUED', 'SENT', 'ACKNOWLEDGED'].includes(s)).length;
  const inProgress = total - succeeded - failed;
  const outcome =
    inProgress > 0 ? 'IN_PROGRESS' : succeeded === total ? 'ALL_SUCCEEDED' : succeeded === 0 ? 'ALL_FAILED' : 'PARTIAL_FAILURE';
  return { total, succeeded, failed, inProgress, outcome };
}

@ApiTags('device-groups')
@ApiBearerAuth()
@Controller('device-groups')
export class DeviceGroupsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly commands: CommandEngine,
    private readonly audit: AuditService,
  ) {}

  private groupWhere(m: MemberContext): Prisma.DeviceGroupWhereInput {
    return { organizationId: m.organizationId, ...(m.locationScope ? { locationId: { in: [...m.locationScope] } } : {}) };
  }

  private async load(m: MemberContext, id: string) {
    const g = await this.prisma.deviceGroup.findFirst({ where: { id, ...this.groupWhere(m) } });
    if (!g) throw notFound('Group');
    return g;
  }

  @Get()
  @RequirePermissions(Permission.GROUPS_READ)
  async list(@Member() m: MemberContext) {
    const groups = await this.prisma.deviceGroup.findMany({
      where: this.groupWhere(m),
      include: { location: { select: { id: true, name: true } }, members: { include: { device: { select: { connectionState: true, state: true, errorCode: true } } } } },
      orderBy: { name: 'asc' },
    });
    return groups.map((g) => ({
      id: g.id,
      name: g.name,
      description: g.description,
      location: g.location,
      deviceCount: g.members.length,
      online: g.members.filter((x) => x.device.connectionState === 'ONLINE').length,
      active: g.members.filter((x) => (x.device.state as Record<string, unknown>)?.power === true).length,
      errors: g.members.filter((x) => x.device.errorCode).length,
      createdAt: g.createdAt,
    }));
  }

  @Post()
  @RequirePermissions(Permission.GROUPS_MANAGE)
  @ApiZodBody(groupSchema)
  async create(@Member() m: MemberContext, @ZBody(groupSchema) body: z.infer<typeof groupSchema>) {
    this.access.assertLocationAssignable(m, body.locationId);
    const g = await this.prisma.deviceGroup.create({ data: { ...body, organizationId: m.organizationId } });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'group.created', entityType: 'DeviceGroup', entityId: g.id, metadata: body });
    return g;
  }

  @Get(':id')
  @RequirePermissions(Permission.GROUPS_READ)
  async get(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const g = await this.load(m, id);
    const devices = await this.prisma.device.findMany({ where: { ...this.access.deviceWhere(m), groups: { some: { groupId: id } } }, include: deviceInclude, orderBy: { name: 'asc' } });
    const schedules = await this.prisma.schedule.findMany({ where: { organizationId: m.organizationId, targetType: 'GROUP', targetId: id }, include: { rules: true } });
    const recentCommands = await this.prisma.groupCommand.findMany({ where: { groupId: id }, orderBy: { createdAt: 'desc' }, take: 5, include: { commands: { select: { status: true } } } });
    return {
      ...g,
      devices: devices.map(presentDevice),
      schedules,
      recentCommands: recentCommands.map((c) => ({ id: c.id, action: c.action, params: c.params, createdAt: c.createdAt, ...summarizeGroupCommand(c.commands.map((x) => x.status as CommandStatus)) })),
    };
  }

  @Patch(':id')
  @RequirePermissions(Permission.GROUPS_MANAGE)
  @ApiZodBody(updateGroupSchema)
  async update(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @ZBody(updateGroupSchema) body: Record<string, unknown>) {
    await this.load(m, id);
    if ('locationId' in body) this.access.assertLocationAssignable(m, body.locationId as string | null);
    const g = await this.prisma.deviceGroup.update({ where: { id }, data: body });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'group.updated', entityType: 'DeviceGroup', entityId: id, metadata: body });
    return g;
  }

  @Delete(':id')
  @RequirePermissions(Permission.GROUPS_MANAGE)
  async remove(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    await this.load(m, id);
    const scheduled = await this.prisma.schedule.count({ where: { targetType: 'GROUP', targetId: id } });
    if (scheduled) throw badRequest('GROUP_HAS_SCHEDULES', `Delete or retarget the ${scheduled} schedule(s) using this group first`);
    await this.prisma.deviceGroup.delete({ where: { id } });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'group.deleted', entityType: 'DeviceGroup', entityId: id });
    return { ok: true };
  }

  private async visibleDevices(m: MemberContext, ids: string[]) {
    const devices = await this.prisma.device.findMany({ where: { id: { in: ids }, ...this.access.deviceWhere(m) }, select: { id: true } });
    if (devices.length !== new Set(ids).size) throw forbidden('One or more devices are not accessible');
    return devices;
  }

  @Post(':id/devices')
  @RequirePermissions(Permission.GROUPS_MANAGE)
  @ApiZodBody(groupMembersSchema)
  async addDevices(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @ZBody(groupMembersSchema) body: { deviceIds: string[] }) {
    await this.load(m, id);
    await this.visibleDevices(m, body.deviceIds);
    await this.prisma.deviceGroupMember.createMany({ data: body.deviceIds.map((deviceId) => ({ groupId: id, deviceId })), skipDuplicates: true });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'group.devices_added', entityType: 'DeviceGroup', entityId: id, metadata: body });
    return { ok: true };
  }

  @Delete(':id/devices')
  @RequirePermissions(Permission.GROUPS_MANAGE)
  @ApiZodBody(groupMembersSchema)
  async removeDevices(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @Body(new ZodValidationPipe(groupMembersSchema)) body: { deviceIds: string[] }) {
    await this.load(m, id);
    await this.visibleDevices(m, body.deviceIds);
    await this.prisma.deviceGroupMember.deleteMany({ where: { groupId: id, deviceId: { in: body.deviceIds } } });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'group.devices_removed', entityType: 'DeviceGroup', entityId: id, metadata: body });
    return { ok: true };
  }

  @Post(':id/devices/move')
  @RequirePermissions(Permission.GROUPS_MANAGE)
  @ApiZodBody(moveSchema)
  async move(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @ZBody(moveSchema) body: z.infer<typeof moveSchema>) {
    await this.load(m, id);
    await this.load(m, body.targetGroupId);
    await this.visibleDevices(m, body.deviceIds);
    await this.prisma.$transaction([
      this.prisma.deviceGroupMember.deleteMany({ where: { groupId: id, deviceId: { in: body.deviceIds } } }),
      this.prisma.deviceGroupMember.createMany({ data: body.deviceIds.map((deviceId) => ({ groupId: body.targetGroupId, deviceId })), skipDuplicates: true }),
    ]);
    return { ok: true };
  }

  /** Bulk command: one command per device, each with its own outcome. */
  @Post(':id/commands')
  @RequirePermissions(Permission.DEVICES_CONTROL)
  @ApiZodBody(commandSchema)
  async command(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @ZBody(commandSchema) body: z.infer<typeof commandSchema>) {
    await this.load(m, id);
    const members = await this.prisma.deviceGroupMember.findMany({
      where: { groupId: id },
      include: { device: { include: { capability: true, model: true } } },
    });
    if (!members.length) throw badRequest('GROUP_EMPTY', 'This group has no devices');
    const gc = await this.prisma.groupCommand.create({
      data: { organizationId: m.organizationId, groupId: id, requestedById: m.userId, action: body.action, params: body.params as Prisma.InputJsonValue },
    });
    const results: Array<{ deviceId: string; name: string; simulated: boolean; commandId: string | null; status: string; error?: string }> = [];
    for (const { device } of members) {
      const base = { deviceId: device.id, name: device.name, simulated: device.simulated };
      if (!this.access.canSeeLocation(m, device.locationId)) {
        results.push({ ...base, commandId: null, status: 'FORBIDDEN', error: 'Outside your assigned locations' });
        continue;
      }
      const caps = (device.capability?.capabilities ?? device.model.capabilities) as DeviceCapabilities;
      if (!actionSupported(caps, body.action)) {
        results.push({ ...base, commandId: null, status: 'UNSUPPORTED', error: `This model does not support ${body.action}` });
        continue;
      }
      try {
        const cmd = await this.commands.request({
          organizationId: m.organizationId, deviceId: device.id, action: body.action, params: body.params,
          requestedById: m.userId, source: 'GROUP', groupCommandId: gc.id,
          idempotencyKey: body.idempotencyKey ? `${body.idempotencyKey}:${device.id}` : undefined,
        });
        results.push({ ...base, commandId: cmd.id, status: cmd.status, error: cmd.errorMessage ?? undefined });
      } catch (e) {
        results.push({ ...base, commandId: null, status: 'REJECTED', error: (e as Error).message });
      }
    }
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'group.command', entityType: 'DeviceGroup', entityId: id, metadata: { groupCommandId: gc.id, action: body.action } });
    return { groupCommandId: gc.id, results, summary: summarizeGroupCommand(results.map((r) => r.status as CommandStatus)) };
  }

  @Get('commands/:groupCommandId')
  @RequirePermissions(Permission.GROUPS_READ)
  async groupCommand(@Member() m: MemberContext, @Param('groupCommandId', UuidPipe) gcId: string) {
    const gc = await this.prisma.groupCommand.findFirst({
      where: { id: gcId, organizationId: m.organizationId },
      include: { commands: { include: { device: { select: { id: true, name: true, simulated: true } } } }, group: true },
    });
    if (!gc) throw notFound('Group command');
    await this.load(m, gc.groupId);
    const results = gc.commands.map((c) => ({
      deviceId: c.device.id, name: c.device.name, simulated: c.device.simulated, commandId: c.id, status: c.status,
      statusText: describeStatus(c.status as CommandStatus), error: c.errorMessage, final: TERMINAL_COMMAND_STATUSES.includes(c.status as CommandStatus),
    }));
    return { groupCommandId: gc.id, group: { id: gc.group.id, name: gc.group.name }, action: gc.action, params: gc.params, createdAt: gc.createdAt, results, summary: summarizeGroupCommand(results.map((r) => r.status as CommandStatus)) };
  }
}
