/**
 * End-to-end harness: real NestJS app + real PostgreSQL (scent_test) + real MQTT broker with
 * auth/ACL (apps/broker) + SIMULATED devices (apps/simulator). Nothing in the device path is mocked.
 */
import 'reflect-metadata';
import { join, resolve } from 'path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { loadDotEnv } from '@scent/config';

const ROOT = resolve(__dirname, '../../../..');
loadDotEnv(join(ROOT, '.env'));

let portSeed = 18830 + (Number(process.env.JEST_WORKER_ID ?? 1) - 1) * 10;

export function configureTestEnv(overrides: Record<string, string> = {}) {
  const mqttPort = String(portSeed++);
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    MQTT_PORT: mqttPort,
    MQTT_URL: `mqtt://127.0.0.1:${mqttPort}`,
    COMMAND_ACK_TIMEOUT_MS: '1500',
    COMMAND_MAX_ATTEMPTS: '2',
    COMMAND_QUEUE_TTL_MS: '6000',
    SCHEDULER_ENABLED: 'false',
    DEV_MAILBOX_ENABLED: 'true',
    SIMULATOR_ENABLED: 'true',
    THROTTLE_DISABLED: 'true',
    ...overrides,
  });
}

export interface Harness {
  app: INestApplication;
  http: () => ReturnType<typeof request>;
  prisma: import('@scent/database').PrismaClient;
  broker: { close: () => Promise<void> };
  startBroker: () => Promise<void>;
  stopBroker: () => Promise<void>;
  fleet: import('@scent/simulator').Fleet;
  close: () => Promise<void>;
}

export async function createHarness(): Promise<Harness> {
  const { PrismaClient, syncRegistry } = await import('@scent/database');
  const prisma = new PrismaClient();
  await resetDatabase(prisma);
  await syncRegistry(prisma);

  let broker = await startBrokerProcess();

  const { Test } = await import('@nestjs/testing');
  const { AppModule, configureApp } = await import('../../src/app.module');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(app);
  await app.init();
  await app.listen(0);

  const { Fleet } = await import('@scent/simulator');
  const fleet = new Fleet(process.env.MQTT_URL!, undefined, { ackDelayMs: 30, resultDelayMs: 60, telemetryIntervalMs: 600_000 });

  const h: Harness = {
    app,
    http: () => request(app.getHttpServer()),
    prisma,
    get broker() {
      return broker;
    },
    startBroker: async () => {
      broker = await startBrokerProcess();
    },
    stopBroker: async () => {
      await broker.close();
    },
    fleet,
    close: async () => {
      await fleet.stopAll().catch(() => {});
      await app.close();
      await broker.close().catch(() => {});
      await prisma.$disconnect();
    },
  };
  return h;
}

/**
 * Runs the real broker (apps/broker, auth + ACL against the test DB) as a child process.
 * (Aedes is ESM-only and cannot be loaded inside Jest's CommonJS module registry.)
 */
async function startBrokerProcess(): Promise<{ close: () => Promise<void> }> {
  const { spawn } = await import('child_process');
  const child = spawn(process.execPath, [join(ROOT, 'apps/broker/dist/main.js')], {
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('broker did not start')), 15_000);
    child.stdout.on('data', (d: Buffer) => {
      if (d.toString().includes('listening')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', (d: Buffer) => process.stderr.write(d));
    child.on('exit', (code) => reject(new Error(`broker exited ${code}`)));
  });
  return {
    close: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once('exit', () => resolve());
        child.kill('SIGTERM');
      }),
  };
}

/** Truncates every application table in the TEST database. */
export async function resetDatabase(prisma: import('@scent/database').PrismaClient) {
  const url = process.env.DATABASE_URL ?? '';
  if (!url.includes('scent_test')) throw new Error('Refusing to reset a non-test database');
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
  if (tables.length) await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
}

export const PASSWORD = 'TestPass1234';
let emailCounter = 0;
export const uniqueEmail = (tag: string) => `${tag}-${Date.now().toString(36)}-${emailCounter++}@test.local`;

