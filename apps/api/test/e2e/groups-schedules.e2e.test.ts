import { commandStatus, configureTestEnv, createHarness, pairDevice, provisionSimDevice, register, waitFor, type Harness, type Session } from './harness';

configureTestEnv();
let h: Harness;
let s: Session;
const api = (p: string) => `/api/v1${p}`;

beforeAll(async () => {
  h = await createHarness();
  s = await register(h, 'groups');
}, 60_000);
afterAll(async () => h?.close());

describe('Groups and bulk control (scenario 18)', () => {
  it('reports per-device outcomes and PARTIAL_FAILURE when some devices fail', async () => {
    const a = await provisionSimDevice(h, 'SIM-AURA-PRO');
    const b = await provisionSimDevice(h, 'SIM-AURA-PRO');
    const c = await provisionSimDevice(h, 'SIM-BASIC');
    const ids = [await pairDevice(h, s, a.serialNumber), await pairDevice(h, s, b.serialNumber), await pairDevice(h, s, c.serialNumber)].map((d) => d.id);
    const g = await h.http().post(api('/device-groups')).set(s.auth()).send({ name: 'Front of house' });
    await h.http().post(api(`/device-groups/${g.body.id}/devices`)).set(s.auth()).send({ deviceIds: ids });

    b.sim.knobs.failNext = 1; // one device will reject
    const res = await h.http().post(api(`/device-groups/${g.body.id}/commands`)).set(s.auth()).send({ action: 'intensity.set', params: { level: 6 } });
    expect(res.status).toBe(201);
    const basic = res.body.results.find((r: { deviceId: string }) => r.deviceId === ids[2]);
    expect(basic.status).toBe('UNSUPPORTED'); // SIM-BASIC has no intensity
    const final = await waitFor(
      () => h.http().get(api(`/device-groups/commands/${res.body.groupCommandId}`)).set(s.auth()),
      (r) => r.body.summary.inProgress === 0,
    );
    expect(final.body.summary).toMatchObject({ total: 2, succeeded: 1, failed: 1, outcome: 'PARTIAL_FAILURE' });
    // the group summary counts only devices that received a command; the bulk response reported the unsupported one
    expect(res.body.summary.total).toBe(3);

    const ok = await h.http().post(api(`/device-groups/${g.body.id}/commands`)).set(s.auth()).send({ action: 'power.set', params: { on: true } });
    const done = await waitFor(() => h.http().get(api(`/device-groups/commands/${ok.body.groupCommandId}`)).set(s.auth()), (r) => r.body.summary.inProgress === 0);
    expect(done.body.summary.outcome).toBe('ALL_SUCCEEDED');
    const list = await h.http().get(api('/device-groups')).set(s.auth());
    expect(list.body[0]).toMatchObject({ deviceCount: 3, online: 3, active: 3 });
  });
});

