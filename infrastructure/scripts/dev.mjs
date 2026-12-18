#!/usr/bin/env node
/**
 * One-command local stack:
 *   pnpm dev              → Postgres, migrations, seed, MQTT broker, API, simulator, Metro (mobile)
 *   pnpm dev --no-mobile  → everything except Metro
 *   pnpm dev:infra        → Postgres + MQTT broker only
 * Ctrl+C stops every process this script started.
 */
import { spawn, execSync } from 'child_process';
import { connect } from 'net';
import { existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Set(process.argv.slice(2));
const infraOnly = args.has('--infra-only');
const withMobile = !infraOnly && !args.has('--no-mobile');
const colors = { postgres: 36, broker: 35, api: 32, simulator: 95, mobile: 33, setup: 37 };
const children = [];

const say = (name, line) => process.stdout.write(`\x1b[${colors[name] ?? 37}m[${name}]\x1b[0m ${line}\n`);
const portOpen = (port) => new Promise((res) => { const s = connect(port, '127.0.0.1'); s.once('connect', () => { s.end(); res(true); }); s.once('error', () => res(false)); });
const waitPort = async (port, name, ms = 60000) => { const t = Date.now(); while (!(await portOpen(port))) { if (Date.now() - t > ms) throw new Error(`${name} did not open port ${port}`); await new Promise((r) => setTimeout(r, 500)); } };

function run(name, cmd, argv, cwd = root, env = {}) {
  const child = spawn(cmd, argv, { cwd, env: { ...process.env, ...env, FORCE_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const pipe = (stream) => { let buf = ''; stream.on('data', (d) => { buf += d; const lines = buf.split('\n'); buf = lines.pop(); lines.forEach((l) => say(name, l)); }); };
  pipe(child.stdout); pipe(child.stderr);
  child.on('exit', (code) => say(name, `exited (${code})`));
  children.push(child);
  return child;
}

function shutdown() {
  say('setup', 'stopping…');
  for (const c of children.reverse()) c.kill('SIGTERM');
  setTimeout(() => process.exit(0), 1500);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

if (!existsSync(join(root, '.env'))) execSync('node infrastructure/scripts/setup.mjs', { cwd: root, stdio: 'inherit' });
const env = Object.fromEntries((await import('fs')).readFileSync(join(root, '.env'), 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const pgPort = Number(env.POSTGRES_PORT ?? 55432);
const mqttPort = Number(env.MQTT_PORT ?? 1883);
const apiPort = Number(env.API_PORT ?? 4000);

if (await portOpen(pgPort)) say('postgres', `already running on ${pgPort}`);
else { run('postgres', process.execPath, ['infrastructure/scripts/postgres.mjs']); await waitPort(pgPort, 'postgres'); }

say('setup', 'building workspace packages…');
execSync('pnpm turbo run build --filter=@scent/database... --filter=@scent/broker --filter=@scent/simulator --filter=@scent/api --output-logs=errors-only', { cwd: root, stdio: 'inherit' });
say('setup', 'applying migrations + seed…');
execSync('pnpm --filter @scent/database migrate:deploy', { cwd: root, stdio: 'inherit' });
execSync('pnpm --filter @scent/database seed', { cwd: root, stdio: 'inherit' });

if (await portOpen(mqttPort)) say('broker', `port ${mqttPort} already in use — assuming the broker is running`);
else { run('broker', process.execPath, ['dist/main.js'], join(root, 'apps/broker')); await waitPort(mqttPort, 'broker'); }

if (!infraOnly) {
  if (await portOpen(apiPort)) say('api', `port ${apiPort} already in use — not starting another API`);
  else { run('api', process.execPath, ['--enable-source-maps', 'dist/main.js'], join(root, 'apps/api')); await waitPort(apiPort, 'api'); }
  run('simulator', process.execPath, ['dist/main.js'], join(root, 'apps/simulator'));
  if (withMobile) run('mobile', 'npx', ['expo', 'start', '--dev-client'], join(root, 'apps/mobile'));
  say('setup', `API http://localhost:${apiPort}/api/v1 · docs http://localhost:${apiPort}/api/docs · simulator http://localhost:${env.SIMULATOR_PORT ?? 4100}`);
  say('setup', 'Demo login: owner@demo.scentos.local / DemoPass123! (DEMO DATA)');
}
