import { join, resolve } from 'path';
import { loadDotEnv } from '@scent/config';
import { PrismaClient } from '@scent/database';
import { startBroker } from './broker';

loadDotEnv(join(resolve(__dirname, '../../..'), '.env'));

async function main() {
  const port = Number(process.env.MQTT_PORT ?? 1883);
  const servicePassword = process.env.MQTT_SERVICE_PASSWORD;
  if (!servicePassword) throw new Error('MQTT_SERVICE_PASSWORD missing — run `node infrastructure/scripts/setup.mjs`');
  const prisma = new PrismaClient();
  const broker = await startBroker({
    port,
    serviceUsername: process.env.MQTT_SERVICE_USERNAME ?? 'scent-api',
    servicePassword,
    prisma,
    log: (m) => console.log(`[broker] ${m}`),
  });
  broker.aedes.on('clientReady', (c) => console.log(`[broker] client connected ${c.id}`));
  broker.aedes.on('clientDisconnect', (c) => console.log(`[broker] client disconnected ${c.id}`));
  console.log(`[broker] MQTT broker (auth + ACL) listening on mqtt://localhost:${port}`);
  const stop = async () => {
    await broker.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
main().catch((e) => {
  console.error('[broker] failed to start:', e.message);
  process.exit(1);
});
