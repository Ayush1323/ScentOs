import mqtt, { type MqttClient } from 'mqtt';
import {
  applyActionToState,
  decodeCommand,
  findProfile,
  resolveDesiredState,
  topics,
  validateCommand,
  validateDeviceScheduleSlots,
  type DeviceCapabilities,
  type DeviceCommand,
  type DeviceScheduleSlot,
} from '@scent/device-core';

/**
 * A SIMULATED scent machine (or gateway). Everything it publishes is simulated data.
 * QA knobs (see SimKnobs) allow testing acknowledgements, timeouts, failures and reconnection.
 */
export interface SimKnobs {
  ackDelayMs: number;
  resultDelayMs: number;
  /** Ignore commands entirely (no ack, no result) → exercises command timeouts. */
  dropCommands: boolean;
  /** Fail the next N commands with DEVICE_ERROR. */
  failNext: number;
  telemetryIntervalMs: number;
}

export interface SimDeviceConfig {
  serialNumber: string;
  modelCode: string;
  mqttUsername: string;
  mqttPassword: string;
  claimCode?: string;
  claimed?: boolean;
  gatewaySerial?: string;
}

export interface SimState {
  power: boolean;
  intensity?: number;
  mode?: string;
  paused?: boolean;
  fan?: boolean;
  workDurationSeconds?: number;
  intervalSeconds?: number;
  errorCode: string | null;
  firmwareVersion: string;
}

const DEFAULT_KNOBS: SimKnobs = { ackDelayMs: 150, resultDelayMs: 600, dropCommands: false, failNext: 0, telemetryIntervalMs: 15000 };

export class SimulatedDevice {
  readonly capabilities: DeviceCapabilities;
  readonly isGateway: boolean;
  knobs: SimKnobs;
  state: SimState;
  liquidLevel: number | null;
  deviceSchedule: { timezone: string; slots: DeviceScheduleSlot[] } | null = null;
  online = false;
  readonly log: string[] = [];
  private client?: MqttClient;
  private readonly results = new Map<string, { success: boolean; error?: { code: string; message: string } }>();
  private timers: NodeJS.Timeout[] = [];
  private startedAt = Date.now();
  /** Children publish through their gateway's connection. */
  gateway?: SimulatedDevice;
  readonly children: SimulatedDevice[] = [];

  constructor(
    readonly config: SimDeviceConfig,
    private readonly brokerUrl: string,
    knobs: Partial<SimKnobs> = {},
  ) {
    const profile = findProfile('SCENTOS-SIM', config.modelCode);
    if (!profile) throw new Error(`Unknown simulated model ${config.modelCode}`);
    this.capabilities = profile.capabilities;
    this.isGateway = config.modelCode === 'SIM-GATEWAY';
    this.knobs = { ...DEFAULT_KNOBS, ...knobs };
    const c = this.capabilities;
    this.state = {
      power: false,
      ...(c.intensity ? { intensity: c.intensity.min + Math.floor((c.intensity.max - c.intensity.min) / 2) } : {}),
      ...(c.modes ? { mode: c.modes[0] } : {}),
      ...(c.pauseResume ? { paused: false } : {}),
      ...(c.fan ? { fan: false } : {}),
      ...(c.workDuration ? { workDurationSeconds: 30 } : {}),
      ...(c.interval ? { intervalSeconds: 120 } : {}),
      errorCode: null,
      firmwareVersion: 'sim-1.2.0',
    };
    this.liquidLevel = c.liquidLevel ? 100 : null;
  }

  get serial(): string {
    return this.config.serialNumber;
  }

  private note(msg: string) {
    this.log.unshift(`${new Date().toISOString()} ${msg}`);
    this.log.length = Math.min(this.log.length, 50);
  }

  private publish(topic: string, payload: string, retain = false) {
    const via = this.gateway ?? this;
    if (!via.client || !via.online) return;
    via.client.publish(topic, payload, { qos: 1, retain });
  }

