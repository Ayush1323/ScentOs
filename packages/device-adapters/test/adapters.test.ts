import { spawn, type ChildProcess } from 'child_process';
import { createServer, type Server } from 'http';
import { join } from 'path';
import mqtt from 'mqtt';
import { topics, type AdapterEvent } from '@scent/device-core';
import { AdapterRegistry, BleRemoteAdapter, GatewayAdapter, HttpPlatformAdapter, MqttPlatformAdapter, SimulatorAdapter } from '../src';

const PORT = 18911;
const URL = `mqtt://127.0.0.1:${PORT}`;
let broker: ChildProcess;
const identity = (serial: string) => ({ serialNumber: serial, manufacturerCode: 'SCENTOS-SIM', modelCode: 'SIM-AURA-PRO', simulated: true });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  broker = spawn(process.execPath, [join(__dirname, '../../../infrastructure/scripts/test-broker.mjs'), String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((res) => broker.stdout!.on('data', (d) => d.toString().includes('listening') && res()));
});
afterAll(() => broker.kill());

describe('MqttPlatformAdapter (SPP/1)', () => {
  it('dispatches commands as SENT and surfaces ack/result events from the device', async () => {
    const adapter = new MqttPlatformAdapter({ url: URL, username: 'x', password: 'y' });
    const events: AdapterEvent[] = [];
    adapter.onEvent((e) => events.push(e));
    await adapter.start();
    await wait(300);
    const device = await mqtt.connectAsync(URL, { clientId: 'fake-dev' });
    await device.subscribeAsync(topics.cmd('DEV-1'));
    device.on('message', (_t, p) => {
      const cmd = JSON.parse(p.toString());
      device.publish(topics.ack('DEV-1'), JSON.stringify({ id: cmd.id }));
      device.publish(topics.result('DEV-1'), JSON.stringify({ id: cmd.id, success: true, state: { power: true } }));
    });
    const dispatch = await adapter.executeCommand(identity('DEV-1'), { id: 'cmd-1', action: 'power.set', params: { on: true }, issuedAt: '', expiresAt: '' });
    expect(dispatch.status).toBe('SENT');
    await wait(400);
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['ack', 'result']));
    expect((await adapter.getStatus(identity('DEV-1'))).power).toBe(true);
    await device.endAsync();
    await adapter.stop();
  });

  it('reports availability changes and rejects invalid uplinks', async () => {
    const adapter = new SimulatorAdapter({ url: URL, username: 'x', password: 'y' });
    const events: AdapterEvent[] = [];
    adapter.onEvent((e) => events.push(e));
    await adapter.start();
    await wait(300);
    const device = await mqtt.connectAsync(URL, { clientId: 'fake-dev-2' });
    device.publish(topics.availability('DEV-2'), 'online');
    device.publish(topics.telemetry('DEV-2'), '{bad');
    await wait(300);
    expect(events.find((e) => e.type === 'availability')).toMatchObject({ online: true });
    expect(events.find((e) => e.type === 'invalid')).toMatchObject({ reason: 'Malformed JSON' });
    expect((await adapter.discover()).map((d) => d.id)).toContain('DEV-2');
    expect(adapter.simulated).toBe(true);
    await device.endAsync();
    await adapter.stop();
  });

  it('fails dispatch when the broker is unreachable', async () => {
    const adapter = new MqttPlatformAdapter({ url: 'mqtt://127.0.0.1:1', username: 'x', password: 'y', connectTimeoutMs: 300 });
    await adapter.start();
    const d = await adapter.executeCommand(identity('X-1'), { id: 'c', action: 'power.set', params: { on: true }, issuedAt: '', expiresAt: '' });
    expect(d).toMatchObject({ status: 'FAILED', error: { code: 'BROKER_UNAVAILABLE' } });
    await adapter.stop();
  });
});

describe('GatewayAdapter', () => {
  it('refuses to dispatch to children of an offline gateway', async () => {
    const adapter = new GatewayAdapter({ url: URL, username: 'x', password: 'y' });
    await adapter.start();
    await wait(300);
    adapter.setTopology([{ childSerial: 'CHILD-1', gatewaySerial: 'GW-1' }]);
    const d = await adapter.executeCommand(identity('CHILD-1'), { id: 'c', action: 'power.set', params: { on: true }, issuedAt: '', expiresAt: '' });
    expect(d).toMatchObject({ status: 'FAILED', error: { code: 'GATEWAY_OFFLINE' } });
    await adapter.stop();
  });
});

describe('HttpPlatformAdapter', () => {
  let server: Server;
  let base = '';
  beforeAll(async () => {
    const results = new Map<string, number>();
    server = createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/spp/v1/commands') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          results.set(JSON.parse(body).id, Date.now());
          res.writeHead(202).end('{}');
        });
        return;
      }
      if (req.url?.startsWith('/spp/v1/commands/')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'SUCCEEDED', state: { power: true } }));
        return;
      }
      if (req.url === '/spp/v1/state') return void res.writeHead(200).end(JSON.stringify({ power: false }));
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => server.close());

  it('dispatches over HTTP and polls for the device result', async () => {
    const adapter = new HttpPlatformAdapter(() => base, { pollIntervalMs: 50 });
    const events: AdapterEvent[] = [];
    adapter.onEvent((e) => events.push(e));
    expect((await adapter.getStatus(identity('H-1'))).connection).toBe('ONLINE');
    const d = await adapter.executeCommand(identity('H-1'), { id: 'h1', action: 'power.set', params: { on: true }, issuedAt: '', expiresAt: new Date(Date.now() + 2000).toISOString() });
    expect(d.status).toBe('SENT');
    await wait(300);
    expect(events.find((e) => e.type === 'result')).toMatchObject({ result: { status: 'SUCCEEDED' } });
  });

  it('reports an unreachable device as FAILED/OFFLINE', async () => {
    const adapter = new HttpPlatformAdapter(() => 'http://127.0.0.1:1', { timeoutMs: 300 });
    expect((await adapter.getStatus(identity('H-2'))).connection).toBe('OFFLINE');
    expect((await adapter.executeCommand(identity('H-2'), { id: 'h2', action: 'power.set', params: { on: true }, issuedAt: '', expiresAt: '' })).status).toBe('FAILED');
  });
});

describe('BLE and registry', () => {
  it('never claims remote BLE control without a gateway', async () => {
    const d = await new BleRemoteAdapter().executeCommand();
    expect(d).toMatchObject({ status: 'FAILED', error: { code: 'REQUIRES_LOCAL_CONNECTION' } });
  });
  it('resolves adapters by id and alias', () => {
    const ble = new BleRemoteAdapter();
    const reg = new AdapterRegistry().register(ble, 'alias-1');
    expect(reg.get('ble-remote')).toBe(ble);
    expect(reg.get('alias-1')).toBe(ble);
    expect(reg.all()).toHaveLength(1);
  });
});
