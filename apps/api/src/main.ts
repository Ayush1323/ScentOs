import 'reflect-metadata';
import { join, resolve } from 'path';
import { loadDotEnv } from '@scent/config';

loadDotEnv(join(resolve(__dirname, '../../..'), '.env'));

async function bootstrap() {
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule, configureApp } = await import('./app.module');
  const app = await NestFactory.create(AppModule, { logger: ['log', 'warn', 'error'] });
  configureApp(app);
  const port = Number(process.env.API_PORT ?? 4000);
  await app.listen(port, '0.0.0.0');
  console.log(`[api] listening on http://localhost:${port}/api/v1 — docs at http://localhost:${port}/api/docs`);
}
bootstrap().catch((e) => {
  console.error('[api] failed to start:', e.message);
  process.exit(1);
});
