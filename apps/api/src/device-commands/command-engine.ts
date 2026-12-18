import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import type { DeviceCommand as DbCommand, Prisma } from '@scent/database';
import { validateCommand, type CommandError, type DeviceCapabilities, type DeviceIdentity } from '@scent/device-core';
import { AdapterRegistry } from '@scent/device-adapters';
import { RealtimeEvent, type CommandSource, type CommandStatus } from '@scent/shared-types';
import { ConfigService, PrismaService, badRequest, notFound } from '../common/core';
import { RealtimeGateway } from '../realtime/realtime.gateway';

export interface CommandRequest {
  organizationId: string;
  deviceId: string;
  action: string;
  params: Record<string, unknown>;
  requestedById?: string | null;
  source: CommandSource;
  idempotencyKey?: string;
  groupCommandId?: string;
  scheduleId?: string;
}

const IN_FLIGHT: CommandStatus[] = ['PENDING', 'QUEUED', 'SENT', 'ACKNOWLEDGED'];

/**
 * Reliable command execution. A command is only SUCCEEDED when the device reports a successful
 * result; HTTP acceptance only means it was recorded (PENDING) and handed to the transport (SENT).
 */
@Injectable()
export class CommandEngine implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Commands');
  readonly events = new EventEmitter();
  readonly adapters = new AdapterRegistry();
  private sweeper?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly realtime: RealtimeGateway,
  ) {}

  onModuleInit() {
    this.sweeper = setInterval(() => void this.sweep().catch((e) => this.logger.error(e.message)), 1000);
  }

  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  private identity(device: { serialNumber: string; simulated: boolean; id: string; model: { code: string; manufacturer: { code: string } } }): DeviceIdentity {
    return {
      deviceId: device.id,
      serialNumber: device.serialNumber,
      manufacturerCode: device.model.manufacturer.code,
      modelCode: device.model.code,
      simulated: device.simulated,
    };
  }

  async request(req: CommandRequest): Promise<DbCommand & { duplicate?: boolean }> {
    const device = await this.prisma.device.findFirst({
      where: { id: req.deviceId, organizationId: req.organizationId },
      include: { capability: true, model: { include: { manufacturer: true } } },
    });
    if (!device) throw notFound('Device');

    if (req.idempotencyKey) {
      const existing = await this.prisma.deviceCommand.findUnique({
        where: { deviceId_idempotencyKey: { deviceId: device.id, idempotencyKey: req.idempotencyKey } },
      });
      if (existing) return { ...existing, duplicate: true };
    }

    const caps = (device.capability?.capabilities ?? device.model.capabilities) as DeviceCapabilities;
    const v = validateCommand(caps, req.action, req.params);
    if (!v.ok) throw badRequest(v.code, v.message);

    // Duplicate protection: an identical command already in flight for this device is reused.
    const recent = await this.prisma.deviceCommand.findFirst({
      where: {
        deviceId: device.id,
        action: req.action,
        status: { in: IN_FLIGHT },
        requestedById: req.requestedById ?? null,
        source: req.source,
        createdAt: { gt: new Date(Date.now() - 30_000) },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (recent && JSON.stringify(recent.params) === JSON.stringify(req.params)) return { ...recent, duplicate: true };

    const now = new Date();
    const cmd = await this.prisma.deviceCommand.create({
      data: {
        id: randomUUID(),
        organizationId: req.organizationId,
        deviceId: device.id,
        requestedById: req.requestedById ?? null,
        source: req.source,
        action: req.action,
        params: req.params as Prisma.InputJsonValue,
        idempotencyKey: req.idempotencyKey,
        groupCommandId: req.groupCommandId,
        scheduleId: req.scheduleId,
        maxAttempts: this.config.get('COMMAND_MAX_ATTEMPTS'),
        expiresAt: new Date(now.getTime() + this.config.get('COMMAND_QUEUE_TTL_MS')),
      },
    });
    this.publish(cmd, device.locationId);
    return this.dispatch(cmd.id);
  }

  /** Hands a PENDING/QUEUED command (or a retry of a SENT one) to the device's adapter. */
  async dispatch(commandId: string): Promise<DbCommand> {
    const cmd = await this.prisma.deviceCommand.findUniqueOrThrow({
      where: { id: commandId },
      include: { device: { include: { model: { include: { manufacturer: true } }, gateway: { include: { device: true } } } } },
    });
    const { device } = cmd;
    if (!['PENDING', 'QUEUED', 'SENT'].includes(cmd.status)) return cmd;

    if (device.connectionType === 'BLE' && !device.gatewayId) {
      return this.transition(cmd.id, ['PENDING', 'QUEUED'], 'FAILED', {
        errorCode: 'REQUIRES_LOCAL_CONNECTION',
        errorMessage: 'This Bluetooth device has no gateway. Control it from the app while nearby.',
        completedAt: new Date(),
      });
    }
    if (device.gateway && device.gateway.device.connectionState !== 'ONLINE') {
      if (cmd.status === 'PENDING') return this.transition(cmd.id, ['PENDING'], 'QUEUED', { queuedAt: new Date(), errorCode: 'GATEWAY_OFFLINE', errorMessage: 'Gateway offline — queued' });
      return cmd;
    }
    if (device.connectionState !== 'ONLINE') {
      if (cmd.status === 'PENDING') return this.transition(cmd.id, ['PENDING'], 'QUEUED', { queuedAt: new Date() });
      return cmd;
    }
    const adapter = this.adapters.get(device.model.adapterId);
    if (!adapter) {
      return this.transition(cmd.id, ['PENDING', 'QUEUED'], 'FAILED', {
        errorCode: 'NO_ADAPTER',
        errorMessage: `No adapter registered for ${device.model.adapterId}`,
        completedAt: new Date(),
      });
    }
    const dispatch = await adapter.executeCommand(this.identity(device), {
      id: cmd.id,
      action: cmd.action as never,
      params: cmd.params as Record<string, unknown>,
      issuedAt: cmd.createdAt.toISOString(),
      expiresAt: cmd.expiresAt.toISOString(),
    });
    if (dispatch.status === 'FAILED') {
      return this.fail(cmd.id, ['PENDING', 'QUEUED', 'SENT'], dispatch.error!);
    }
    return this.transition(cmd.id, ['PENDING', 'QUEUED', 'SENT'], 'SENT', {
      sentAt: new Date(),
      attempts: { increment: 1 },
      nextRetryAt: new Date(Date.now() + this.config.get('COMMAND_ACK_TIMEOUT_MS')),
    });
  }

  private fail(id: string, from: CommandStatus[], err: CommandError) {
    return this.transition(id, from, 'FAILED', { errorCode: err.code, errorMessage: err.message, completedAt: new Date() });
  }

  /** Atomic, guarded state transition (prevents races between ack, result and sweeper). */
  async transition(id: string, from: CommandStatus[], to: CommandStatus, data: Prisma.DeviceCommandUpdateManyMutationInput = {}): Promise<DbCommand> {
    const res = await this.prisma.deviceCommand.updateMany({ where: { id, status: { in: from } }, data: { ...data, status: to } });
    const cmd = await this.prisma.deviceCommand.findUniqueOrThrow({ where: { id }, include: { device: { select: { locationId: true } } } });
    if (res.count > 0) {
      this.publish(cmd, cmd.device.locationId);
      if (['SUCCEEDED', 'FAILED', 'TIMED_OUT', 'CANCELLED'].includes(to)) this.events.emit('terminal', cmd);
    }
    return cmd;
  }

  private publish(cmd: DbCommand, locationId: string | null) {
    this.realtime.emitToOrg(cmd.organizationId, RealtimeEvent.COMMAND_UPDATE, cmd, locationId);
  }

  async handleAck(serial: string, commandId: string) {
    const cmd = await this.prisma.deviceCommand.findFirst({ where: { id: commandId, device: { serialNumber: serial } } });
    if (!cmd) return; // ack for unknown command / other device: ignored (and cannot be forged across devices: ACL)
    await this.transition(cmd.id, ['SENT'], 'ACKNOWLEDGED', {
      acknowledgedAt: new Date(),
      nextRetryAt: new Date(Date.now() + this.config.get('COMMAND_ACK_TIMEOUT_MS')),
    });
  }

  async handleResult(serial: string, result: { commandId: string; status: CommandStatus; error?: CommandError; state?: Record<string, unknown> }) {
    const cmd = await this.prisma.deviceCommand.findFirst({ where: { id: result.commandId, device: { serialNumber: serial } } });
    if (!cmd) return;
    const now = new Date();
    if (result.status === 'SUCCEEDED') {
      await this.transition(cmd.id, ['SENT', 'ACKNOWLEDGED'], 'SUCCEEDED', {
        completedAt: now,
        acknowledgedAt: cmd.acknowledgedAt ?? now,
        resultState: (result.state ?? undefined) as Prisma.InputJsonValue | undefined,
        errorCode: null,
        errorMessage: null,
      });
    } else {
      await this.transition(cmd.id, ['SENT', 'ACKNOWLEDGED'], 'FAILED', {
        completedAt: now,
        errorCode: result.error?.code ?? 'DEVICE_ERROR',
        errorMessage: result.error?.message ?? 'Device reported failure',
      });
    }
  }

  /** Sends queued commands once a device (or its gateway) comes back online. */
  async flushQueued(deviceId: string) {
    const queued = await this.prisma.deviceCommand.findMany({
      where: { deviceId, status: 'QUEUED', expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'asc' },
    });
    for (const c of queued) await this.dispatch(c.id);
  }

  async cancel(id: string) {
    const cmd = await this.transition(id, ['PENDING', 'QUEUED'], 'CANCELLED', { completedAt: new Date() });
    if (cmd.status !== 'CANCELLED') throw badRequest('NOT_CANCELLABLE', `A ${cmd.status.toLowerCase()} command can no longer be cancelled`);
    return cmd;
  }

  /** Retries, timeouts and queue expiry. */
  async sweep(now = new Date()) {
    const due = await this.prisma.deviceCommand.findMany({
      where: { status: { in: ['SENT', 'ACKNOWLEDGED'] }, nextRetryAt: { lte: now } },
      include: { device: { select: { connectionState: true } } },
      take: 200,
    });
    for (const c of due) {
      if (c.status === 'SENT' && c.attempts < c.maxAttempts && c.device.connectionState === 'ONLINE' && c.expiresAt > now) {
        // Retry with the SAME command id — devices de-duplicate, so this is idempotent.
        await this.dispatch(c.id);
      } else {
        await this.transition(c.id, [c.status], 'TIMED_OUT', {
          completedAt: now,
          errorCode: c.status === 'SENT' ? 'NO_ACKNOWLEDGEMENT' : 'NO_RESULT',
          errorMessage:
            c.status === 'SENT'
              ? `No acknowledgement from the device after ${c.attempts} attempt(s)`
              : 'Device acknowledged but did not confirm execution',
        });
      }
    }
    const expired = await this.prisma.deviceCommand.findMany({ where: { status: { in: ['QUEUED', 'PENDING'] }, expiresAt: { lte: now } }, take: 200 });
    for (const c of expired) {
      await this.transition(c.id, ['QUEUED', 'PENDING'], 'TIMED_OUT', {
        completedAt: now,
        errorCode: 'EXPIRED_IN_QUEUE',
        errorMessage: 'The device did not come online before the command expired',
      });
    }
  }
}
