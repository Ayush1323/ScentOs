/**
 * Pure helpers turning recorded status history into durations. Only recorded transitions are used:
 * time before the first known record is "unknown" and excluded (never assumed online/on).
 */
export interface StatusPoint {
  at: Date;
  connectionState: 'ONLINE' | 'OFFLINE' | 'UNKNOWN';
  power: boolean | null;
}

export interface DurationSummary {
  observedMs: number;
  onlineMs: number;
  operatingMs: number;
  /** null when nothing was observed in the period. */
  uptimePercent: number | null;
}

/**
 * @param before last record before `from` (state carried into the period), if any
 * @param points records within [from, to), any order
 */
export function summarizeDurations(before: StatusPoint | null, points: StatusPoint[], from: Date, to: Date): DurationSummary {
  const sorted = [...points].filter((p) => p.at >= from && p.at < to).sort((a, b) => a.at.getTime() - b.at.getTime());
  let online: boolean | null = before ? before.connectionState === 'ONLINE' : null;
  let power: boolean | null = before ? before.power : null;
  let cursor = from.getTime();
  let observedMs = 0;
  let onlineMs = 0;
  let operatingMs = 0;
  const advance = (until: number) => {
    const span = until - cursor;
    if (span <= 0) return;
    if (online !== null) {
      observedMs += span;
      if (online) {
        onlineMs += span;
        if (power === true) operatingMs += span;
      }
    }
    cursor = until;
  };
  for (const p of sorted) {
    advance(p.at.getTime());
    if (p.connectionState !== 'UNKNOWN') online = p.connectionState === 'ONLINE';
    if (p.power !== null) power = p.power;
  }
  advance(Math.min(to.getTime(), Date.now()));
  return { observedMs, onlineMs, operatingMs, uptimePercent: observedMs > 0 ? Math.round((onlineMs / observedMs) * 1000) / 10 : null };
}

/**
 * ESTIMATED consumption (ml) = operating hours × manufacturer/simulator rate at max × intensity factor.
 * Returns null when the model publishes no consumption rate — the UI then says "unknown".
 */
export function estimateConsumptionMl(operatingMs: number, rateMlPerHourAtMax: number | undefined, intensityFactor = 1): number | null {
  if (!rateMlPerHourAtMax) return null;
  return Math.round((operatingMs / 3_600_000) * rateMlPerHourAtMax * Math.min(1, Math.max(0, intensityFactor)) * 10) / 10;
}

export function periodRange(period: 'daily' | 'weekly' | 'monthly', now = new Date(), from?: string, to?: string): { from: Date; to: Date } {
  if (from && to) return { from: new Date(from), to: new Date(to) };
  const days = period === 'daily' ? 1 : period === 'weekly' ? 7 : 30;
  return { from: new Date(now.getTime() - days * 86_400_000), to: now };
}
