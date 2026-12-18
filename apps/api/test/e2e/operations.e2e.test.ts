import { io } from 'socket.io-client';
import type { AddressInfo } from 'net';
import { configureTestEnv, createHarness, pairDevice, provisionSimDevice, register, waitFor, type Harness, type Session } from './harness';

configureTestEnv();
let h: Harness;
let s: Session;
let deviceId: string;
let sim: Awaited<ReturnType<typeof provisionSimDevice>>['sim'];
const api = (p: string) => `/api/v1${p}`;

beforeAll(async () => {
  h = await createHarness();
  s = await register(h, 'ops');
  const d = await provisionSimDevice(h, 'SIM-AURA-PRO');
  sim = d.sim;
  deviceId = (await pairDevice(h, s, d.serialNumber)).id;
}, 60_000);
afterAll(async () => h?.close());

describe('Maintenance & fragrance (scenario 27)', () => {
  it('records maintenance, advances the plan and lists history', async () => {
    const plan = await h.http().post(api('/maintenance-plans')).set(s.auth()).send({ deviceId, type: 'CLEANING', intervalDays: 30 });
    expect(plan.status).toBe(201);
    const rec = await h.http().post(api('/maintenance-records')).set(s.auth()).send({ deviceId, type: 'CLEANING', notes: 'Nozzle cleaned' });
    expect(rec.status).toBe(201);
    const plans = await h.http().get(api(`/maintenance-plans?deviceId=${deviceId}`)).set(s.auth());
    const next = new Date(plans.body[0].nextDueAt).getTime();
    expect(Math.round((next - Date.now()) / 86_400_000)).toBe(30);
    const future = await h.http().post(api('/maintenance-records')).set(s.auth()).send({ deviceId, type: 'SERVICE', performedAt: '2099-01-01T00:00:00Z' });
    expect(future.body.code).toBe('FUTURE_DATE');
  });

  it('records refills and separates measured/simulated readings from estimates', async () => {
    const f = await h.http().post(api('/fragrance-types')).set(s.auth()).send({ name: 'Amber' });
    const r = await h.http().post(api('/refill-records')).set(s.auth()).send({ deviceId, fragranceTypeId: f.body.id, volumeMl: 500, cartridgeReplaced: true });
    expect(r.status).toBe(201);
    const info = await h.http().get(api(`/devices/${deviceId}/fragrance`)).set(s.auth());
    expect(info.body.fragrance.name).toBe('Amber');
    expect(info.body.liquidSensor).toMatchObject({ available: true, source: 'SIMULATED' });
    expect(info.body.estimate.source).toBe('ESTIMATED');
    expect(info.body.cartridge.capacityMl).toBe(500);
    const records = await h.http().get(api(`/maintenance-records?deviceId=${deviceId}`)).set(s.auth());
    expect(records.body.map((x: { type: string }) => x.type)).toEqual(expect.arrayContaining(['CARTRIDGE_REPLACEMENT', 'CLEANING']));
  });

  it('sends maintenance reminders once per window', async () => {
    const { MaintenanceReminderService } = await import('../../src/maintenance/maintenance');
    const svc = h.app.get(MaintenanceReminderService);
    await h.prisma.maintenancePlan.updateMany({ where: { deviceId }, data: { nextDueAt: new Date(Date.now() - 3600_000), lastRemindedAt: null } });
    expect(await svc.run()).toBeGreaterThan(0);
    expect(await svc.run()).toBe(0);
  });
});

describe('Notifications (scenario 28)', () => {
  it('keeps history with read/unread state', async () => {
    const list = await h.http().get(api('/notifications')).set(s.auth());
    expect(list.body.items.length).toBeGreaterThan(0);
    const first = list.body.items[0];
    expect((await h.http().patch(api(`/notifications/${first.id}/read`)).set(s.auth())).body.readAt).toBeTruthy();
    expect((await h.http().patch(api(`/notifications/${first.id}/unread`)).set(s.auth())).body.readAt).toBeNull();
    await h.http().post(api('/notifications/read-all')).set(s.auth());
    expect((await h.http().get(api('/notifications?unread=true')).set(s.auth())).body.total).toBe(0);
  });

  it('respects notification preferences', async () => {
    await h.http().patch(api('/users/me')).set({ authorization: `Bearer ${s.token}` }).send({ notificationPreferences: { DEVICE_ERROR: false } });
    const before = (await h.http().get(api('/notifications')).set(s.auth())).body.total;
    sim.raiseError('E03', 'hot');
    await new Promise((r) => setTimeout(r, 800));
    const after = await h.http().get(api('/notifications')).set(s.auth());
    expect(after.body.items.filter((n: { type: string }) => n.type === 'DEVICE_ERROR')).toHaveLength(0);
    expect(after.body.total).toBe(before);
    sim.clearError();
  });
});

describe('Analytics & exports (scenario 29)', () => {
  it('computes the overview from real recorded state', async () => {
    const o = await h.http().get(api('/analytics/overview')).set(s.auth());
    expect(o.body.totals).toMatchObject({ total: 1, online: 1, simulated: 1, withLiquidSensor: 1 });
  });

  it('exports CSV with formula-injection protection', async () => {
    await h.http().patch(api(`/devices/${deviceId}`)).set(s.auth()).send({ name: '=HYPERLINK("x")' });
    const res = await h.http().get(api('/analytics/export?report=devices&format=csv&period=weekly')).set(s.auth());
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text.split('\n')[0]).toMatch(/^Device,Serial,Simulated/);
    expect(res.text).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('exports PDF reports', async () => {
    for (const report of ['devices', 'fragrance', 'maintenance', 'schedules', 'errors', 'locations']) {
      const res = await h.http().get(api(`/analytics/export?report=${report}&format=pdf&period=monthly`)).set(s.auth()).buffer(true).parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect((res.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    }
  });

  it('returns JSON reports with uptime computed from status history', async () => {
    const r = await h.http().get(api('/analytics/devices?period=daily')).set(s.auth());
    expect(r.body.columns).toContain('Uptime %');
    expect(r.body.rows[0][5]).toBeGreaterThan(0);
  });
});

describe('Realtime (WebSocket)', () => {
  it('streams device updates to members and rejects outsiders', async () => {
    const { port } = h.app.getHttpServer().address() as AddressInfo;
    const url = `http://127.0.0.1:${port}`;
    const member = io(url, { path: '/realtime', transports: ['websocket'], auth: { token: s.token, organizationId: s.orgId } });
    await new Promise<void>((resolve) => member.on('ready', () => resolve()));
    const got = new Promise<unknown>((resolve) => member.on('device.status', resolve));
    sim.state.intensity = 3;
    sim.publishState();
    expect(await got).toMatchObject({ id: deviceId });
    member.close();

    const outsider = await register(h, 'outsider');
    const bad = io(url, { path: '/realtime', transports: ['websocket'], auth: { token: outsider.token, organizationId: s.orgId } });
    await waitFor(async () => bad.connected, (c) => c === false, 5000);
    await new Promise<void>((resolve) => bad.on('disconnect', () => resolve()));
    bad.close();
  });
});
