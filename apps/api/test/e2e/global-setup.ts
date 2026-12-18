import { execSync } from 'child_process';
import { join, resolve } from 'path';
import { loadDotEnv } from '@scent/config';

/** Applies migrations to the dedicated test database (never the development database). */
export default async function globalSetup() {
  const root = resolve(__dirname, '../../../..');
  loadDotEnv(join(root, '.env'));
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !url.includes('scent_test')) throw new Error('TEST_DATABASE_URL must point at the scent_test database');
  execSync('npx prisma migrate deploy', {
    cwd: join(root, 'packages/database'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
}
