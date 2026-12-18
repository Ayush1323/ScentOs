import type { AdapterEvent, CommandResult, DeviceCommand, DeviceStatus } from './contracts';
import type { CommandStatus, DataSource } from '@scent/shared-types';

/**
 * ScentOS Platform Protocol v1 (SPP/1) — MQTT topic and message conventions.
 *
 * This is the platform's OWN open protocol, used by the simulator and intended for
 * gateways/firmware that choose to implement it. It is NOT a manufacturer protocol and
 * no third-party machine is assumed to speak it. Specification: docs/hardware/platform-protocol-v1.md
 *
 *   scent/v1/{serial}/cmd           server → device   DeviceCommand JSON (QoS 1)
 *   scent/v1/{serial}/ack           device → server   { id, at }
 *   scent/v1/{serial}/result        device → server   { id, success, error?, state?, at }
 *   scent/v1/{serial}/state         device → server   retained partial DeviceStatus
 *   scent/v1/{serial}/telemetry     device → server   { at, metrics, source }
 *   scent/v1/{serial}/event         device → server   { kind, code?, message?, at }
 *   scent/v1/{serial}/availability  device → server   retained "online" | "offline" (LWT)
 */
export const TOPIC_PREFIX = 'scent/v1';
export const SERIAL_PATTERN = /^[A-Za-z0-9_-]{3,64}$/;

export const topics = {
  cmd: (serial: string) => `${TOPIC_PREFIX}/${serial}/cmd`,
  ack: (serial: string) => `${TOPIC_PREFIX}/${serial}/ack`,
  result: (serial: string) => `${TOPIC_PREFIX}/${serial}/result`,
  state: (serial: string) => `${TOPIC_PREFIX}/${serial}/state`,
  telemetry: (serial: string) => `${TOPIC_PREFIX}/${serial}/telemetry`,
  event: (serial: string) => `${TOPIC_PREFIX}/${serial}/event`,
  availability: (serial: string) => `${TOPIC_PREFIX}/${serial}/availability`,
  /** Server subscription covering every device → server channel. */
  allDeviceUplinks: `${TOPIC_PREFIX}/+/+`,
};

export const UPLINK_CHANNELS = ['ack', 'result', 'state', 'telemetry', 'event', 'availability'] as const;
export const DOWNLINK_CHANNELS = ['cmd'] as const;

export function parseTopic(topic: string): { serial: string; channel: string } | null {
  const parts = topic.split('/');
  if (parts.length !== 4 || `${parts[0]}/${parts[1]}` !== TOPIC_PREFIX) return null;
  if (!SERIAL_PATTERN.test(parts[2])) return null;
  return { serial: parts[2], channel: parts[3] };
}

/**
 * MQTT ACL: may `username` (bound to the given serials) access `topic`?
 * Devices may publish only their own uplinks and subscribe only to their own cmd topic.
 * A gateway is bound to its own serial plus its child serials.
 */
export function aclAllows(
  allowedSerials: readonly string[],
  topic: string,
  operation: 'publish' | 'subscribe',
): boolean {
  const parsed = parseTopic(topic);
  if (!parsed || !allowedSerials.includes(parsed.serial)) return false;
  if (operation === 'publish') return (UPLINK_CHANNELS as readonly string[]).includes(parsed.channel);
  return (DOWNLINK_CHANNELS as readonly string[]).includes(parsed.channel);
}

const MAX_PAYLOAD_BYTES = 16 * 1024;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isIso = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

