import { EventEmitter } from 'events';
import {
  UnsupportedOperationError,
  findProfile,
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
import { MqttPlatformAdapter, type MqttAdapterOptions } from './mqtt-platform-adapter';

/**
 * Simulator adapter: the SPP/1 MQTT adapter bound to simulated devices only. Everything it
 * reports is flagged simulated so it can never be confused with a real machine.
 */
export class SimulatorAdapter extends MqttPlatformAdapter {
  override adapterId = 'simulator-mqtt';
  override transport = 'SIMULATED' as const;
  override simulated = true;
  constructor(opts: MqttAdapterOptions) {
    super({ ...opts, isSimulated: () => true });
  }
}

/**
 * Gateway adapter: a gateway (e.g. BLE→MQTT bridge) speaks SPP/1 on behalf of its child devices.
 * Child reachability depends on the gateway: when the gateway is offline, children are unreachable,
 * and remote BLE control is impossible (no claim is made otherwise).
 */
export class GatewayAdapter extends MqttPlatformAdapter {
  override adapterId = 'gateway-mqtt';
  override transport = 'GATEWAY' as const;
  private readonly gatewayOf = new Map<string, string>();

  setTopology(children: Array<{ childSerial: string; gatewaySerial: string }>): void {
    this.gatewayOf.clear();
    for (const c of children) this.gatewayOf.set(c.childSerial, c.gatewaySerial);
  }

  isGatewayOnline(gatewaySerial: string): boolean {
    return this.cache.get(gatewaySerial)?.online === true;
  }

  override async executeCommand(identity: DeviceIdentity, command: DeviceCommand): Promise<CommandDispatch> {
    const gw = this.gatewayOf.get(identity.serialNumber);
    if (gw && !this.isGatewayOnline(gw)) {
      return { status: 'FAILED', error: { code: 'GATEWAY_OFFLINE', message: `Gateway ${gw} is offline; the device cannot be reached remotely` } };
    }
    return super.executeCommand(identity, command);
  }
}

/**
 * SPP/1 HTTP binding for LAN devices/gateways exposing the platform's local REST API:
 *   POST {base}/spp/v1/commands      body DeviceCommand → 202 {id}
 *   GET  {base}/spp/v1/commands/:id  → { id, status: 'ACKNOWLEDGED'|'SUCCEEDED'|'FAILED', error?, state? }
 *   GET  {base}/spp/v1/state         → partial DeviceStatus
 * Having Wi-Fi does not mean a machine exposes this API; it is only used for devices that do.
 */
export class HttpPlatformAdapter implements DeviceAdapter {
  readonly adapterId = 'spp1-http';
  readonly adapterVersion = '1.0.0';
  readonly transport = 'WIFI_LAN_HTTP' as const;
  readonly simulated: boolean;
  private readonly emitter = new EventEmitter();

  constructor(
    private readonly resolveBaseUrl: (identity: DeviceIdentity) => string,
    opts: { simulated?: boolean; timeoutMs?: number; pollIntervalMs?: number } = {},
  ) {
    this.simulated = opts.simulated ?? false;
    this.timeoutMs = opts.timeoutMs ?? 5000;
    this.pollIntervalMs = opts.pollIntervalMs ?? 250;
  }
  private readonly timeoutMs: number;
  private readonly pollIntervalMs: number;

  onEvent(listener: (event: AdapterEvent) => void): () => void {
    this.emitter.on('event', listener);
    return () => this.emitter.off('event', listener);
  }

  private async request(url: string, init?: RequestInit): Promise<Response> {
    return fetch(url, { ...init, signal: AbortSignal.timeout(this.timeoutMs), headers: { 'content-type': 'application/json' } });
  }

  async discover(): Promise<DiscoveredDevice[]> {
    return []; // LAN discovery (mDNS) requires a documented service type per manufacturer.
  }

  async connect(identity: DeviceIdentity): Promise<DeviceConnection> {
    const status = await this.getStatus(identity);
    return { type: this.transport, address: this.resolveBaseUrl(identity), state: status.connection };
  }

  async disconnect(): Promise<void> {}

  async getCapabilities(identity: DeviceIdentity): Promise<DeviceCapabilities> {
    return findProfile(identity.manufacturerCode, identity.modelCode)?.capabilities ?? {};
  }

  async getStatus(identity: DeviceIdentity): Promise<DeviceStatus> {
    try {
      const res = await this.request(`${this.resolveBaseUrl(identity)}/spp/v1/state`);
      if (!res.ok) return { connection: 'OFFLINE', simulated: identity.simulated };
      const body = (await res.json()) as Partial<DeviceStatus>;
      return { ...body, connection: 'ONLINE', lastSeenAt: new Date().toISOString(), simulated: identity.simulated };
    } catch {
      return { connection: 'OFFLINE', simulated: identity.simulated };
    }
  }

  async executeCommand(identity: DeviceIdentity, command: DeviceCommand): Promise<CommandDispatch> {
    const base = this.resolveBaseUrl(identity);
    let res: Response;
    try {
      res = await this.request(`${base}/spp/v1/commands`, { method: 'POST', body: JSON.stringify(command) });
    } catch (e) {
      return { status: 'FAILED', error: { code: 'DEVICE_UNREACHABLE', message: (e as Error).message } };
    }
    if (res.status !== 202) return { status: 'FAILED', error: { code: `HTTP_${res.status}`, message: 'Device rejected the command' } };
    void this.pollResult(identity, base, command.id, Date.parse(command.expiresAt) || Date.now() + 30_000);
    return { status: 'SENT' };
  }

  private async pollResult(identity: DeviceIdentity, base: string, id: string, until: number): Promise<void> {
    let acked = false;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, this.pollIntervalMs));
      try {
        const res = await this.request(`${base}/spp/v1/commands/${encodeURIComponent(id)}`);
        if (!res.ok) continue;
        const body = (await res.json()) as { status: string; error?: { code: string; message: string }; state?: Partial<DeviceStatus> };
        const at = new Date().toISOString();
        if (!acked && ['ACKNOWLEDGED', 'SUCCEEDED', 'FAILED'].includes(body.status)) {
          acked = true;
          this.emitter.emit('event', { type: 'ack', serialNumber: identity.serialNumber, commandId: id, at } satisfies AdapterEvent);
        }
        if (body.status === 'SUCCEEDED' || body.status === 'FAILED') {
          this.emitter.emit('event', {
            type: 'result',
            serialNumber: identity.serialNumber,
            result: { commandId: id, status: body.status, error: body.error, state: body.state, at },
          } satisfies AdapterEvent);
          return;
        }
      } catch {
        /* keep polling until expiry; the command engine times out otherwise */
      }
    }
  }

  async configureSchedule(identity: DeviceIdentity, schedule: DeviceSchedule, commandId: string): Promise<CommandDispatch> {
    const now = new Date();
    return this.executeCommand(identity, {
      id: commandId,
      action: 'schedule.set',
      params: { ...schedule },
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 60_000).toISOString(),
    });
  }

  async getDiagnostics(identity: DeviceIdentity): Promise<DeviceDiagnostics> {
    const status = await this.getStatus(identity);
    return {
      collectedAt: new Date().toISOString(),
      connection: { type: this.transport, address: this.resolveBaseUrl(identity), state: status.connection },
      checks: [{ name: 'HTTP state endpoint reachable', ok: status.connection === 'ONLINE' }],
      simulated: identity.simulated,
    };
  }
}

