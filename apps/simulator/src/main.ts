/**
 * ScentOS Device Simulator — SIMULATED machines + QA control panel (http://localhost:4100).
 * Development tool only. Every device it runs is labelled simulated end-to-end.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'http';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';
import QRCode from 'qrcode';
import { loadDotEnv } from '@scent/config';
import { Fleet } from './fleet';

const ROOT = resolve(__dirname, '../../..');
loadDotEnv(join(ROOT, '.env'));

const PORT = Number(process.env.SIMULATOR_PORT ?? 4100);
const BROKER = process.env.MQTT_URL ?? 'mqtt://localhost:1883';
const API = process.env.API_PUBLIC_URL ?? 'http://localhost:4000';
const FLEET_FILE = process.env.SIM_FLEET_FILE ?? join(ROOT, '.data/simulator/fleet.json');

const fleet = new Fleet(BROKER, FLEET_FILE);
fleet.load();

function json(res: ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return {};
  }
}

async function provision(modelCode: string) {
  const res = await fetch(`${API}/api/v1/dev/simulator/provision`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-simulator-key': process.env.SIMULATOR_API_KEY ?? '' },
    body: JSON.stringify({ modelCode }),
  });
  if (!res.ok) throw new Error(`API refused provisioning (${res.status}): ${await res.text()}`);
  const cfg = (await res.json()) as { serialNumber: string; modelCode: string; claimCode: string; mqttUsername: string; mqttPassword: string };
  const dev = fleet.add({ ...cfg, claimed: false });
  fleet.persist();
  await dev.connect();
  return dev.snapshot();
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
    const parts = url.pathname.split('/').filter(Boolean);
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(readFileSync(join(__dirname, '../public/index.html')));
    }
    if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { ok: true, devices: fleet.devices.size });
    if (req.method === 'GET' && url.pathname === '/api/devices') {
      return json(res, 200, [...fleet.devices.values()].map((d) => d.snapshot()));
    }
    if (req.method === 'POST' && url.pathname === '/api/provision') {
      const body = await readBody(req);
      return json(res, 201, await provision(String(body.modelCode ?? 'SIM-AURA-PRO')));
    }
    if (parts[0] === 'api' && parts[1] === 'devices' && parts[2]) {
      const dev = fleet.get(decodeURIComponent(parts[2]));
      if (!dev) return json(res, 404, { error: 'Unknown simulated device' });
      const action = parts[3];
      if (req.method === 'GET' && action === 'qr.svg') {
        const uri = dev.snapshot().pairingUri;
        if (!uri) return json(res, 404, { error: 'Device already claimed' });
        res.writeHead(200, { 'content-type': 'image/svg+xml' });
        return res.end(await QRCode.toString(uri, { type: 'svg', margin: 1, width: 180 }));
      }
      if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
      const body = await readBody(req);
      switch (action) {
        case 'online':
          dev.wantOnline = true;
          await dev.connect();
          break;
        case 'offline':
          dev.wantOnline = false;
          await dev.disconnect(body.abrupt !== true);
          break;
        case 'error':
          dev.raiseError(String(body.code ?? 'E02'), String(body.message ?? 'Simulated fault'));
          break;
        case 'clear-error':
          dev.clearError();
          break;
        case 'liquid':
          dev.setLiquid(Number(body.level));
          break;
        case 'invalid-telemetry':
          dev.sendInvalidTelemetry();
          break;
        case 'telemetry':
          dev.tick();
          break;
        case 'knobs':
          Object.assign(dev.knobs, {
            ...(body.ackDelayMs !== undefined ? { ackDelayMs: Number(body.ackDelayMs) } : {}),
            ...(body.resultDelayMs !== undefined ? { resultDelayMs: Number(body.resultDelayMs) } : {}),
            ...(body.dropCommands !== undefined ? { dropCommands: !!body.dropCommands } : {}),
            ...(body.failNext !== undefined ? { failNext: Number(body.failNext) } : {}),
          });
          break;
        default:
          return json(res, 404, { error: 'Unknown action' });
      }
      return json(res, 200, dev.snapshot());
    }
    json(res, 404, { error: 'Not found' });
  } catch (e) {
    json(res, 400, { error: (e as Error).message });
  }
});

async function main() {
  console.log(`[sim] SIMULATOR — ${fleet.devices.size} simulated devices, broker ${BROKER}`);
  if (fleet.devices.size === 0) console.log('[sim] fleet file empty — run `pnpm db:seed` first');
  await fleet.connectAll();
  server.listen(PORT, () => console.log(`[sim] control panel on http://localhost:${PORT}`));
}

const shutdown = async () => {
  await fleet.stopAll();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
void main();
