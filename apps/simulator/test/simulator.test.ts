import { spawn, type ChildProcess } from 'child_process';
import { join } from 'path';
import mqtt, { type MqttClient } from 'mqtt';
import { topics } from '@scent/device-core';
import { Fleet } from '../src/fleet';

const PORT = 18921;
const URL = `mqtt://127.0.0.1:${PORT}`;
let broker: ChildProcess;
let server: MqttClient;
const messages: Array<{ topic: string; body: string }> = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const send = (serial: string, cmd: object) => server.publishAsync(topics.cmd(serial), JSON.stringify({ issuedAt: '', expiresAt: new Date(Date.now() + 60_000).toISOString(), params: {}, ...cmd }));
const results = (id: string) => messages.filter((m) => m.topic.endsWith('/result') && JSON.parse(m.body).id === id).map((m) => JSON.parse(m.body));

beforeAll(async () => {
  broker = spawn(process.execPath, [join(__dirname, '../../../infrastructure/scripts/test-broker.mjs'), String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((res) => broker.stdout!.on('data', (d) => d.toString().includes('listening') && res()));
  server = await mqtt.connectAsync(URL);
  await server.subscribeAsync('scent/v1/+/+');
  server.on('message', (topic, p) => messages.push({ topic, body: p.toString() }));
});
afterAll(async () => {
  await server.endAsync();
  broker.kill();
});

describe('SimulatedDevice', () => {
  const fleet = new Fleet(URL, undefined, { ackDelayMs: 10, resultDelayMs: 20, telemetryIntervalMs: 600_000 });
  afterAll(() => fleet.stopAll());

  it('announces itself as online and labels all telemetry as simulated', async () => {
    const d = fleet.add({ serialNumber: 'SIM-T-1', modelCode: 'SIM-AURA-PRO', mqttUsername: 'u', mqttPassword: 'p' });
    await d.connect();
    d.tick();
    await wait(200);
    expect(messages.some((m) => m.topic === topics.availability('SIM-T-1') && m.body === 'online')).toBe(true);
    const tel = messages.find((m) => m.topic === topics.telemetry('SIM-T-1'))!;
    expect(JSON.parse(tel.body).source).toBe('SIMULATED');
  });

  it('acknowledges, executes, and de-duplicates repeated command ids', async () => {
    const d = fleet.get('SIM-T-1')!;
    await send('SIM-T-1', { id: 'c-1', action: 'intensity.set', params: { level: 9 } });
    await wait(200);
    await send('SIM-T-1', { id: 'c-1', action: 'intensity.set', params: { level: 2 } });
    await wait(200);
    expect(d.state.intensity).toBe(9); // replay did not re-execute
    expect(results('c-1')).toHaveLength(2);
    expect(results('c-1').every((r) => r.success)).toBe(true);
  });

  it('rejects unsupported and expired commands', async () => {
    const b = fleet.add({ serialNumber: 'SIM-T-2', modelCode: 'SIM-BASIC', mqttUsername: 'u', mqttPassword: 'p' });
    await b.connect();
    await send('SIM-T-2', { id: 'c-2', action: 'intensity.set', params: { level: 2 } });
    await send('SIM-T-2', { id: 'c-3', action: 'power.set', params: { on: true }, expiresAt: new Date(Date.now() - 1000).toISOString() });
    await wait(200);
    expect(results('c-2')[0].error.code).toBe('UNSUPPORTED_CAPABILITY');
    expect(results('c-3')[0].error.code).toBe('EXPIRED');
    expect(() => b.setLiquid(50)).toThrow(/no liquid sensor/);
  });

  it('drops commands when asked (timeout testing) and fails on demand', async () => {
    const d = fleet.get('SIM-T-1')!;
    d.knobs.dropCommands = true;
    await send('SIM-T-1', { id: 'c-4', action: 'power.set', params: { on: true } });
    await wait(150);
    expect(messages.some((m) => !m.topic.endsWith('/cmd') && m.body.includes('"c-4"'))).toBe(false); // ignore our own downlink
    d.knobs.dropCommands = false;
    d.knobs.failNext = 1;
    await send('SIM-T-1', { id: 'c-5', action: 'power.set', params: { on: true } });
    await wait(150);
    expect(results('c-5')[0]).toMatchObject({ success: false, error: { code: 'DEVICE_ERROR' } });
  });

  it('runs device-side schedules in the device timezone', async () => {
    const d = fleet.get('SIM-T-1')!;
    await send('SIM-T-1', { id: 'c-6', action: 'schedule.set', params: { timezone: 'UTC', slots: [{ daysOfWeek: [1, 2, 3, 4, 5, 6, 7], start: '09:00', end: '17:00', intensity: 4 }] } });
    await wait(150);
    d.runDeviceSchedule(new Date('2026-01-05T10:00:00Z'));
    expect(d.state).toMatchObject({ power: true, intensity: 4 });
    d.runDeviceSchedule(new Date('2026-01-05T18:00:00Z'));
    expect(d.state.power).toBe(false);
  });

  it('publishes a last-will offline message on abrupt disconnect and reconnects', async () => {
    const d = fleet.get('SIM-T-1')!;
    messages.length = 0;
    await d.disconnect(false);
    await wait(500);
    expect(messages.some((m) => m.topic === topics.availability('SIM-T-1') && m.body === 'offline')).toBe(true);
    await d.connect();
    await wait(200);
    expect(d.online).toBe(true);
  });

  it('routes child devices through their gateway', async () => {
    const gw = fleet.add({ serialNumber: 'SIM-GW-T', modelCode: 'SIM-GATEWAY', mqttUsername: 'u', mqttPassword: 'p' });
    const child = fleet.add({ serialNumber: 'SIM-CH-T', modelCode: 'SIM-MINI', mqttUsername: 'u', mqttPassword: 'p', gatewaySerial: 'SIM-GW-T' });
    await gw.connect();
    await wait(200);
    expect(child.online).toBe(true);
    await send('SIM-CH-T', { id: 'c-7', action: 'power.set', params: { on: true } });
    await wait(200);
    expect(child.state.power).toBe(true);
    await gw.disconnect(true);
    expect(child.online).toBe(false);
  });
});