describe('Schedules (scenarios 19–22)', () => {
  let pro: Awaited<ReturnType<typeof provisionSimDevice>>;
  let proId: string;
  let miniId: string;
  let mini: Awaited<ReturnType<typeof provisionSimDevice>>;
  beforeAll(async () => {
    pro = await provisionSimDevice(h, 'SIM-AURA-PRO');
    proId = (await pairDevice(h, s, pro.serialNumber)).id;
    mini = await provisionSimDevice(h, 'SIM-MINI');
    miniId = (await pairDevice(h, s, mini.serialNumber)).id;
  });

  const schedule = (over: Record<string, unknown>) =>
    h.http().post(api('/schedules')).set(s.auth()).send({
      name: 'Hours', type: 'DAILY', targetType: 'DEVICE', targetId: proId, timezone: 'Asia/Kolkata',
      slots: [{ daysOfWeek: [], start: '09:00', end: '18:00', intensity: 6 }], ...over,
    });

  it('creates a schedule, lists upcoming occurrences, and detects conflicts', async () => {
    const res = await schedule({});
    expect(res.status).toBe(201);
    const upcoming = await h.http().get(api('/schedules/upcoming')).set(s.auth());
    expect(upcoming.body.length).toBeGreaterThan(0);
    const clash = await schedule({ name: 'Evening', slots: [{ daysOfWeek: [], start: '17:00', end: '20:00' }] });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe('SCHEDULE_CONFLICT');
    const forced = await schedule({ name: 'Evening', slots: [{ daysOfWeek: [], start: '17:00', end: '20:00' }], allowConflicts: true, enabled: false });
    expect(forced.status).toBe(201);
    const bad = await schedule({ name: 'Overlap', allowConflicts: true, slots: [{ daysOfWeek: [], start: '09:00', end: '12:00' }, { daysOfWeek: [], start: '11:00', end: '13:00' }] });
    expect(bad.body.code).toBe('SLOTS_OVERLAP');
    const tz = await schedule({ name: 'Bad tz', timezone: 'Mars/Olympus' });
    expect(tz.body.code).toBe('INVALID_TIMEZONE');
  });

  it('accepts overnight schedules and holiday overrides without conflicting', async () => {
    const night = await schedule({ name: 'Night', type: 'WEEKLY', slots: [{ daysOfWeek: [5, 6], start: '22:00', end: '02:00', intensity: 3 }] });
    expect(night.status).toBe(201);
    const holiday = await schedule({ name: 'Closed Diwali', kind: 'HOLIDAY', type: 'ONE_TIME', startDate: '2027-11-08', slots: [] });
    expect(holiday.status).toBe(201);
    const dup = await h.http().post(api(`/schedules/${night.body.id}/duplicate`)).set(s.auth());
    expect(dup.body).toMatchObject({ name: 'Night (copy)', enabled: false });
  });

  it('executes cloud schedules: turns the device on at the right local time and records history', async () => {
    const { SchedulerService } = await import('../../src/schedules/schedules');
    const scheduler = h.app.get(SchedulerService);
    // 05:00Z = 10:30 IST → inside 09:00–18:00
    await scheduler.tick(new Date('2026-06-01T05:00:00Z'));
    await waitFor(async () => pro.sim.state, (st) => st.power === true && st.intensity === 6);
    const sch = (await h.http().get(api('/schedules')).set(s.auth())).body.find((x: { name: string }) => x.name === 'Hours');
    const ex = await waitFor(() => h.http().get(api(`/schedules/${sch.id}/executions`)).set(s.auth()), (r) => r.body.length >= 2 && r.body.every((e: { status: string }) => e.status === 'SUCCEEDED'));
    expect(ex.body.map((e: { detail: string }) => e.detail)).toEqual(expect.arrayContaining(['power.set', 'intensity.set']));
    // 13:00Z = 18:30 IST → outside → off
    await scheduler.tick(new Date('2026-06-01T13:00:00Z'));
    await waitFor(async () => pro.sim.state, (st) => st.power === false);
  });

  it('re-evaluates after a timezone change (scenario 21)', async () => {
    const { SchedulerService } = await import('../../src/schedules/schedules');
    const scheduler = h.app.get(SchedulerService);
    const sch = (await h.http().get(api('/schedules')).set(s.auth())).body.find((x: { name: string }) => x.name === 'Hours');
    // 13:00Z is 18:30 IST (off) but 09:00 in New York (EDT, on)
    const upd = await h.http().patch(api(`/schedules/${sch.id}`)).set(s.auth()).send({ timezone: 'America/New_York', allowConflicts: true }); // NY hours now overlap the IST 'Night' slot — a real conflict
    expect(upd.status).toBe(200);
    await scheduler.tick(new Date('2026-06-01T13:30:00Z'));
    await waitFor(async () => pro.sim.state, (st) => st.power === true);
  });

  it('corrects drift when a device loses its scheduled state (e.g. reboot)', async () => {
    const { SchedulerService } = await import('../../src/schedules/schedules');
    const scheduler = h.app.get(SchedulerService);
    // simulate a reboot: the device comes back powered off while the schedule says "on"
    pro.sim.state.power = false;
    pro.sim.publishState();
    await waitFor(async () => (await h.http().get(api(`/devices/${proId}`)).set(s.auth())).body.state.power, (p) => p === false);
    await scheduler.tick(new Date('2026-06-01T13:40:00Z')); // still inside the NY slot
    await waitFor(async () => pro.sim.state, (st) => st.power === true);
  });

  it('reports schedule failures when the device does not confirm', async () => {
    const { SchedulerService } = await import('../../src/schedules/schedules');
    const scheduler = h.app.get(SchedulerService);
    pro.sim.knobs.dropCommands = true;
    await scheduler.tick(new Date('2026-06-02T03:00:00Z')); // 23:00 NY previous day → off
    const notes = await waitFor(() => h.http().get(api('/notifications')).set(s.auth()), (r) => r.body.items.some((n: { type: string }) => n.type === 'SCHEDULE_FAILURE'), 15_000);
    expect(notes.body.items.find((n: { type: string }) => n.type === 'SCHEDULE_FAILURE').title).toMatch(/could not run/); // 'off' is attributed to whichever normal schedule governs
    pro.sim.knobs.dropCommands = false;
  });

  it('enforces device-side schedule limitations and pushes valid schedules to the device (scenario 22)', async () => {
    const overnight = await schedule({ name: 'Mini night', targetId: miniId, executionMode: 'DEVICE', slots: [{ daysOfWeek: [], start: '22:00', end: '02:00' }] });
    expect(overnight.status).toBe(400);
    expect(overnight.body.code).toBe('DEVICE_SCHEDULE_LIMIT');
    const tooMany = await schedule({ name: 'Mini many', targetId: miniId, executionMode: 'DEVICE', allowConflicts: true, slots: [
      { daysOfWeek: [], start: '06:00', end: '07:00' }, { daysOfWeek: [], start: '08:00', end: '09:00' }, { daysOfWeek: [], start: '10:00', end: '11:00' }] });
    expect(tooMany.body.code).toBe('DEVICE_SCHEDULE_LIMIT');
    const holiday = await schedule({ name: 'Mini holiday', targetId: miniId, executionMode: 'DEVICE', kind: 'HOLIDAY', type: 'ONE_TIME', startDate: '2027-01-01', slots: [] });
    expect(holiday.body.code).toBe('DEVICE_SCHEDULE_UNSUPPORTED');
    const basicTarget = await provisionSimDevice(h, 'SIM-BASIC');
    const basicId = (await pairDevice(h, s, basicTarget.serialNumber)).id;
    const unsupported = await schedule({ name: 'Basic device-side', targetId: basicId, executionMode: 'DEVICE' });
    expect(unsupported.body.code).toBe('UNSUPPORTED_CAPABILITY');

    const ok = await schedule({ name: 'Mini day', targetId: miniId, executionMode: 'DEVICE', allowConflicts: true, slots: [{ daysOfWeek: [], start: '09:00', end: '17:00' }] });
    expect(ok.status).toBe(201);
    expect(ok.body.deviceSync[0].commandId).toBeTruthy();
    expect((await waitFor(() => commandStatus(h, s, ok.body.deviceSync[0].commandId), (c) => c.status === 'SUCCEEDED')).status).toBe('SUCCEEDED');
    expect(mini.sim.deviceSchedule?.slots).toEqual([{ daysOfWeek: [1, 2, 3, 4, 5, 6, 7], start: '09:00', end: '17:00' }]);
    // firmware executes it
    mini.sim.runDeviceSchedule(new Date('2026-06-01T10:00:00Z'));
    expect(mini.sim.state.power).toBe(true);
    // deleting clears it from the device
    await h.http().delete(api(`/schedules/${ok.body.id}`)).set(s.auth());
    await waitFor(async () => mini.sim.deviceSchedule, (v) => v === null);
  });
});

describe('Locations', () => {
  it('builds a hierarchy and summarizes devices per location', async () => {
    const branch = await h.http().post(api('/locations')).set(s.auth()).send({ name: 'Mumbai', type: 'BRANCH', timezone: 'Asia/Kolkata' });
    const floor = await h.http().post(api('/locations')).set(s.auth()).send({ name: 'Floor 1', type: 'FLOOR', parentId: branch.body.id });
    const d = await provisionSimDevice(h, 'SIM-AURA-PRO');
    await pairDevice(h, s, d.serialNumber, { locationId: floor.body.id });
    const dash = await h.http().get(api(`/locations/${branch.body.id}`)).set(s.auth());
    expect(dash.body.summary).toMatchObject({ total: 1, online: 1 });
    const del = await h.http().delete(api(`/locations/${branch.body.id}`)).set(s.auth());
    expect(del.body.code).toBe('LOCATION_IN_USE');
    const cyc = await h.http().patch(api(`/locations/${branch.body.id}`)).set(s.auth()).send({ parentId: floor.body.id });
    expect(cyc.body.code).toBe('INVALID_PARENT');
  });
});
