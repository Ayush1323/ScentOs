import { z } from 'zod';

/** Typed environment configuration shared by API, broker and simulator. Secrets never have production defaults. */
const bool = (d: boolean) =>
  z.preprocess((v) => (v === undefined || v === '' ? d : v === true || v === 'true' || v === '1'), z.boolean());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().url(),
  API_PORT: z.coerce.number().int().default(4000),
  API_PUBLIC_URL: z.string().url().default('http://localhost:4000'),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().default(30),
  CREDENTIAL_ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i, 'must be 32 bytes hex'),
  MQTT_URL: z.string().default('mqtt://localhost:1883'),
  MQTT_PORT: z.coerce.number().int().default(1883),
  MQTT_SERVICE_USERNAME: z.string().default('scent-api'),
  MQTT_SERVICE_PASSWORD: z.string().min(12),
  SIMULATOR_PORT: z.coerce.number().int().default(4100),
  SIMULATOR_ENABLED: bool(true),
  SIMULATOR_API_KEY: z.string().min(16).optional(),
  DEV_MAILBOX_ENABLED: bool(false),
  COMMAND_ACK_TIMEOUT_MS: z.coerce.number().int().default(10000),
  COMMAND_MAX_ATTEMPTS: z.coerce.number().int().default(3),
  COMMAND_QUEUE_TTL_MS: z.coerce.number().int().default(300000),
  SCHEDULER_ENABLED: bool(true),
  SCHEDULER_TICK_MS: z.coerce.number().int().default(30000),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().default(300),
});

export type AppConfig = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}\nCopy .env.example to .env and fill it in.`);
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.DEV_MAILBOX_ENABLED) {
    throw new Error('DEV_MAILBOX_ENABLED must be false in production');
  }
  return parsed.data;
}

/** Loads KEY=VALUE pairs from a .env file into process.env without overriding existing values. */
export function loadDotEnv(path: string): void {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('fs') as typeof import('fs');
  if (!fs.existsSync(path)) return;
  for (const line of fs.readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^["']|["']$/g, '');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
