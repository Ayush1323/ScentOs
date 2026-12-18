import { activeOccurrence, detectConflicts, nextOccurrences, occurrencesBetween, resolveDesiredState, selfOverlaps, type ScheduleDef } from '../src';

const base = (over: Partial<ScheduleDef> = {}): ScheduleDef => ({
  id: 's1', type: 'DAILY', kind: 'NORMAL', timezone: 'Asia/Kolkata', enabled: true,
  slots: [{ daysOfWeek: [], start: '09:00', end: '18:00', intensity: 5 }], ...over,
});
const at = (iso: string) => new Date(iso);

describe('schedule engine', () => {
  it('evaluates daily slots in the schedule timezone', () => {
    // 09:30 IST = 04:00Z
    expect(activeOccurrence(base(), at('2026-03-02T04:00:00Z'))).not.toBeNull();
    expect(activeOccurrence(base(), at('2026-03-02T03:00:00Z'))).toBeNull(); // 08:30 IST
  });

  it('handles overnight schedules across midnight', () => {
    const s = base({ slots: [{ daysOfWeek: [], start: '22:00', end: '02:00' }], timezone: 'UTC' });
    expect(activeOccurrence(s, at('2026-03-02T23:30:00Z'))).not.toBeNull();
    expect(activeOccurrence(s, at('2026-03-03T01:30:00Z'))?.localDate).toBe('2026-03-02');
    expect(activeOccurrence(s, at('2026-03-03T02:30:00Z'))).toBeNull();
  });

  it('weekly overnight slot belongs to the day it starts', () => {
    // Friday 22:00 → Saturday 02:00 only
    const s = base({ type: 'WEEKLY', timezone: 'UTC', slots: [{ daysOfWeek: [5], start: '22:00', end: '02:00' }] });
    expect(activeOccurrence(s, at('2026-03-07T01:00:00Z'))).not.toBeNull(); // Sat 01:00
    expect(activeOccurrence(s, at('2026-03-08T01:00:00Z'))).toBeNull(); // Sun 01:00
  });

  it('follows wall-clock time across DST (America/New_York, spring forward 2026-03-08)', () => {
    const s = base({ timezone: 'America/New_York' });
    const before = occurrencesBetween(s, at('2026-03-07T00:00:00Z'), at('2026-03-07T23:59:00Z'))[0];
    const after = occurrencesBetween(s, at('2026-03-09T00:00:00Z'), at('2026-03-09T23:59:00Z'))[0];
    expect(before.start.toUTC().toISO()).toBe('2026-03-07T14:00:00.000Z'); // EST UTC-5
    expect(after.start.toUTC().toISO()).toBe('2026-03-09T13:00:00.000Z'); // EDT UTC-4
  });

  it('starts a slot inside the DST gap at the first valid instant', () => {
    const s = base({ timezone: 'America/New_York', slots: [{ daysOfWeek: [], start: '02:30', end: '04:00' }] });
    const occ = occurrencesBetween(s, at('2026-03-08T05:00:00Z'), at('2026-03-08T10:00:00Z'))[0];
    expect(occ.start.toUTC().toISO()).toBe('2026-03-08T07:30:00.000Z'); // 03:30 EDT
    expect(occ.end.toUTC().toISO()).toBe('2026-03-08T08:00:00.000Z'); // 04:00 EDT
  });

  it('recomputes when the timezone changes', () => {
    const utc = base({ timezone: 'UTC' });
    const ist = base({ timezone: 'Asia/Kolkata' });
    const t = at('2026-03-02T16:00:00Z'); // 16:00 UTC, 21:30 IST
    expect(activeOccurrence(utc, t)).not.toBeNull();
    expect(activeOccurrence(ist, t)).toBeNull();
  });

  it('one-time schedules only apply on their date', () => {
    const s = base({ type: 'ONE_TIME', timezone: 'UTC', startDate: '2026-04-01' });
    expect(activeOccurrence(s, at('2026-04-01T10:00:00Z'))).not.toBeNull();
    expect(activeOccurrence(s, at('2026-04-02T10:00:00Z'))).toBeNull();
  });

  it('resolves precedence OVERRIDE > HOLIDAY > NORMAL', () => {
    const normal = base({ id: 'n', timezone: 'UTC' });
    const holiday = base({ id: 'h', kind: 'HOLIDAY', type: 'ONE_TIME', timezone: 'UTC', startDate: '2026-12-25', slots: [] });
    const override = base({ id: 'o', kind: 'OVERRIDE', type: 'ONE_TIME', timezone: 'UTC', startDate: '2026-12-25',
      slots: [{ daysOfWeek: [], start: '12:00', end: '13:00', intensity: 2 }] });
    expect(resolveDesiredState([normal], at('2026-12-24T10:00:00Z'))).toMatchObject({ on: true, scheduleId: 'n', intensity: 5 });
    expect(resolveDesiredState([normal], at('2026-12-24T20:00:00Z'))).toMatchObject({ on: false, scheduleId: 'n' });
    expect(resolveDesiredState([normal, holiday], at('2026-12-25T10:00:00Z'))).toMatchObject({ on: false, scheduleId: 'h' });
    expect(resolveDesiredState([normal, holiday, override], at('2026-12-25T12:30:00Z'))).toMatchObject({ on: true, scheduleId: 'o', intensity: 2 });
    expect(resolveDesiredState([], at('2026-12-25T12:30:00Z'))).toBeNull();
    expect(resolveDesiredState([{ ...normal, enabled: false }], at('2026-12-24T10:00:00Z'))).toBeNull();
  });

  it('detects conflicts between overlapping schedules of the same kind', () => {
    const a = base({ id: 'a', timezone: 'UTC' });
    const b = base({ id: 'b', timezone: 'UTC', type: 'WEEKLY', slots: [{ daysOfWeek: [1], start: '17:00', end: '20:00' }] });
    const c = base({ id: 'c', timezone: 'UTC', slots: [{ daysOfWeek: [], start: '18:00', end: '20:00' }] });
    expect(detectConflicts(a, b, at('2026-03-01T00:00:00Z')).length).toBeGreaterThan(0);
    expect(detectConflicts(a, c, at('2026-03-01T00:00:00Z'))).toEqual([]); // touching, not overlapping
    expect(detectConflicts(a, { ...b, kind: 'OVERRIDE' }, at('2026-03-01T00:00:00Z'))).toEqual([]);
    // cross-timezone: 09:00-18:00 IST (03:30-12:30Z) vs 10:00-11:00 UTC
    const d = base({ id: 'd', timezone: 'UTC', slots: [{ daysOfWeek: [], start: '10:00', end: '11:00' }] });
    expect(detectConflicts(base({ id: 'ist' }), d, at('2026-03-01T00:00:00Z')).length).toBeGreaterThan(0);
  });

  it('detects overlapping slots inside one schedule', () => {
    expect(selfOverlaps(base({ slots: [{ daysOfWeek: [], start: '09:00', end: '12:00' }, { daysOfWeek: [], start: '11:00', end: '13:00' }] }))).toBe(true);
    expect(selfOverlaps(base({ slots: [{ daysOfWeek: [], start: '09:00', end: '12:00' }, { daysOfWeek: [], start: '13:00', end: '14:00' }] }))).toBe(false);
  });

  it('lists upcoming occurrences', () => {
    expect(nextOccurrences(base({ timezone: 'UTC' }), at('2026-03-02T12:00:00Z'), 2).map((o) => o.localDate)).toEqual(['2026-03-03', '2026-03-04']);
  });
});
