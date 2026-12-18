import { DateTime, IANAZone } from 'luxon';
import type { ScheduleKind, ScheduleType } from '@scent/shared-types';

/**
 * Pure schedule engine. All evaluation is done in the schedule's IANA timezone so that
 * daylight-saving transitions are handled by luxon:
 *  - a slot starting at a local time that does not exist (spring-forward gap) starts at the
 *    first valid instant after the gap;
 *  - an ambiguous local time (fall-back) resolves to the earlier instant.
 * Overnight slots (end <= start) end on the following local day.
 */

export interface ScheduleSlotDef {
  daysOfWeek: number[]; // ISO 1=Mon..7=Sun; used for WEEKLY
  start: string; // HH:mm
  end: string; // HH:mm
  intensity?: number | null;
  mode?: string | null;
}

export interface ScheduleDef {
  id: string;
  name?: string;
  type: ScheduleType;
  kind: ScheduleKind;
  timezone: string;
  enabled: boolean;
  /** Local date YYYY-MM-DD. ONE_TIME: the date. Otherwise: optional validity start. */
  startDate?: string | null;
  /** Local date YYYY-MM-DD, inclusive validity end. */
  endDate?: string | null;
  slots: ScheduleSlotDef[];
}

export interface Occurrence {
  scheduleId: string;
  slotIndex: number;
  localDate: string;
  start: DateTime;
  end: DateTime;
  intensity?: number | null;
  mode?: string | null;
}

export interface DesiredState {
  on: boolean;
  intensity?: number | null;
  mode?: string | null;
  scheduleId: string;
  kind: ScheduleKind;
  /** Slot occurrence key, stable for the duration of one occurrence. */
  occurrenceKey: string | null;
}

const KIND_PRIORITY: Record<ScheduleKind, number> = { NORMAL: 1, HOLIDAY: 2, OVERRIDE: 3 };

export function isValidTimezone(tz: string): boolean {
  return IANAZone.isValidZone(tz);
}

function parseHHMM(v: string): { hour: number; minute: number } {
  const [h, m] = v.split(':').map(Number);
  return { hour: h, minute: m };
}

function appliesOnDate(def: ScheduleDef, slot: ScheduleSlotDef | null, local: DateTime): boolean {
  const iso = local.toISODate()!;
  if (def.type === 'ONE_TIME') {
    if (!def.startDate || iso < def.startDate) return false;
    // A one-time schedule covers startDate..(endDate ?? startDate)
    if (iso > (def.endDate ?? def.startDate)) return false;
    return true;
  }
  if (def.startDate && iso < def.startDate) return false;
  if (def.endDate && iso > def.endDate) return false;
  if (def.type === 'WEEKLY' && slot) return slot.daysOfWeek.includes(local.weekday);
  return true;
}

/** All slot occurrences overlapping [from, to). */
export function occurrencesBetween(def: ScheduleDef, from: Date, to: Date): Occurrence[] {
  if (!def.enabled) return [];
  const zone = def.timezone;
  const out: Occurrence[] = [];
  let day = DateTime.fromJSDate(from, { zone }).startOf('day').minus({ days: 1 });
  const last = DateTime.fromJSDate(to, { zone }).startOf('day');
  const fromMs = from.getTime();
  const toMs = to.getTime();
  while (day <= last) {
    def.slots.forEach((slot, slotIndex) => {
      if (!appliesOnDate(def, slot, day)) return;
      const s = parseHHMM(slot.start);
      const e = parseHHMM(slot.end);
      const start = DateTime.fromObject({ year: day.year, month: day.month, day: day.day, ...s }, { zone });
      const overnight = slot.end <= slot.start;
      const endDay = overnight ? day.plus({ days: 1 }) : day;
      const end = DateTime.fromObject({ year: endDay.year, month: endDay.month, day: endDay.day, ...e }, { zone });
      if (end.toMillis() <= start.toMillis()) return; // degenerate after DST adjustment
      if (start.toMillis() < toMs && end.toMillis() > fromMs) {
        out.push({ scheduleId: def.id, slotIndex, localDate: day.toISODate()!, start, end, intensity: slot.intensity, mode: slot.mode });
      }
    });
    day = day.plus({ days: 1 });
  }
  return out.sort((a, b) => a.start.toMillis() - b.start.toMillis());
}

export function activeOccurrence(def: ScheduleDef, at: Date): Occurrence | null {
  const t = at.getTime();
  return occurrencesBetween(def, new Date(t - 1), new Date(t + 1)).find((o) => o.start.toMillis() <= t && t < o.end.toMillis()) ?? null;
}