  async connect(): Promise<void> {
    if (this.gateway) {
      // Child device: reachable only while its gateway is online.
      const gwClient = this.gateway.client;
      if (!this.gateway.online || !gwClient) {
        this.note('gateway offline — child unreachable');
        return;
      }
      this.online = true;
      gwClient.subscribe(topics.cmd(this.serial), { qos: 1 });
      this.announce();
      this.startTimers();
      return;
    }
    if (this.client) return;
    this.startedAt = Date.now();
    await new Promise<void>((resolve, reject) => {
      const client = mqtt.connect(this.brokerUrl, {
        username: this.config.mqttUsername,
        password: this.config.mqttPassword,
        clientId: `sim-${this.serial}`,
        reconnectPeriod: 3000,
        connectTimeout: 5000,
        will: { topic: topics.availability(this.serial), payload: Buffer.from('offline'), qos: 1, retain: true },
      });
      this.client = client;
      let first = true;
      client.on('connect', () => {
        if (this.client !== client) {
          // stale client from an abrupt disconnect: never let it resurrect the device
          client.end(true);
          return;
        }
        this.online = true;
        client.subscribe(topics.cmd(this.serial), { qos: 1 });
        this.announce();
        this.note('connected to broker');
        for (const child of this.children) if (child.wantOnline) void child.connect();
        if (first) {
          first = false;
          resolve();
        }
      });
      client.on('message', (topic, payload) => {
        const serial = topic.split('/')[2];
        const target = serial === this.serial ? this : this.children.find((c) => c.serial === serial);
        if (target && topic.endsWith('/cmd')) target.handleCommand(payload);
      });
      client.on('close', () => {
        if (this.client !== client) return;
        if (this.online) this.note('disconnected from broker');
        this.online = false;
        for (const child of this.children) child.online = false;
      });
      client.on('error', (e) => {
        this.note(`mqtt error: ${e.message}`);
        if (first) {
          first = false;
          reject(e);
        }
      });
    });
    this.startTimers();
  }

  /** Whether QA wants this device online (children reconnect with their gateway). */
  wantOnline = true;

  async disconnect(graceful = true): Promise<void> {
    this.stopTimers();
    if (this.gateway) {
      if (this.online) this.publish(topics.availability(this.serial), 'offline', true);
      this.gateway.client?.unsubscribe(topics.cmd(this.serial));
      this.online = false;
      return;
    }
    const c = this.client;
    this.client = undefined;
    if (!c) return;
    if (graceful) {
      for (const child of this.children) if (child.online) await child.disconnect(true);
      await c.publishAsync(topics.availability(this.serial), 'offline', { qos: 1, retain: true }).catch(() => {});
      await c.endAsync();
    } else {
      // Abrupt loss: the broker publishes the last-will "offline" message.
      c.options.reconnectPeriod = 0;
      c.stream.destroy();
      await c.endAsync(true).catch(() => {});
    }
    this.online = false;
    for (const child of this.children) child.online = false;
  }

  private announce() {
    this.publish(topics.availability(this.serial), 'online', true);
    this.publishState();
  }

  publishState() {
    this.publish(topics.state(this.serial), JSON.stringify(this.state), true);
  }

  private startTimers() {
    this.stopTimers();
    this.timers.push(setInterval(() => this.tick(), this.knobs.telemetryIntervalMs));
    if (this.capabilities.deviceSchedules) this.timers.push(setInterval(() => this.runDeviceSchedule(), 15000));
  }

  private stopTimers() {
    this.timers.forEach(clearInterval);
    this.timers = [];
  }