export interface Session {
  token: string;
  refreshToken: string;
  userId: string;
  email: string;
  orgId: string;
  auth: () => Record<string, string>;
}

export async function register(h: Harness, tag: string, business = true): Promise<Session> {
  const email = uniqueEmail(tag);
  const res = await h.http().post('/api/v1/auth/register').send({
    email, password: PASSWORD, fullName: `Test ${tag}`, accountType: business ? 'BUSINESS' : 'INDIVIDUAL',
    ...(business ? { organizationName: `${tag} Org` } : {}), timezone: 'UTC',
  });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return sessionFrom(res.body, email);
}

export function sessionFrom(body: { accessToken: string; refreshToken: string; user: { id: string; organizations: Array<{ id: string }> } }, email: string, orgId?: string): Session {
  const s: Session = {
    token: body.accessToken,
    refreshToken: body.refreshToken,
    userId: body.user.id,
    email,
    orgId: orgId ?? body.user.organizations[0]?.id,
    auth: () => ({ authorization: `Bearer ${s.token}`, 'x-organization-id': s.orgId }),
  };
  return s;
}

export async function login(h: Harness, email: string, orgId?: string): Promise<Session> {
  const res = await h.http().post('/api/v1/auth/login').send({ email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return sessionFrom(res.body, email, orgId);
}

let serialCounter = 0;
/** Provisions a SIMULATED device (factory registry) and starts it in the in-process simulator. */
export async function provisionSimDevice(h: Harness, modelCode: 'SIM-AURA-PRO' | 'SIM-BASIC' | 'SIM-MINI' | 'SIM-GATEWAY', opts: { gatewaySerial?: string; connect?: boolean; children?: string[] } = {}) {
  const { hashSecret } = await import('@scent/database');
  const model = await h.prisma.deviceModel.findFirstOrThrow({ where: { code: modelCode } });
  const serialNumber = `T-${modelCode.slice(4, 6)}-${Date.now().toString(36).toUpperCase()}${serialCounter++}`;
  const claimCode = 'ABCD2345';
  const mqttPassword = `pw-${serialNumber}-secret`;
  const mqttUsername = `dev-${serialNumber.toLowerCase()}`;
  await h.prisma.provisionedDevice.create({
    data: { serialNumber, modelId: model.id, claimCodeHash: await hashSecret(claimCode), mqttUsername, mqttPasswordHash: await hashSecret(mqttPassword), aclSerials: [serialNumber, ...(opts.children ?? [])], simulated: true },
  });
  const sim = h.fleet.add({ serialNumber, modelCode, claimCode, mqttUsername, mqttPassword, gatewaySerial: opts.gatewaySerial });
  if (opts.connect !== false) await sim.connect();
  return { serialNumber, claimCode, sim };
}

export async function pairDevice(h: Harness, s: Session, serialNumber: string, extra: Record<string, unknown> = {}) {
  const res = await h.http().post('/api/v1/devices/register').set(s.auth()).send({ serialNumber, claimCode: 'ABCD2345', ...extra });
  if (res.status !== 201) throw new Error(`pair failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.device as { id: string; connectionState: string; serialNumber: string };
}

export async function waitFor<T>(fn: () => Promise<T>, predicate: (v: T) => boolean, timeoutMs = 8000, intervalMs = 100): Promise<T> {
  const start = Date.now();
  let last: T = await fn();
  while (!predicate(last)) {
    if (Date.now() - start > timeoutMs) throw new Error(`waitFor timed out; last value: ${JSON.stringify(last)}`);
    await new Promise((r) => setTimeout(r, intervalMs));
    last = await fn();
  }
  return last;
}

export async function commandStatus(h: Harness, s: Session, id: string) {
  return (await h.http().get(`/api/v1/commands/${id}`).set(s.auth())).body as { status: string; errorCode: string | null; attempts: number };
}
