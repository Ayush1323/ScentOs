import { EventEmitter } from 'events';
import mqtt, { type MqttClient } from 'mqtt';
import {
  decodeUplink,
  encodeCommand,
  findProfile,
  topics,
  CommandAction,
  type AdapterEvent,
  type CommandDispatch,
  type DeviceAdapter,
  type DeviceCapabilities,
  type DeviceCommand,
  type DeviceConnection,
  type DeviceDiagnostics,
  type DeviceIdentity,
  type DeviceSchedule,
  type DeviceStatus,
  type DiscoveredDevice,
} from '@scent/device-core';
import type { ConnectionType } from '@scent/shared-types';

export interface MqttAdapterOptions {
  url: string;
  username: string;
  password: string;
  clientId?: string;
  /** Resolves whether a serial belongs to a simulated device (prevents simulated data being labelled MEASURED). */
  isSimulated?: (serial: string) => boolean;
  connectTimeoutMs?: number;
}

interface CachedDevice {
  status: Partial<DeviceStatus>;
  online?: boolean;
  lastSeenAt?: string;
}

/**
 * SPP/1 over MQTT. Implements the platform's own open protocol (docs/hardware/platform-protocol-v1.md).
 * Dispatch only ever reports SENT: acknowledgement and results arrive as events from the device.
 */
export class MqttPlatformAdapter implements DeviceAdapter {
  adapterId = 'spp1-mqtt';
  readonly adapterVersion: string = '1.0.0';
  transport: ConnectionType = 'MQTT';
  simulated = false;

  protected client?: MqttClient;
  protected readonly emitter = new EventEmitter();
  protected readonly cache = new Map<string, CachedDevice>();
  private connected = false;

  constructor(protected readonly opts: MqttAdapterOptions) {
    this.emitter.setMaxListeners(50);
  }

  get isConnected(): boolean {
    return this.connected;
  }

  /** Connects the service client to the broker and subscribes to all device uplinks. */
  async start(): Promise<void> {
    if (this.client) return;
    this.client = mqtt.connect(this.opts.url, {
      username: this.opts.username,
      password: this.opts.password,
      clientId: this.opts.clientId ?? `scent-api-${process.pid}-${Math.random().toString(16).slice(2, 8)}`,
      reconnectPeriod: 2000,
      connectTimeout: this.opts.connectTimeoutMs ?? 5000,
      clean: true,
    });
    this.client.on('connect', () => {
      this.connected = true;
      this.client!.subscribe(topics.allDeviceUplinks, { qos: 1 });
      this.emitter.emit('broker', { connected: true });
    });
    this.client.on('close', () => {
      if (this.connected) this.emitter.emit('broker', { connected: false });
      this.connected = false;
    });
    this.client.on('error', () => {
      /* surfaced via close/reconnect; never log credentials */
    });
    this.client.on('message', (topic, payload) => this.handleMessage(topic, payload));
  }

  async stop(): Promise<void> {
    const c = this.client;
    this.client = undefined;
    this.connected = false;
    if (c) await c.endAsync(true);
  }

  onBrokerState(listener: (s: { connected: boolean }) => void): () => void {
    this.emitter.on('broker', listener);
    return () => this.emitter.off('broker', listener);
  }

  protected handleMessage(topic: string, payload: Buffer): void {
    const serial = topic.split('/')[2] ?? '';
    const simulated = this.opts.isSimulated?.(serial) ?? false;
    const event = decodeUplink(topic, payload, simulated);
    if (event.type !== 'invalid') {
      const entry = this.cache.get(serial) ?? { status: {} };
      entry.lastSeenAt = new Date().toISOString();
      if (event.type === 'status') entry.status = { ...entry.status, ...event.status };
      if (event.type === 'availability') entry.online = event.online;
      if (event.type === 'result' && event.result.state) entry.status = { ...entry.status, ...event.result.state };
      this.cache.set(serial, entry);
    }
    this.emitter.emit('event', event);
  }

  onEvent(listener: (event: AdapterEvent) => void): () => void {
    this.emitter.on('event', listener);
    return () => this.emitter.off('event', listener);
  }

  async discover(): Promise<DiscoveredDevice[]> {
    return [...this.cache.entries()]
      .filter(([, v]) => v.online)
      .map(([serial]) => ({ transport: this.transport, id: serial, name: serial }));
  }

  async connect(identity: DeviceIdentity): Promise<DeviceConnection> {
    const c = this.cache.get(identity.serialNumber);
    return {
      type: this.transport,
      address: identity.serialNumber,
      state: c?.online === undefined ? 'UNKNOWN' : c.online ? 'ONLINE' : 'OFFLINE',
      lastSeenAt: c?.lastSeenAt,
    };
  }

  async disconnect(): Promise<void> {
    // MQTT devices keep their own broker session; nothing to tear down per device.
  }

  async getCapabilities(identity: DeviceIdentity): Promise<DeviceCapabilities> {
    return findProfile(identity.manufacturerCode, identity.modelCode)?.capabilities ?? {};
  }

  async getStatus(identity: DeviceIdentity): Promise<DeviceStatus> {
    const c = this.cache.get(identity.serialNumber);
    return {
      ...(c?.status ?? {}),
      connection: c?.online === undefined ? 'UNKNOWN' : c.online ? 'ONLINE' : 'OFFLINE',
      lastSeenAt: c?.lastSeenAt,
      simulated: identity.simulated,
    };
  }

  async executeCommand(identity: DeviceIdentity, command: DeviceCommand): Promise<CommandDispatch> {
    if (!this.client || !this.connected) {
      return { status: 'FAILED', error: { code: 'BROKER_UNAVAILABLE', message: 'MQTT broker is not reachable' } };
    }
    try {
      await this.client.publishAsync(topics.cmd(identity.serialNumber), encodeCommand(command), { qos: 1 });
      return { status: 'SENT' };
    } catch (e) {
      return { status: 'FAILED', error: { code: 'PUBLISH_FAILED', message: (e as Error).message } };
    }
  }

  async configureSchedule(identity: DeviceIdentity, schedule: DeviceSchedule, commandId: string): Promise<CommandDispatch> {
    const now = new Date();
    return this.executeCommand(identity, {
      id: commandId,
      action: CommandAction.SCHEDULE_SET,
      params: { timezone: schedule.timezone, slots: schedule.slots },
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 5 * 60_000).toISOString(),
    });
  }

  async getDiagnostics(identity: DeviceIdentity): Promise<DeviceDiagnostics> {
    const status = await this.getStatus(identity);
    return {
      collectedAt: new Date().toISOString(),
      connection: await this.connect(identity),
      checks: [
        { name: 'Broker connection (platform side)', ok: this.connected },
        { name: 'Device availability', ok: status.connection === 'ONLINE', detail: status.connection },
        { name: 'Recent message from device', ok: !!status.lastSeenAt, detail: status.lastSeenAt ?? 'never' },
        { name: 'Device error code', ok: !status.errorCode, detail: status.errorCode ?? 'none' },
      ],
      raw: { lastStatus: status },
      simulated: identity.simulated,
    };
  }
}
