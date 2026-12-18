import Storage from 'expo-sqlite/kv-store';

/** Local diagnostic log (ring buffer in SQLite). Never contains tokens or passwords. */
export interface LogEntry {
  at: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

const KEY = 'scentos.diagnosticLog';
const MAX = 300;
let buffer: LogEntry[] | null = null;
const SECRET = /(bearer\s+\S+|password\S*|token\S*)/gi;

function load(): LogEntry[] {
  if (buffer) return buffer;
  try {
    buffer = JSON.parse(Storage.getItemSync(KEY) ?? '[]');
  } catch {
    buffer = [];
  }
  return buffer!;
}

export function log(level: LogEntry['level'], message: string) {
  const entries = load();
  entries.unshift({ at: new Date().toISOString(), level, message: message.replace(SECRET, '[redacted]').slice(0, 500) });
  entries.length = Math.min(entries.length, MAX);
  try {
    Storage.setItemSync(KEY, JSON.stringify(entries));
  } catch {
    /* storage unavailable (tests) */
  }
}

export function readLogs(): LogEntry[] {
  return [...load()];
}

export function clearLogs() {
  buffer = [];
  Storage.setItemSync(KEY, '[]');
}
