import { estimateConsumptionMl, periodRange, summarizeDurations } from '../../src/analytics/intervals';
import { toCsv } from '../../src/analytics/analytics';
import { summarizeGroupCommand } from '../../src/device-groups/device-groups';
import { redact } from '../../src/audit/audit';

const t = (iso: string) => new Date(iso);

describe('status-history durations', () => {
  it('computes uptime and operating time from recorded transitions only', () => {
    const from = t('2026-01-01T00:00:00Z');
    const to = t('2026-01-01T10:00:00Z');
    const s = summarizeDurations(null, [
      { at: t('2026-01-01T02:00:00Z'), connectionState: 'ONLINE', power: false },
      { at: t('2026-01-01T04:00:00Z'), connectionState: 'ONLINE', power: true },
      { at: t('2026-01-01T06:00:00Z'), connectionState: 'OFFLINE', power: null },
      { at: t('2026-01-01T08:00:00Z'), connectionState: 'ONLINE', power: false },
    ], from, to);
    expect(s.observedMs).toBe(8 * 3600_000); // 00:00–02:00 unobserved
    expect(s.onlineMs).toBe(6 * 3600_000);
    expect(s.operatingMs).toBe(2 * 3600_000);
    expect(s.uptimePercent).toBe(75);
  });
  it('carries state from before the period and returns null when nothing is observed', () => {
    const s = summarizeDurations({ at: t('2025-12-31T00:00:00Z'), connectionState: 'ONLINE', power: true }, [], t('2026-01-01T00:00:00Z'), t('2026-01-01T01:00:00Z'));
    expect(s.operatingMs).toBe(3600_000);
    expect(summarizeDurations(null, [], t('2026-01-01T00:00:00Z'), t('2026-01-01T01:00:00Z')).uptimePercent).toBeNull();
  });
  it('estimates consumption only when a rate is known', () => {
    expect(estimateConsumptionMl(2 * 3600_000, 6, 0.5)).toBe(6);
    expect(estimateConsumptionMl(2 * 3600_000, undefined)).toBeNull();
  });
  it('builds report periods', () => {
    const now = t('2026-01-31T00:00:00Z');
    expect(periodRange('weekly', now).from.toISOString()).toBe('2026-01-24T00:00:00.000Z');
  });
});

describe('group command summary', () => {
  it('never reports full success when any device fails', () => {
    expect(summarizeGroupCommand(['SUCCEEDED', 'SUCCEEDED'])).toMatchObject({ outcome: 'ALL_SUCCEEDED' });
    expect(summarizeGroupCommand(['SUCCEEDED', 'UNSUPPORTED'])).toMatchObject({ outcome: 'PARTIAL_FAILURE', failed: 1 });
    expect(summarizeGroupCommand(['SUCCEEDED', 'SENT'])).toMatchObject({ outcome: 'IN_PROGRESS' });
    expect(summarizeGroupCommand(['TIMED_OUT', 'FAILED'])).toMatchObject({ outcome: 'ALL_FAILED' });
  });
});

describe('security helpers', () => {
  it('neutralises CSV formula injection', () => {
    const csv = toCsv({ title: 't', columns: ['a'], rows: [['=cmd()'], ['+1'], ['plain']], notes: [] });
    expect(csv).toContain("'=cmd()");
    expect(csv).toContain("'+1");
  });
  it('redacts secrets from audit metadata', () => {
    expect(redact({ password: 'x', nested: { claimCode: 'y', ok: 1 }, name: 'n' })).toEqual({ password: '[redacted]', nested: { claimCode: '[redacted]', ok: 1 }, name: 'n' });
  });
});