/** Validates and converts an uplink MQTT message into a normalized AdapterEvent. */
export function decodeUplink(topic: string, payload: Buffer | string, simulated: boolean): AdapterEvent {
  const parsed = parseTopic(topic);
  if (!parsed) return { type: 'invalid', topic, reason: 'Unknown topic' };
  const { serial, channel } = parsed;
  const text = typeof payload === 'string' ? payload : payload.toString('utf8');
  if (Buffer.byteLength(text) > MAX_PAYLOAD_BYTES) return { type: 'invalid', serialNumber: serial, topic, reason: 'Payload too large' };

  if (channel === 'availability') {
    if (text !== 'online' && text !== 'offline')
      return { type: 'invalid', serialNumber: serial, topic, reason: 'availability must be "online" or "offline"' };
    return { type: 'availability', serialNumber: serial, online: text === 'online', at: new Date().toISOString() };
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { type: 'invalid', serialNumber: serial, topic, reason: 'Malformed JSON' };
  }
  if (!isObj(body)) return { type: 'invalid', serialNumber: serial, topic, reason: 'Payload must be an object' };

  switch (channel) {
    case 'ack':
      if (typeof body.id !== 'string') return { type: 'invalid', serialNumber: serial, topic, reason: 'ack.id missing' };
      return { type: 'ack', serialNumber: serial, commandId: body.id, at: isIso(body.at) ? (body.at as string) : new Date().toISOString() };
    case 'result': {
      if (typeof body.id !== 'string' || typeof body.success !== 'boolean')
        return { type: 'invalid', serialNumber: serial, topic, reason: 'result requires id and success' };
      const err = isObj(body.error)
        ? { code: String(body.error.code ?? 'DEVICE_ERROR'), message: String(body.error.message ?? 'Device reported failure') }
        : undefined;
      const result: CommandResult = {
        commandId: body.id,
        status: (body.success ? 'SUCCEEDED' : 'FAILED') as CommandStatus,
        error: body.success ? undefined : (err ?? { code: 'DEVICE_ERROR', message: 'Device reported failure' }),
        state: isObj(body.state) ? sanitizeState(body.state) : undefined,
        at: isIso(body.at) ? (body.at as string) : new Date().toISOString(),
      };
      return { type: 'result', serialNumber: serial, result };
    }
    case 'state':
      return { type: 'status', serialNumber: serial, status: { ...sanitizeState(body), simulated } };
    case 'telemetry': {
      if (!isObj(body.metrics)) return { type: 'invalid', serialNumber: serial, topic, reason: 'telemetry.metrics missing' };
      const metrics: Record<string, number | string | boolean> = {};
      for (const [k, v] of Object.entries(body.metrics)) {
        if (!/^[a-zA-Z][a-zA-Z0-9_.]{0,63}$/.test(k)) return { type: 'invalid', serialNumber: serial, topic, reason: `Invalid metric key ${k}` };
        if (typeof v === 'number' && !Number.isFinite(v)) return { type: 'invalid', serialNumber: serial, topic, reason: `Metric ${k} not finite` };
        if (!['number', 'string', 'boolean'].includes(typeof v)) return { type: 'invalid', serialNumber: serial, topic, reason: `Metric ${k} has invalid type` };
        metrics[k] = v as number | string | boolean;
      }
      if (typeof metrics.liquidLevelPercent === 'number' && (metrics.liquidLevelPercent < 0 || metrics.liquidLevelPercent > 100))
        return { type: 'invalid', serialNumber: serial, topic, reason: 'liquidLevelPercent out of range' };
      // A device can never claim MEASURED if it is a simulator.
      const declared = body.source === 'MEASURED' ? 'MEASURED' : 'SIMULATED';
      const source: DataSource = simulated ? 'SIMULATED' : declared;
      return {
        type: 'telemetry',
        telemetry: { serialNumber: serial, at: isIso(body.at) ? (body.at as string) : new Date().toISOString(), metrics, source },
      };
    }
    case 'event':
      if (typeof body.kind !== 'string') return { type: 'invalid', serialNumber: serial, topic, reason: 'event.kind missing' };
      return {
        type: 'event',
        serialNumber: serial,
        kind: body.kind,
        code: typeof body.code === 'string' ? body.code : undefined,
        message: typeof body.message === 'string' ? body.message.slice(0, 500) : undefined,
        at: isIso(body.at) ? (body.at as string) : new Date().toISOString(),
      };
    default:
      return { type: 'invalid', serialNumber: serial, topic, reason: `Channel ${channel} is not an uplink` };
  }
}

function sanitizeState(raw: Record<string, unknown>): Partial<DeviceStatus> {
  const s: Partial<DeviceStatus> = {};
  if (typeof raw.power === 'boolean') s.power = raw.power;
  if (typeof raw.intensity === 'number' && Number.isFinite(raw.intensity)) s.intensity = raw.intensity;
  if (typeof raw.mode === 'string') s.mode = raw.mode.slice(0, 32);
  if (typeof raw.paused === 'boolean') s.paused = raw.paused;
  if (typeof raw.fan === 'boolean') s.fan = raw.fan;
  if (typeof raw.workDurationSeconds === 'number') s.workDurationSeconds = raw.workDurationSeconds;
  if (typeof raw.intervalSeconds === 'number') s.intervalSeconds = raw.intervalSeconds;
  if (raw.errorCode === null || typeof raw.errorCode === 'string') s.errorCode = raw.errorCode as string | null;
  if (typeof raw.firmwareVersion === 'string') s.firmwareVersion = raw.firmwareVersion.slice(0, 32);
  return s;
}

export function encodeCommand(cmd: DeviceCommand): string {
  return JSON.stringify(cmd);
}

export function decodeCommand(payload: Buffer | string): DeviceCommand | null {
  try {
    const body = JSON.parse(typeof payload === 'string' ? payload : payload.toString('utf8'));
    if (!isObj(body) || typeof body.id !== 'string' || typeof body.action !== 'string') return null;
    return {
      id: body.id,
      action: body.action as DeviceCommand['action'],
      params: isObj(body.params) ? body.params : {},
      issuedAt: String(body.issuedAt ?? ''),
      expiresAt: String(body.expiresAt ?? ''),
    };
  } catch {
    return null;
  }
}
