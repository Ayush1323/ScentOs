import type { Tone } from '../components/ui';

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.round(diff / 1000);
  if (s < 0) return 'in the future';
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d} d ago` : new Date(iso).toLocaleDateString();
}

export function formatDateTime(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', ...(timeZone ? { timeZone } : {}) });
  } catch {
    return new Date(iso).toLocaleString();
  }
}

export function formatTime(iso: string, timeZone?: string): string {
  try {
    return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', ...(timeZone ? { timeZone } : {}) });
  } catch {
    return new Date(iso).toLocaleTimeString();
  }
}

export function formatDate(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—';
}

export const titleCase = (s: string) => s.toLowerCase().replace(/_/g, ' ').replace(/(^|\s)\S/g, (c) => c.toUpperCase());

export function connectionTone(state: string): Tone {
  return state === 'ONLINE' ? 'success' : state === 'OFFLINE' ? 'danger' : 'neutral';
}

export function operatingTone(state: string): Tone {
  return state === 'ACTIVE' ? 'primary' : state === 'ERROR' ? 'danger' : state === 'PAUSED' ? 'warning' : 'neutral';
}

export function commandTone(status: string): Tone {
  if (status === 'SUCCEEDED') return 'success';
  if (['FAILED', 'TIMED_OUT'].includes(status)) return 'danger';
  if (status === 'CANCELLED') return 'neutral';
  if (status === 'QUEUED') return 'warning';
  return 'info';
}

export function severityTone(sev: string): Tone {
  return sev === 'CRITICAL' ? 'danger' : sev === 'WARNING' ? 'warning' : 'info';
}

export const ACTION_LABELS: Record<string, string> = {
  'power.set': 'Power',
  'intensity.set': 'Intensity',
  'mode.set': 'Mode',
  pause: 'Pause',
  resume: 'Resume',
  'workDuration.set': 'Work duration',
  'interval.set': 'Interval',
  'fan.set': 'Fan',
  'schedule.set': 'Device schedule',
  'schedule.clear': 'Clear device schedule',
  'config.reset': 'Reset configuration',
  'device.restart': 'Restart',
  'diagnostics.run': 'Diagnostics',
};

export function describeAction(action: string, params: Record<string, unknown> = {}): string {
  const label = ACTION_LABELS[action] ?? action;
  if (action === 'power.set' || action === 'fan.set') return `${label} ${params.on ? 'on' : 'off'}`;
  if (action === 'intensity.set') return `${label} → ${params.level}`;
  if (action === 'mode.set') return `${label} → ${titleCase(String(params.mode))}`;
  if (action === 'workDuration.set' || action === 'interval.set') return `${label} → ${params.seconds}s`;
  return label;
}

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const daysLabel = (days: number[]) => (!days.length || days.length === 7 ? 'Every day' : days.map((d) => DAYS[d - 1]).join(', '));
