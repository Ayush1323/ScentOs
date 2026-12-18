#!/usr/bin/env node
// Full-system tests: real API + PostgreSQL (scent_test) + MQTT broker + simulated devices.
import { execSync } from 'child_process';
import { connect } from 'net';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const open = await new Promise((res) => { const s = connect(55432, '127.0.0.1'); s.once('connect', () => { s.end(); res(true); }); s.once('error', () => res(false)); });
if (!open) { console.error('PostgreSQL is not running. Start it with `pnpm db:start` (or `pnpm dev:infra`).'); process.exit(1); }
execSync('pnpm turbo run build --filter=@scent/api... --filter=@scent/broker --filter=@scent/simulator --output-logs=errors-only', { cwd: root, stdio: 'inherit' });
execSync('pnpm --filter @scent/api test:e2e', { cwd: root, stdio: 'inherit' });
