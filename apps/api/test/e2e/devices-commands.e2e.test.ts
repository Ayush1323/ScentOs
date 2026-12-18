import { commandStatus, configureTestEnv, createHarness, pairDevice, provisionSimDevice, register, waitFor, type Harness, type Session } from './harness';

configureTestEnv();
let h: Harness;
let s: Session;
const api = (p: string) => `/api/v1${p}`;

beforeAll(async () => {
  h = await createHarness();
  s = await register(h, 'devices');
}, 60_000);
afterAll(async () => h?.close());

const send = (deviceId: string, action: string, params: Record<string, unknown> = {}, idempotencyKey?: string) =>
  h.http().post(api(`/devices/${deviceId}/commands`)).set(s.auth()).send({ action, params, ...(idempotencyKey ? { idempotencyKey } : {}) });
const waitStatus = (id: string, statuses: string[], ms = 10_000) => waitFor(() => commandStatus(h, s, id), (c) => statuses.includes(c.status), ms);
const device = async (id: string) => (await h.http().get(api(`/devices/${id}`)).set(s.auth())).body;

describe('Pairing & registration (scenarios 6, 10, 11, 12)', () => {
  it('discovers online unclaimed simulated devices on the local broker', async () => {
    const d = await provisionSimDevice(h, 'SIM-AURA-PRO');
    const found = await waitFor(() => h.http().get(api('/devices/discover/network')).set(s.auth()), (r) => r.body.some((x: { serialNumber: string }) => x.serialNumber === d.serialNumber));
    expect(found.body.find((x: { serialNumber: string }) => x.serialNumber === d.serialNumber)).toMatchObject({ simulated: true, modelCode: 'SIM-AURA-PRO' });
  });

  it('rejects incorrect pairing information', async () => {
    const d = await provisionSimDevice(h, 'SIM-BASIC');
    const wrong = await h.http().post(api('/devices/register')).set(s.auth()).send({ serialNumber: d.serialNumber, claimCode: 'ZZZZ9999' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('PAIRING_FAILED');
    const unknown = await h.http().post(api('/devices/register')).set(s.auth()).send({ serialNumber: 'NO-SUCH-SERIAL', claimCode: 'ABCD2345' });
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe('DEVICE_NOT_FOUND');
    const badQr = await h.http().post(api('/devices/pair')).set(s.auth()).send({ qr: 'https://example.com/not-a-device' });
    expect(badQr.body.code).toBe('QR_UNRECOGNISED');
  });

  it('rejects unsupported manufacturers/models', async () => {
    const res = await h.http().post(api('/devices/register')).set(s.auth()).send({ serialNumber: 'ACME-0001', claimCode: 'ABCD2345', manufacturerCode: 'ACME', modelCode: 'X1' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('UNSUPPORTED_MODEL');
  });

  it('pairs via QR, runs a connection test, and rejects duplicate registration', async () => {
    const d = await provisionSimDevice(h, 'SIM-AURA-PRO');
    const res = await h.http().post(api('/devices/pair')).set(s.auth()).send({ qr: `scentos://pair?serial=${d.serialNumber}&code=ABCD2345`, name: 'Lobby' });
    expect(res.status).toBe(201);
    expect(res.body.device).toMatchObject({ name: 'Lobby', simulated: true });
    expect(res.body.connectionTest.state).toBe('ONLINE');
    const dup = await h.http().post(api('/devices/register')).set(s.auth()).send({ serialNumber: d.serialNumber, claimCode: 'ABCD2345' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('ALREADY_REGISTERED');
  });

  it('represents capabilities per model (only supported controls)', async () => {
    const basic = await provisionSimDevice(h, 'SIM-BASIC');
    const id = (await pairDevice(h, s, basic.serialNumber)).id;
    const caps = await h.http().get(api(`/devices/${id}/capabilities`)).set(s.auth());
    expect(caps.body.controls).toEqual(['power', 'diagnostics']);
    expect(caps.body.supportedActions).toEqual(['power.set', 'diagnostics.run']);
    expect(caps.body.verificationStatus).toBe('SIMULATOR_TESTED');
    const res = await send(id, 'intensity.set', { level: 3 });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('UNSUPPORTED_CAPABILITY');
  });
});

describe('Command lifecycle (scenarios 13–17)', () => {
  let pro: Awaited<ReturnType<typeof provisionSimDevice>>;
  let id: string;
  beforeAll(async () => {
    pro = await provisionSimDevice(h, 'SIM-AURA-PRO');
    id = (await pairDevice(h, s, pro.serialNumber)).id;
  });

  it('reports SENT on acceptance and SUCCEEDED only after the device confirms', async () => {
    const res = await send(id, 'intensity.set', { level: 7 });
    expect(res.status).toBe(201);
    expect(['SENT', 'ACKNOWLEDGED']).toContain(res.body.status);
    const done = await waitStatus(res.body.id, ['SUCCEEDED']);
    expect(done).toMatchObject({ status: 'SUCCEEDED' });
    const c = (await h.http().get(api(`/commands/${res.body.id}`)).set(s.auth())).body;
    expect(c.acknowledgedAt).toBeTruthy();
    expect(c.resultState.intensity).toBe(7);
    expect(pro.sim.state.intensity).toBe(7);
    expect((await device(id)).state.intensity).toBe(7);
  });

  it('is idempotent for the same idempotency key', async () => {
    const a = await send(id, 'power.set', { on: true }, 'idem-key-0001');
    const b = await send(id, 'power.set', { on: true }, 'idem-key-0001');
    expect(b.body.id).toBe(a.body.id);
    expect(b.body.duplicate).toBe(true);
    await waitStatus(a.body.id, ['SUCCEEDED']);
    expect(await h.prisma.deviceCommand.count({ where: { idempotencyKey: 'idem-key-0001' } })).toBe(1);
  });

  it('collapses a duplicate in-flight command', async () => {
    pro.sim.knobs.ackDelayMs = 500;
    const a = await send(id, 'fan.set', { on: true });
    const b = await send(id, 'fan.set', { on: true });
    expect(b.body.id).toBe(a.body.id);
    pro.sim.knobs.ackDelayMs = 30;
    await waitStatus(a.body.id, ['SUCCEEDED']);
  });

  it('marks a device failure as FAILED with the device error', async () => {
    pro.sim.knobs.failNext = 1;
    const res = await send(id, 'mode.set', { mode: 'AUTO' });
    const done = await waitStatus(res.body.id, ['FAILED']);
    expect(done.errorCode).toBe('DEVICE_ERROR');
  });

  it('retries with the same id and then TIMES OUT when the device never acknowledges', async () => {
    pro.sim.knobs.dropCommands = true;
    const res = await send(id, 'intensity.set', { level: 2 });
    const done = await waitStatus(res.body.id, ['TIMED_OUT'], 15_000);
    pro.sim.knobs.dropCommands = false;
    expect(done.errorCode).toBe('NO_ACKNOWLEDGEMENT');
    expect(done.attempts).toBe(2);
  });

  it('queues commands for an offline device and delivers them on reconnect (scenarios 13, 14)', async () => {
    await pro.sim.disconnect(false); // abrupt: broker publishes the last will
    await waitFor(() => device(id), (d) => d.connectionState === 'OFFLINE');
    const res = await send(id, 'power.set', { on: false });
    expect(res.body.status).toBe('QUEUED');
    await waitFor(() => h.http().get(api('/notifications')).set(s.auth()), (r) => r.body.items.some((n: { type: string }) => n.type === 'DEVICE_OFFLINE'));
    await pro.sim.connect();
    await waitFor(() => device(id), (d) => d.connectionState === 'ONLINE');
    expect((await waitStatus(res.body.id, ['SUCCEEDED'])).status).toBe('SUCCEEDED');
    expect(pro.sim.state.power).toBe(false);
    const history = await h.http().get(api(`/devices/${id}/history`)).set(s.auth());
    expect(history.body.status.map((x: { connectionState: string }) => x.connectionState)).toEqual(expect.arrayContaining(['OFFLINE', 'ONLINE']));
  });

  it('expires queued commands and allows cancelling them', async () => {
    await pro.sim.disconnect(true);
    await waitFor(() => device(id), (d) => d.connectionState === 'OFFLINE');
    const a = await send(id, 'intensity.set', { level: 4 });
    const b = await send(id, 'intensity.set', { level: 5 });
    expect((await h.http().post(api(`/commands/${b.body.id}/cancel`)).set(s.auth())).body.status).toBe('CANCELLED');
    const expired = await waitStatus(a.body.id, ['TIMED_OUT'], 15_000);
    expect(expired.errorCode).toBe('EXPIRED_IN_QUEUE');
    await pro.sim.connect();
    await waitFor(() => device(id), (d) => d.connectionState === 'ONLINE');
    expect(pro.sim.state.intensity).not.toBe(5);
  });

  it('rejects invalid telemetry and counts it in diagnostics (scenario 26)', async () => {
    pro.sim.sendInvalidTelemetry();
    const diag = await waitFor(
      () => h.http().get(api(`/devices/${id}/diagnostics`)).set(s.auth()),
      (r) => r.body.checks.some((c: { name: string; ok: boolean }) => c.name.startsWith('Invalid messages') && !c.ok),
    );
    expect(diag.body.simulated).toBe(true);
    const level = (await device(id)).liquidLevel.percent;
    expect(level === null || level <= 100).toBe(true);
  });

  it('records simulated liquid level and raises a low-liquid alert', async () => {
    pro.sim.setLiquid(15);
    const d = await waitFor(() => device(id), (x) => x.liquidLevel?.percent === 15);
    expect(d.liquidLevel.source).toBe('SIMULATED');
    const notes = await waitFor(() => h.http().get(api('/notifications')).set(s.auth()), (r) => r.body.items.some((n: { type: string }) => n.type === 'LOW_LIQUID'));
    expect(notes.body.items.find((n: { type: string }) => n.type === 'LOW_LIQUID').title).toMatch(/simulated/);
  });

  it('raises device error alerts with troubleshooting', async () => {
    pro.sim.raiseError('E02', 'Pump blocked');
    await waitFor(() => device(id), (d) => d.errorCode === 'E02');
    const t = await h.http().get(api(`/devices/${id}/troubleshooting`)).set(s.auth());
    expect(t.body.activeFault).toMatchObject({ code: 'E02', severity: 'CRITICAL' });
    pro.sim.clearError();
    await waitFor(() => device(id), (d) => d.errorCode === null);
  });
});

describe('Hardware limitations (scenarios 23–25)', () => {
  it('never shows a liquid level for a model without a sensor (scenario 23)', async () => {
    const basic = await provisionSimDevice(h, 'SIM-BASIC');
    const id = (await pairDevice(h, s, basic.serialNumber)).id;
    // Even if a (misbehaving) device sends a liquid metric, it is not recorded as a level.
    basic.sim.liquidLevel = 50;
    (basic.sim.capabilities.telemetry as string[]).push('liquidLevelPercent');
    basic.sim.tick();
    await new Promise((r) => setTimeout(r, 500));
    expect((await device(id)).liquidLevel).toBeNull();
    const f = await h.http().get(api(`/devices/${id}/fragrance`)).set(s.auth());
    expect(f.body.liquidSensor.available).toBe(false);
  });

  it('marks gateway children offline and queues their commands while the gateway is offline (scenario 25)', async () => {
    const childSerial = `T-GWC-${Date.now().toString(36).toUpperCase()}`;
    const gw = await provisionSimDevice(h, 'SIM-GATEWAY', { children: [childSerial] });
    const gwId = (await pairDevice(h, s, gw.serialNumber)).id;
    // provision child bound to the gateway
    const { hashSecret } = await import('@scent/database');
    const model = await h.prisma.deviceModel.findFirstOrThrow({ where: { code: 'SIM-MINI' } });
    await h.prisma.provisionedDevice.create({ data: { serialNumber: childSerial, modelId: model.id, claimCodeHash: await hashSecret('ABCD2345'), mqttUsername: `dev-${childSerial.toLowerCase()}`, mqttPasswordHash: await hashSecret('unused-child-pw'), aclSerials: [childSerial], simulated: true } });
    const child = h.fleet.add({ serialNumber: childSerial, modelCode: 'SIM-MINI', mqttUsername: 'n/a', mqttPassword: 'n/a', gatewaySerial: gw.serialNumber });
    await child.connect();
    const childId = (await pairDevice(h, s, childSerial)).id;
    expect((await device(childId)).gateway.id).toBe(gwId);
    expect((await device(childId)).connectionType).toBe('GATEWAY');
    const ok = await send(childId, 'power.set', { on: true });
    await waitStatus(ok.body.id, ['SUCCEEDED']);

    await gw.sim.disconnect(false);
    await waitFor(() => device(childId), (d) => d.connectionState === 'OFFLINE');
    const queued = await send(childId, 'power.set', { on: false });
    expect(queued.body.status).toBe('QUEUED');
    await gw.sim.connect();
    await waitStatus(queued.body.id, ['SUCCEEDED']);
  });

  it('fails commands cleanly when the MQTT broker is unavailable (scenario 24)', async () => {
    const pro = await provisionSimDevice(h, 'SIM-AURA-PRO');
    const id = (await pairDevice(h, s, pro.serialNumber)).id;
    await h.stopBroker();
    await waitFor(() => h.http().get(api('/health')), (r) => r.body.mqttBroker === false);
    const res = await send(id, 'power.set', { on: true });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('FAILED');
    expect(res.body.errorCode).toBe('BROKER_UNAVAILABLE');
    await h.startBroker();
    await waitFor(() => h.http().get(api('/health')), (r) => r.body.mqttBroker === true, 15_000);
  }, 30_000);
});

describe('Device management', () => {
  it('renames, moves, removes and transfers devices with an audit trail', async () => {
    const d = await provisionSimDevice(h, 'SIM-MINI');
    const id = (await pairDevice(h, s, d.serialNumber)).id;
    const loc = await h.http().post(api('/locations')).set(s.auth()).send({ name: 'Room 1', type: 'ROOM' });
    const upd = await h.http().patch(api(`/devices/${id}`)).set(s.auth()).send({ name: 'Renamed', locationId: loc.body.id });
    expect(upd.body).toMatchObject({ name: 'Renamed', location: { id: loc.body.id } });
    const tr = await h.http().post(api(`/devices/${id}/transfer`)).set(s.auth());
    expect(tr.body.transferCode).toMatch(/^[A-Z0-9]{8}$/);
    const other = await register(h, 'new-owner');
    const old = await h.http().post(api('/devices/register')).set(other.auth()).send({ serialNumber: d.serialNumber, claimCode: 'ABCD2345' });
    expect(old.status).toBe(400); // old claim code revoked
    const ok = await h.http().post(api('/devices/register')).set(other.auth()).send({ serialNumber: d.serialNumber, claimCode: tr.body.transferCode });
    expect(ok.status).toBe(201);
    const audit = await h.http().get(api('/audit-logs')).set(s.auth());
    expect(audit.body.items.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(['device.registered', 'device.updated', 'device.transferred']));
  });
});
