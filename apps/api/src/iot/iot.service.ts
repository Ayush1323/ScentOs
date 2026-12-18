import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EventEmitter } from 'events';
import type { Prisma } from '@scent/database';
import type { AdapterEvent, DeviceCapabilities } from '@scent/device-core';
import { BleRemoteAdapter, GatewayAdapter } from '@scent/device-adapters';
import { RealtimeEvent } from '@scent/shared-types';
import { ConfigService, PrismaService } from '../common/core';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationsService } from '../notifications/notifications';
import { CommandEngine } from '../device-commands/command-engine';

export interface DomainEvent {
  type: 'DEVICE_OFFLINE' | 'DEVICE_ONLINE' | 'DEVICE_ERROR' | 'LOW_LIQUID';
  organizationId: string;
  deviceId: string;
  locationId: string | null;
  code?: string;
}

/**
 * Bridges device transports (one SPP/1 MQTT connection) to the domain: connection state,
 * status history, telemetry, faults, notifications and command acknowledgements.
 */
@Injectable()
export class IotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('IoT');
  readonly domainEvents = new EventEmitter();
  readonly transport: GatewayAdapter;
  private readonly simulatedSerials = new Set<string>();
  readonly invalidMessages = new Map<string, { count: number; lastReason: string; at: string }>();
  private unsubscribe?: () => void;
  brokerConnected = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly realtime: RealtimeGateway,
    private readonly notifications: NotificationsService,
    private readonly commands: CommandEngine,
  ) {
    this.transport = new GatewayAdapter({
      url: this.config.get('MQTT_URL'),
      username: this.config.get('MQTT_SERVICE_USERNAME'),
      password: this.config.get('MQTT_SERVICE_PASSWORD'),
      isSimulated: (serial) => this.simulatedSerials.has(serial),
    });
    // One SPP/1 connection serves the simulator, generic SPP/1 devices and gateways.
    this.commands.adapters.register(this.transport, 'simulator-mqtt', 'spp1-mqtt');
    this.commands.adapters.register(new BleRemoteAdapter());
  }

  async onModuleInit() {
    await this.refreshTopology();
    this.unsubscribe = this.transport.onEvent((e) => {
      if (this.stopping) return;
      void this.handle(e).catch((err) => !this.stopping && this.logger.error(err.stack ?? err.message));
    });
    this.transport.onBrokerState(({ connected }) => {
      this.brokerConnected = connected;
      this.logger[connected ? 'log' : 'warn'](`MQTT broker ${connected ? 'connected' : 'unavailable — commands will fail until it returns'}`);
    });
    await this.transport.start();
  }

  private stopping = false;

  async onModuleDestroy() {
    this.stopping = true;
    this.unsubscribe?.();
    await this.transport.stop();
  }

  async refreshTopology() {
    const sims = await this.prisma.provisionedDevice.findMany({ where: { simulated: true }, select: { serialNumber: true } });
    sims.forEach((s) => this.simulatedSerials.add(s.serialNumber));
    const children = await this.prisma.device.findMany({
      where: { gatewayId: { not: null } },
      select: { serialNumber: true, gateway: { select: { device: { select: { serialNumber: true } } } } },
    });
    this.transport.setTopology(children.map((c) => ({ childSerial: c.serialNumber, gatewaySerial: c.gateway!.device.serialNumber })));
  }

  private async deviceBySerial(serial: string) {
    return this.prisma.device.findUnique({
      where: { serialNumber: serial },
      include: { model: true, capability: true, asGateway: { include: { children: true } } },
    });
  }

  async handle(e: AdapterEvent) {
    switch (e.type) {
      case 'ack':
        return this.commands.handleAck(e.serialNumber, e.commandId);
      case 'result':
        await this.commands.handleResult(e.serialNumber, { ...e.result, state: e.result.state as Record<string, unknown> | undefined });
        if (e.result.status === 'SUCCEEDED' && e.result.state) await this.applyState(e.serialNumber, e.result.state as Record<string, unknown>);
        return;
      case 'availability':
        return this.setConnection(e.serialNumber, e.online, e.online ? 'device online' : 'device offline');
      case 'status':
        return this.applyState(e.serialNumber, e.status as Record<string, unknown>);
      case 'telemetry':
        return this.storeTelemetry(e.telemetry);
      case 'event':
        return this.handleDeviceEvent(e);
      case 'invalid': {
        const key = e.serialNumber ?? 'unknown';
        const prev = this.invalidMessages.get(key);
        this.invalidMessages.set(key, { count: (prev?.count ?? 0) + 1, lastReason: e.reason, at: new Date().toISOString() });
        this.logger.warn(`Rejected invalid message on ${e.topic}: ${e.reason}`);
        return;
      }
    }
  }

  async setConnection(serial: string, online: boolean, reason: string) {
    const device = await this.deviceBySerial(serial);
    if (!device) return; // unclaimed device: visible to discovery only
    const state = online ? 'ONLINE' : 'OFFLINE';
    const changed = device.connectionState !== state;
    await this.prisma.device.update({ where: { id: device.id }, data: { connectionState: state, lastSeenAt: new Date() } });
    await this.prisma.deviceConnection.updateMany({ where: { deviceId: device.id }, data: { state, lastSeenAt: new Date() } });
    if (changed) {
      const power = (device.state as Record<string, unknown>)?.power;
      await this.prisma.deviceStatusHistory.create({
        data: { deviceId: device.id, connectionState: state, power: typeof power === 'boolean' ? power : null, errorCode: device.errorCode, reason },
      });
      this.emitStatus(device.id);
      if (device.connectionState !== 'UNKNOWN' || !online) {
        await this.notifications.notify({
          organizationId: device.organizationId,
          type: online ? 'DEVICE_ONLINE' : 'DEVICE_OFFLINE',
          severity: online ? 'INFO' : 'WARNING',
          title: `${device.name} is ${online ? 'back online' : 'offline'}`,
          body: online ? 'Connection restored.' : `The device stopped responding (${reason}).`,
          data: { deviceId: device.id, simulated: device.simulated },
          locationId: device.locationId,
        });
      }
      this.domainEvents.emit('event', {
        type: online ? 'DEVICE_ONLINE' : 'DEVICE_OFFLINE',
        organizationId: device.organizationId,
        deviceId: device.id,
        locationId: device.locationId,
      } satisfies DomainEvent);
    }
    // A gateway going offline makes its children unreachable.
    if (device.asGateway) {
      for (const child of device.asGateway.children) {
        if (!online && child.connectionState === 'ONLINE') await this.setConnection(child.serialNumber, false, `gateway ${serial} offline`);
      }
    }
    if (online) {
      await this.commands.flushQueued(device.id);
      if (device.asGateway) for (const child of device.asGateway.children) await this.commands.flushQueued(child.id);
    }
  }

  private async applyState(serial: string, patch: Record<string, unknown>) {
    const device = await this.deviceBySerial(serial);
    if (!device) return;
    const prev = (device.state ?? {}) as Record<string, unknown>;
    const { simulated: _s, connection: _c, lastSeenAt: _l, liquidLevelPercent: _liq, ...clean } = patch;
    const next = { ...prev, ...clean };
    const errorCode = 'errorCode' in patch ? (patch.errorCode as string | null) : device.errorCode;
    await this.prisma.device.update({
      where: { id: device.id },
      data: {
        state: next as Prisma.InputJsonValue,
        errorCode,
        firmwareVersion: typeof patch.firmwareVersion === 'string' ? patch.firmwareVersion : device.firmwareVersion,
        lastSeenAt: new Date(),
        ...(device.connectionState !== 'ONLINE' ? { connectionState: 'ONLINE' } : {}),
      },
    });
    if (typeof clean.power === 'boolean' && clean.power !== prev.power) {
      await this.prisma.deviceStatusHistory.create({
        data: { deviceId: device.id, connectionState: 'ONLINE', power: clean.power, errorCode, reason: 'power changed' },
      });
    }
    if (errorCode && errorCode !== device.errorCode) await this.raiseFault(device, errorCode);
    this.emitStatus(device.id);
  }

  private async raiseFault(device: { id: string; name: string; organizationId: string; locationId: string | null; modelId: string; simulated: boolean }, code: string) {
    const fault = await this.prisma.faultCode.findUnique({ where: { modelId_code: { modelId: device.modelId, code } } });
    await this.notifications.notify({
      organizationId: device.organizationId,
      type: code === 'E01' ? 'LOW_LIQUID' : 'DEVICE_ERROR',
      severity: (fault?.severity as 'INFO' | 'WARNING' | 'CRITICAL') ?? 'WARNING',
      title: `${device.name}: ${fault?.title ?? `fault ${code}`}`,
      body: fault?.troubleshooting[0] ?? 'Open the device for troubleshooting steps.',
      data: { deviceId: device.id, code, simulated: device.simulated },
      locationId: device.locationId,
    });
    this.domainEvents.emit('event', { type: 'DEVICE_ERROR', organizationId: device.organizationId, deviceId: device.id, locationId: device.locationId, code } satisfies DomainEvent);
  }

  private async storeTelemetry(t: { serialNumber: string; at: string; metrics: Record<string, unknown>; source: 'MEASURED' | 'ESTIMATED' | 'SIMULATED' }) {
    const device = await this.deviceBySerial(t.serialNumber);
    if (!device) return;
    await this.prisma.deviceTelemetry.create({
      data: { deviceId: device.id, at: new Date(t.at), metrics: t.metrics as Prisma.InputJsonValue, source: t.source },
    });
    const caps = (device.capability?.capabilities ?? device.model.capabilities) as DeviceCapabilities;
    const update: Prisma.DeviceUpdateInput = { lastSeenAt: new Date() };
    // Liquid level is recorded ONLY when the model declares a liquid sensor; otherwise ignored.
    if (caps.liquidLevel && typeof t.metrics.liquidLevelPercent === 'number') {
      const level = t.metrics.liquidLevelPercent;
      const threshold = caps.liquidLevel.lowThresholdPercent;
      const wasLow = device.liquidLevelPercent !== null && device.liquidLevelPercent < threshold;
      Object.assign(update, { liquidLevelPercent: level, liquidLevelSource: t.source, liquidLevelAt: new Date(t.at) });
      if (level < threshold && !wasLow) {
        await this.notifications.notify({
          organizationId: device.organizationId,
          type: 'LOW_LIQUID',
          severity: 'WARNING',
          title: `${device.name}: fragrance low (${Math.round(level)}%${t.source === 'SIMULATED' ? ', simulated' : ''})`,
          body: 'Refill or replace the cartridge soon.',
          data: { deviceId: device.id, level, source: t.source },
          locationId: device.locationId,
        });
        this.domainEvents.emit('event', { type: 'LOW_LIQUID', organizationId: device.organizationId, deviceId: device.id, locationId: device.locationId } satisfies DomainEvent);
      }
    }
    await this.prisma.device.update({ where: { id: device.id }, data: update });
    this.realtime.emitToOrg(device.organizationId, RealtimeEvent.DEVICE_TELEMETRY, { deviceId: device.id, ...t }, device.locationId);
  }

  private async handleDeviceEvent(e: Extract<AdapterEvent, { type: 'event' }>) {
    const device = await this.deviceBySerial(e.serialNumber);
    if (!device) return;
    if (e.kind === 'error' && e.code && e.code !== device.errorCode) {
      await this.prisma.device.update({ where: { id: device.id }, data: { errorCode: e.code } });
      await this.prisma.deviceStatusHistory.create({ data: { deviceId: device.id, connectionState: device.connectionState, errorCode: e.code, reason: e.message ?? 'device error' } });
      await this.raiseFault(device, e.code);
      this.emitStatus(device.id);
    } else if (e.kind === 'error_cleared') {
      await this.prisma.device.update({ where: { id: device.id }, data: { errorCode: null } });
      await this.prisma.deviceStatusHistory.create({ data: { deviceId: device.id, connectionState: device.connectionState, reason: `fault ${e.code ?? ''} cleared` } });
      this.emitStatus(device.id);
    } else if (e.kind === 'schedule_applied') {
      await this.prisma.deviceStatusHistory.create({ data: { deviceId: device.id, connectionState: device.connectionState, reason: `device-side schedule: ${e.message ?? ''}` } });
    }
  }

  /** Fire-and-forget safe: realtime fan-out must never crash the event pipeline. */
  async emitStatus(deviceId: string) {
    if (this.stopping) return;
    try {
      await this.emitStatusUnsafe(deviceId);
    } catch (e) {
      if (!this.stopping) this.logger.warn(`status emit failed: ${(e as Error).message}`);
    }
  }

  private async emitStatusUnsafe(deviceId: string) {
    const d = await this.prisma.device.findUnique({
      where: { id: deviceId },
      select: { id: true, organizationId: true, locationId: true, connectionState: true, state: true, errorCode: true, lastSeenAt: true, liquidLevelPercent: true, liquidLevelSource: true, simulated: true },
    });
    if (d) this.realtime.emitToOrg(d.organizationId, RealtimeEvent.DEVICE_STATUS, d, d.locationId);
  }
}