  /** Periodic simulated telemetry. Liquid drains only while dispensing (power on, not paused). */
  tick() {
    if (!this.online) return;
    const c = this.capabilities;
    if (this.liquidLevel !== null && this.state.power && !this.state.paused && c.consumption) {
      const factor = c.intensity && this.state.intensity !== undefined ? this.state.intensity / c.intensity.max : 1;
      // Accelerated drain for demos: 0.2 %/tick at full intensity.
      this.liquidLevel = Math.max(0, +(this.liquidLevel - 0.2 * factor).toFixed(2));
      if (c.liquidLevel && this.liquidLevel < c.liquidLevel.lowThresholdPercent && this.state.errorCode !== 'E01') {
        this.raiseError('E01', 'Low liquid (simulated)');
      }
    }
    const metrics: Record<string, number | boolean | string> = {};
    for (const key of c.telemetry ?? []) {
      if (key === 'liquidLevelPercent' && this.liquidLevel !== null) metrics.liquidLevelPercent = this.liquidLevel;
      if (key === 'temperatureC') metrics.temperatureC = +(24 + Math.random() * 3).toFixed(1);
      if (key === 'rssi') metrics.rssi = -45 - Math.round(Math.random() * 20);
      if (key === 'uptimeSeconds') metrics.uptimeSeconds = Math.round((Date.now() - this.startedAt) / 1000);
      if (key === 'childCount') metrics.childCount = this.children.filter((x) => x.online).length;
    }
    metrics.power = this.state.power;
    this.publish(topics.telemetry(this.serial), JSON.stringify({ at: new Date().toISOString(), metrics, source: 'SIMULATED' }));
  }

  raiseError(code: string, message: string) {
    this.state.errorCode = code;
    this.publish(topics.event(this.serial), JSON.stringify({ kind: 'error', code, message, at: new Date().toISOString() }));
    this.publishState();
    this.note(`error raised ${code}`);
  }

  clearError() {
    const prev = this.state.errorCode;
    this.state.errorCode = null;
    if (prev) this.publish(topics.event(this.serial), JSON.stringify({ kind: 'error_cleared', code: prev, at: new Date().toISOString() }));
    this.publishState();
  }

  setLiquid(level: number) {
    if (this.liquidLevel === null) throw new Error('This simulated model has no liquid sensor');
    this.liquidLevel = Math.max(0, Math.min(100, level));
    if (this.state.errorCode === 'E01' && this.liquidLevel >= (this.capabilities.liquidLevel?.lowThresholdPercent ?? 0)) this.clearError();
    this.tick();
  }

  /** Publishes a deliberately malformed telemetry message (QA: invalid telemetry handling). */
  sendInvalidTelemetry() {
    this.publish(topics.telemetry(this.serial), '{"metrics": {"liquidLevelPercent": 999}');
  }

  private handleCommand(payload: Buffer) {
    const cmd = decodeCommand(payload);
    if (!cmd) {
      this.note('ignored malformed command');
      return;
    }
    if (this.knobs.dropCommands) {
      this.note(`dropped ${cmd.action} (${cmd.id.slice(0, 8)}) — dropCommands enabled`);
      return;
    }
    // Duplicate delivery (retry/QoS1 redelivery): re-send the cached outcome, never re-execute.
    const cached = this.results.get(cmd.id);
    if (cached) {
      this.note(`duplicate ${cmd.id.slice(0, 8)} — replaying result`);
      this.publish(topics.ack(this.serial), JSON.stringify({ id: cmd.id, at: new Date().toISOString() }));
      this.publish(topics.result(this.serial), JSON.stringify({ id: cmd.id, ...cached, state: this.state, at: new Date().toISOString() }));
      return;
    }
    setTimeout(() => {
      this.publish(topics.ack(this.serial), JSON.stringify({ id: cmd.id, at: new Date().toISOString() }));
      setTimeout(() => this.execute(cmd), this.knobs.resultDelayMs);
    }, this.knobs.ackDelayMs);
  }