/**
 * Server-side BLE contract. BLE is a short-range transport: the API cannot reach a BLE-only
 * device. BLE control happens in the mobile app (apps/mobile/src/services/ble) while the phone is
 * in range, or through a gateway. No BLE command set is implemented because no scent machine's
 * GATT protocol has been verified yet (see docs/HARDWARE_COMPATIBILITY.md).
 */
export class BleRemoteAdapter implements DeviceAdapter {
  readonly adapterId = 'ble-remote';
  readonly adapterVersion = '1.0.0';
  readonly transport = 'BLE' as const;
  readonly simulated = false;
  private fail(): never {
    throw new UnsupportedOperationError(
      'BLE devices can only be controlled from the mobile app while in range, or remotely through a gateway',
    );
  }
  onEvent(): () => void {
    return () => {};
  }
  async discover(): Promise<DiscoveredDevice[]> {
    return [];
  }
  async connect(): Promise<DeviceConnection> {
    return this.fail();
  }
  async disconnect(): Promise<void> {}
  async getCapabilities(identity: DeviceIdentity): Promise<DeviceCapabilities> {
    return findProfile(identity.manufacturerCode, identity.modelCode)?.capabilities ?? {};
  }
  async getStatus(identity: DeviceIdentity): Promise<DeviceStatus> {
    return { connection: 'UNKNOWN', simulated: identity.simulated };
  }
  async executeCommand(): Promise<CommandDispatch> {
    return { status: 'FAILED', error: { code: 'REQUIRES_LOCAL_CONNECTION', message: 'Remote control of a BLE-only device requires a gateway' } };
  }
  async configureSchedule(): Promise<CommandDispatch> {
    return this.executeCommand();
  }
  async getDiagnostics(identity: DeviceIdentity): Promise<DeviceDiagnostics> {
    return {
      collectedAt: new Date().toISOString(),
      connection: { type: 'BLE', state: 'UNKNOWN' },
      checks: [{ name: 'Remote reachability', ok: false, detail: 'BLE-only device without gateway' }],
      simulated: identity.simulated,
    };
  }
}

/** Resolves the adapter for a device model's adapterId. */
export class AdapterRegistry {
  private readonly adapters = new Map<string, DeviceAdapter>();
  /** Registers an adapter under its own id plus optional aliases (e.g. one shared SPP/1 transport). */
  register(adapter: DeviceAdapter, ...aliases: string[]): this {
    for (const id of [adapter.adapterId, ...aliases]) this.adapters.set(id, adapter);
    return this;
  }
  get(adapterId: string): DeviceAdapter | undefined {
    return this.adapters.get(adapterId);
  }
  all(): DeviceAdapter[] {
    return [...new Set(this.adapters.values())];
  }
}
