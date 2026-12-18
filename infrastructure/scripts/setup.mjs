#!/usr/bin/env node
// Creates .env from .env.example with freshly generated local secrets (never committed).
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { randomBytes } from 'crypto';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const target = join(root, '.env');
if (existsSync(target) && !process.argv.includes('--force')) {
  console.log('.env already exists — leaving it untouched (use --force to regenerate).');
  process.exit(0);
}
let env = readFileSync(join(root, '.env.example'), 'utf8');
env = env.replace(/__generate_64_hex__/g, () => randomBytes(32).toString('hex'));
env = env.replace(/__generate__/g, () => randomBytes(18).toString('base64url'));
writeFileSync(target, env, { mode: 0o600 });
console.log('Created .env with generated local secrets.');