/** Holiday/override schedules govern their whole validity date(s), even outside slots. */
function governsDate(def: ScheduleDef, at: Date): boolean {
  if (!def.enabled) return false;
  const local = DateTime.fromJSDate(at, { zone: def.timezone });
  return appliesOnDate(def, null, local);
}

/**
 * Desired device state at `at`, given every schedule that targets the device.
 * Precedence: OVERRIDE > HOLIDAY > NORMAL. A HOLIDAY/OVERRIDE schedule that applies to the
 * current date but has no active slot means OFF (e.g. "closed for the holiday").
 * Returns null if no schedule governs this instant (the device is left untouched).
 */
export function resolveDesiredState(defs: ScheduleDef[], at: Date): DesiredState | null {
  const sorted = [...defs].filter((d) => d.enabled).sort((a, b) => KIND_PRIORITY[b.kind] - KIND_PRIORITY[a.kind]);
  for (const kind of ['OVERRIDE', 'HOLIDAY', 'NORMAL'] as ScheduleKind[]) {
    const ofKind = sorted.filter((d) => d.kind === kind);
    for (const def of ofKind) {
      const occ = activeOccurrence(def, at);
      if (occ) {
        return {
          on: true,
          intensity: occ.intensity,
          mode: occ.mode,
          scheduleId: def.id,
          kind,
          occurrenceKey: `${def.id}:${occ.slotIndex}:${occ.localDate}`,
        };
      }
    }
    if (kind !== 'NORMAL') {
      const governing = ofKind.find((d) => governsDate(d, at));
      if (governing) return { on: false, scheduleId: governing.id, kind, occurrenceKey: null };
    }
  }
  // NORMAL schedules exist but no slot is active → OFF (outside operating hours).
  const normal = sorted.find((d) => d.kind === 'NORMAL' && (d.type !== 'ONE_TIME' || governsDate(d, at)));
  if (normal) return { on: false, scheduleId: normal.id, kind: 'NORMAL', occurrenceKey: null };
  return null;
}

export interface ScheduleConflict {
  scheduleId: string;
  otherScheduleId: string;
  start: string;
  end: string;
}

/**
 * Two schedules of the same kind conflict if any of their occurrences overlap within the
 * evaluation horizon (default 15 days from the later of `now` and the schedules' start dates).
 * Different kinds never conflict: precedence resolves them by design.
 */
export function detectConflicts(a: ScheduleDef, b: ScheduleDef, now: Date = new Date(), horizonDays = 15): ScheduleConflict[] {
  if (a.kind !== b.kind || !a.enabled || !b.enabled) return [];
  const starts = [now.getTime()];
  for (const d of [a, b]) {
    if (d.startDate) starts.push(DateTime.fromISO(d.startDate, { zone: d.timezone }).toMillis());
  }
  const from = new Date(Math.max(...starts) - 24 * 3600_000);
  const to = new Date(from.getTime() + (horizonDays + 1) * 24 * 3600_000);
  const oa = occurrencesBetween(a, from, to);
  const ob = occurrencesBetween(b, from, to);
  const conflicts: ScheduleConflict[] = [];
  for (const x of oa) {
    for (const y of ob) {
      if (x.start.toMillis() < y.end.toMillis() && y.start.toMillis() < x.end.toMillis()) {
        conflicts.push({ scheduleId: a.id, otherScheduleId: b.id, start: x.start.toISO()!, end: x.end.toISO()! });
        if (conflicts.length >= 5) return conflicts;
      }
    }
  }
  return conflicts;
}

/** Overlap between slots of the same schedule (validation at creation time). */
export function selfOverlaps(def: ScheduleDef, now: Date = new Date()): boolean {
  const from = def.startDate ? DateTime.fromISO(def.startDate, { zone: def.timezone }).toJSDate() : now;
  const to = new Date(from.getTime() + 9 * 24 * 3600_000);
  const occ = occurrencesBetween({ ...def, enabled: true }, from, to);
  for (let i = 0; i < occ.length; i++)
    for (let j = i + 1; j < occ.length; j++)
      if (occ[i].start.toMillis() < occ[j].end.toMillis() && occ[j].start.toMillis() < occ[i].end.toMillis()) return true;
  return false;
}

/** Next upcoming occurrences after `from` (for dashboards). */
export function nextOccurrences(def: ScheduleDef, from: Date, count = 3, horizonDays = 14): Occurrence[] {
  return occurrencesBetween(def, from, new Date(from.getTime() + horizonDays * 86_400_000))
    .filter((o) => o.start.toMillis() >= from.getTime())
    .slice(0, count);
}