  private execute(cmd: DeviceCommand) {
    let outcome: { success: boolean; error?: { code: string; message: string } } = { success: true };
    const v = validateCommand(this.capabilities, cmd.action, cmd.params);
    if (cmd.expiresAt && Date.parse(cmd.expiresAt) < Date.now()) {
      outcome = { success: false, error: { code: 'EXPIRED', message: 'Command expired before execution' } };
    } else if (!v.ok) {
      outcome = { success: false, error: { code: v.code, message: v.message } };
    } else if (this.knobs.failNext > 0) {
      this.knobs.failNext -= 1;
      outcome = { success: false, error: { code: 'DEVICE_ERROR', message: 'Simulated device failure' } };
    } else if (this.state.errorCode === 'E02' && cmd.action !== 'diagnostics.run' && cmd.action !== 'device.restart') {
      outcome = { success: false, error: { code: 'E02', message: 'Pump blocked (simulated)' } };
    } else {
      switch (cmd.action) {
        case 'schedule.set': {
          const sv = validateDeviceScheduleSlots(this.capabilities, cmd.params.slots);
          if (!sv.ok) outcome = { success: false, error: { code: sv.code, message: sv.message } };
          else this.deviceSchedule = { timezone: String(cmd.params.timezone ?? 'UTC'), slots: cmd.params.slots as DeviceScheduleSlot[] };
          break;
        }
        case 'schedule.clear':
          this.deviceSchedule = null;
          break;
        case 'config.reset':
          Object.assign(this.state, new SimulatedDevice(this.config, this.brokerUrl).state);
          break;
        case 'device.restart':
          this.state.errorCode = null;
          this.startedAt = Date.now();
          break;
        case 'diagnostics.run':
          break;
        default:
          this.state = applyActionToState(this.state as unknown as Record<string, unknown>, cmd.action, cmd.params) as unknown as SimState;
      }
    }
    this.results.set(cmd.id, outcome);
    if (this.results.size > 500) this.results.delete(this.results.keys().next().value!);
    this.note(`${cmd.action} ${JSON.stringify(cmd.params)} → ${outcome.success ? 'ok' : outcome.error?.code}`);
    this.publish(topics.result(this.serial), JSON.stringify({ id: cmd.id, ...outcome, state: this.state, at: new Date().toISOString() }));
    if (outcome.success) this.publishState();
  }

  /** Device-side schedule execution (firmware behaviour) using the same pure engine. */
  runDeviceSchedule(at = new Date()) {
    if (!this.deviceSchedule || !this.online) return;
    const desired = resolveDesiredState(
      [{ id: 'device', type: 'WEEKLY', kind: 'NORMAL', timezone: this.deviceSchedule.timezone, enabled: true,
         slots: this.deviceSchedule.slots.map((s) => ({ ...s, daysOfWeek: s.daysOfWeek?.length ? s.daysOfWeek : [1, 2, 3, 4, 5, 6, 7] })) }],
      at,
    );
    if (!desired) return;
    const changed = desired.on !== this.state.power || (desired.on && desired.intensity != null && desired.intensity !== this.state.intensity);
    if (!changed) return;
    this.state.power = desired.on;
    if (desired.on && desired.intensity != null && this.capabilities.intensity) this.state.intensity = desired.intensity;
    this.note(`device schedule → power ${desired.on ? 'on' : 'off'}`);
    this.publish(topics.event(this.serial), JSON.stringify({ kind: 'schedule_applied', message: desired.on ? 'on' : 'off', at: at.toISOString() }));
    this.publishState();
  }

  snapshot() {
    return {
      serialNumber: this.serial,
      modelCode: this.config.modelCode,
      simulated: true,
      online: this.online,
      wantOnline: this.wantOnline,
      gatewaySerial: this.config.gatewaySerial ?? null,
      isGateway: this.isGateway,
      claimed: !!this.config.claimed,
      claimCode: this.config.claimed ? null : this.config.claimCode ?? null,
      pairingUri: !this.config.claimed && this.config.claimCode
        ? `scentos://pair?serial=${encodeURIComponent(this.serial)}&code=${this.config.claimCode}` : null,
      state: this.state,
      liquidLevel: this.liquidLevel,
      deviceSchedule: this.deviceSchedule,
      knobs: this.knobs,
      capabilities: this.capabilities,
      log: this.log.slice(0, 15),
    };
  }
}
