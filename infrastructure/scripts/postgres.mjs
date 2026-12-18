#!/usr/bin/env node
/**
 * Local PostgreSQL without Docker/Homebrew, using the `embedded-postgres` npm package
 * (official PostgreSQL binaries packaged by zonky). Data lives in .data/postgres.
 * Runs in the foreground; Ctrl+C stops the server cleanly.
 *   node infrastructure/scripts/postgres.mjs          start (creates cluster + databases on first run)
 */
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const envFile = join(root, '.env');
const env = Object.fromEntries(
  existsSync(envFile)
    ? readFileSync(envFile, 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])
    : [],
);
const port = Number(process.env.POSTGRES_PORT ?? env.POSTGRES_PORT ?? 55432);
const dataDir = join(root, '.data/postgres');
const firstRun = !existsSync(join(dataDir, 'PG_VERSION'));

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'scent',
  password: 'scent_dev_password',
  port,
  persistent: true,
  onLog: () => {},
  onError: (m) => console.error('[postgres]', String(m).trim()),
});

if (firstRun) {
  console.log('[postgres] initialising cluster in .data/postgres …');
  await pg.initialise();
}
await pg.start();
for (const db of ['scent', 'scent_test']) {
  try {
    await pg.createDatabase(db);
    console.log(`[postgres] created database ${db}`);
  } catch (e) {
    if (!String(e?.message ?? e).includes('already exists')) throw e;
  }
}
console.log(`[postgres] ready on localhost:${port}`);
const stop = async () => {
  console.log('[postgres] stopping…');
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
