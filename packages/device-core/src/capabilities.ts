import { CommandAction, type DeviceCapabilities, type DeviceScheduleSlot } from './contracts';

export type ValidationResult = { ok: true } | { ok: false; code: string; message: string };

const ok: ValidationResult = { ok: true };
const fail = (code: string, message: string): ValidationResult => ({ ok: false, code, message });

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Which capability each action requires. */
export function actionSupported(caps: DeviceCapabilities, action: string): boolean {
  switch (action) {
    case CommandAction.POWER_SET:
      return !!caps.power;
    case CommandAction.INTENSITY_SET:
      return !!caps.intensity;
    case CommandAction.MODE_SET:
      return !!caps.modes && caps.modes.length > 0;
    case CommandAction.PAUSE:
    case CommandAction.RESUME:
      return !!caps.pauseResume;
    case CommandAction.WORK_DURATION_SET:
      return !!caps.workDuration;
    case CommandAction.INTERVAL_SET:
      return !!caps.interval;
    case CommandAction.FAN_SET:
      return !!caps.fan;
    case CommandAction.SCHEDULE_SET:
    case CommandAction.SCHEDULE_CLEAR:
      return !!caps.deviceSchedules;
    case CommandAction.CONFIG_RESET:
      return !!caps.resetConfig;
    case CommandAction.RESTART:
      return !!caps.restart;
    case CommandAction.DIAGNOSTICS_RUN:
      return !!caps.diagnostics;
    default:
      return false;
  }
}

export function supportedActions(caps: DeviceCapabilities): string[] {
  return Object.values(CommandAction).filter((a) => actionSupported(caps, a));
}

/** Validates an action + params against a device's declared capabilities. */
export function validateCommand(
  caps: DeviceCapabilities,
  action: string,
  params: Record<string, unknown> = {},
): ValidationResult {
  if (!(Object.values(CommandAction) as string[]).includes(action)) {
    return fail('UNKNOWN_ACTION', `Unknown action "${action}"`);
  }
  if (!actionSupported(caps, action)) {
    return fail('UNSUPPORTED_CAPABILITY', `This device does not support "${action}"`);
  }
  switch (action) {
    case CommandAction.POWER_SET:
    case CommandAction.FAN_SET:
      return typeof params.on === 'boolean' ? ok : fail('INVALID_PARAMS', '"on" must be a boolean');
    case CommandAction.INTENSITY_SET: {
      const { min, max, step } = caps.intensity!;
      const level = params.level;
      if (typeof level !== 'number' || !Number.isFinite(level)) return fail('INVALID_PARAMS', '"level" must be a number');
      if (level < min || level > max) return fail('OUT_OF_RANGE', `Intensity must be between ${min} and ${max}`);
      if (Math.abs((level - min) / step - Math.round((level - min) / step)) > 1e-9)
        return fail('OUT_OF_RANGE', `Intensity must be a multiple of ${step}`);
      return ok;
    }
    case CommandAction.MODE_SET:
      return typeof params.mode === 'string' && caps.modes!.includes(params.mode)
        ? ok
        : fail('INVALID_PARAMS', `Mode must be one of: ${caps.modes!.join(', ')}`);
    case CommandAction.WORK_DURATION_SET:
    case CommandAction.INTERVAL_SET: {
      const range = action === CommandAction.WORK_DURATION_SET ? caps.workDuration! : caps.interval!;
      const s = params.seconds;
      if (typeof s !== 'number' || !Number.isInteger(s)) return fail('INVALID_PARAMS', '"seconds" must be an integer');
      if (s < range.minSeconds || s > range.maxSeconds)
        return fail('OUT_OF_RANGE', `Seconds must be between ${range.minSeconds} and ${range.maxSeconds}`);
      return ok;
    }
    case CommandAction.SCHEDULE_SET:
      return validateDeviceScheduleSlots(caps, params.slots);
    default:
      return ok;
  }
}

/** Checks a slot list against the firmware's schedule limits (device-side schedules). */
export function validateDeviceScheduleSlots(caps: DeviceCapabilities, slots: unknown): ValidationResult {
  const ds = caps.deviceSchedules;
  if (!ds) return fail('UNSUPPORTED_CAPABILITY', 'This device cannot store schedules on the device');
  if (!Array.isArray(slots)) return fail('INVALID_PARAMS', '"slots" must be an array');
  if (slots.length > ds.maxSlots)
    return fail('DEVICE_SCHEDULE_LIMIT', `This device stores at most ${ds.maxSlots} schedule slots (got ${slots.length})`);
  for (const raw of slots as DeviceScheduleSlot[]) {
    if (!raw || !HHMM.test(raw.start) || !HHMM.test(raw.end))
      return fail('INVALID_PARAMS', 'Slot start/end must be HH:mm');
    if (raw.start === raw.end) return fail('INVALID_PARAMS', 'Slot start and end must differ');
    if (raw.end < raw.start && !ds.supportsOvernight)
      return fail('DEVICE_SCHEDULE_LIMIT', 'This device does not support overnight slots');
    const allDays = raw.daysOfWeek?.length === 7;
    if (!ds.supportsDaysOfWeek && raw.daysOfWeek && !allDays)
      return fail('DEVICE_SCHEDULE_LIMIT', 'This device only supports every-day slots');
    if (raw.intensity !== undefined) {
      if (!ds.supportsIntensityPerSlot)
        return fail('DEVICE_SCHEDULE_LIMIT', 'This device does not support per-slot intensity');
      if (caps.intensity && (raw.intensity < caps.intensity.min || raw.intensity > caps.intensity.max))
        return fail('OUT_OF_RANGE', 'Slot intensity out of range');
    }
  }
  return ok;
}

/** UI hint: list of control groups to render for a device. Mirrors capabilities exactly. */
export function controlsFor(caps: DeviceCapabilities): string[] {
  const out: string[] = [];
  if (caps.power) out.push('power');
  if (caps.intensity) out.push('intensity');
  if (caps.modes?.length) out.push('mode');
  if (caps.pauseResume) out.push('pauseResume');
  if (caps.workDuration) out.push('workDuration');
  if (caps.interval) out.push('interval');
  if (caps.fan) out.push('fan');
  if (caps.restart) out.push('restart');
  if (caps.resetConfig) out.push('resetConfig');
  if (caps.diagnostics) out.push('diagnostics');
  return out;
}

/** Applies a successful command to a status snapshot (used by simulator & optimistic previews). */
export function applyActionToState<T extends Record<string, unknown>>(
  state: T,
  action: string,
  params: Record<string, unknown>,
): T {
  const s: Record<string, unknown> = { ...state };
  switch (action) {
    case CommandAction.POWER_SET:
      s.power = params.on;
      break;
    case CommandAction.INTENSITY_SET:
      s.intensity = params.level;
      break;
    case CommandAction.MODE_SET:
      s.mode = params.mode;
      break;
    case CommandAction.PAUSE:
      s.paused = true;
      break;
    case CommandAction.RESUME:
      s.paused = false;
      break;
    case CommandAction.WORK_DURATION_SET:
      s.workDurationSeconds = params.seconds;
      break;
    case CommandAction.INTERVAL_SET:
      s.intervalSeconds = params.seconds;
      break;
    case CommandAction.FAN_SET:
      s.fan = params.on;
      break;
  }
  return s as T;
}
