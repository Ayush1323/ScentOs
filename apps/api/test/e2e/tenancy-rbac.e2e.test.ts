import { configureTestEnv, createHarness, login, pairDevice, provisionSimDevice, register, type Harness, type Session } from './harness';

configureTestEnv();
let h: Harness;
let owner: Session;
let other: Session;
let manager: Session;
let staff: Session;
let lobbyId: string;
let spaId: string;
let lobbyDevice: string;
let spaDevice: string;

async function invite(by: Session, email: string, role: 'MANAGER' | 'STAFF', locationIds: string[]) {
  return h.http().post('/api/v1/organizations/members/invite').set(by.auth()).send({ email, role, locationIds });
}

async function join(email: string, orgId: string, tag: string): Promise<Session> {
  const reg = await h.http().post('/api/v1/auth/register').send({ email, password: 'TestPass1234', fullName: `Test ${tag}` });
  expect(reg.status).toBe(201);
  const pending = await h.http().get('/api/v1/invitations/mine').set({ authorization: `Bearer ${reg.body.accessToken}` });
  expect(pending.body).toHaveLength(1);
  const acc = await h.http().post(`/api/v1/invitations/${pending.body[0].id}/accept`).set({ authorization: `Bearer ${reg.body.accessToken}` });
  expect(acc.status).toBe(200);
  return login(h, email, orgId);
}

beforeAll(async () => {
  h = await createHarness();
  owner = await register(h, 'owner');
  other = await register(h, 'other-tenant');
  const branch = await h.http().post('/api/v1/locations').set(owner.auth()).send({ name: 'Branch', type: 'BRANCH' });
  lobbyId = (await h.http().post('/api/v1/locations').set(owner.auth()).send({ name: 'Lobby', type: 'FLOOR', parentId: branch.body.id })).body.id;
  spaId = (await h.http().post('/api/v1/locations').set(owner.auth()).send({ name: 'Spa', type: 'FLOOR' })).body.id;
  const d1 = await provisionSimDevice(h, 'SIM-AURA-PRO');
  const d2 = await provisionSimDevice(h, 'SIM-AURA-PRO');
  lobbyDevice = (await pairDevice(h, owner, d1.serialNumber, { locationId: lobbyId })).id;
  spaDevice = (await pairDevice(h, owner, d2.serialNumber, { locationId: spaId })).id;

  const mEmail = `mgr-${Date.now()}@test.local`;
  expect((await invite(owner, mEmail, 'MANAGER', [branch.body.id])).status).toBe(201);
  manager = await join(mEmail, owner.orgId, 'manager');
  const sEmail = `staff-${Date.now()}@test.local`;
  expect((await invite(manager, sEmail, 'STAFF', [lobbyId])).status).toBe(201);
  staff = await join(sEmail, owner.orgId, 'staff');
}, 90_000);
afterAll(async () => h?.close());

describe('Cross-tenant isolation (scenario 5)', () => {
  it('hides other organizations’ devices and records', async () => {
    const list = await h.http().get('/api/v1/devices').set(other.auth());
    expect(list.body.total).toBe(0);
    for (const path of [`/api/v1/devices/${lobbyDevice}`, `/api/v1/devices/${lobbyDevice}/status`, `/api/v1/devices/${lobbyDevice}/diagnostics`, `/api/v1/devices/${lobbyDevice}/fragrance`, `/api/v1/locations/${lobbyId}`]) {
      const res = await h.http().get(path).set(other.auth());
      expect(res.status).toBe(404); // indistinguishable from "does not exist"
    }
    const cmd = await h.http().post(`/api/v1/devices/${lobbyDevice}/commands`).set(other.auth()).send({ action: 'power.set', params: { on: true } });
    expect(cmd.status).toBe(404);
    const patch = await h.http().patch(`/api/v1/devices/${lobbyDevice}`).set(other.auth()).send({ name: 'pwned' });
    expect(patch.status).toBe(404);
    const refill = await h.http().post('/api/v1/refill-records').set(other.auth()).send({ deviceId: lobbyDevice, volumeMl: 100 });
    expect(refill.status).toBe(404);
  });

  it('rejects using another organization’s id in the header', async () => {
    const res = await h.http().get('/api/v1/devices').set({ authorization: `Bearer ${other.token}`, 'x-organization-id': owner.orgId });
    expect(res.status).toBe(403);
    const noHeader = await h.http().get('/api/v1/devices').set({ authorization: `Bearer ${other.token}` });
    expect(noHeader.status).toBe(400);
    expect(noHeader.body.code).toBe('ORGANIZATION_REQUIRED');
  });

  it('cannot pair a device already owned by another organization', async () => {
    const d = await h.prisma.device.findUniqueOrThrow({ where: { id: lobbyDevice } });
    const res = await h.http().post('/api/v1/devices/register').set(other.auth()).send({ serialNumber: d.serialNumber, claimCode: 'ABCD2345' });
    expect(res.status).toBe(409);
  });

  it('does not deliver realtime-room or notification data across tenants', async () => {
    const n = await h.http().get('/api/v1/notifications').set(other.auth());
    expect(n.body.items.every((x: { organizationId: string }) => x.organizationId === other.orgId)).toBe(true);
  });
});

describe('Role permission restrictions (scenario 4)', () => {
  it('scopes staff to their assigned locations', async () => {
    const list = await h.http().get('/api/v1/devices').set(staff.auth());
    expect(list.body.items.map((d: { id: string }) => d.id)).toEqual([lobbyDevice]);
    expect((await h.http().get(`/api/v1/devices/${spaDevice}`).set(staff.auth())).status).toBe(404);
  });

  it('lets staff operate but not configure or manage devices', async () => {
    const on = await h.http().post(`/api/v1/devices/${lobbyDevice}/commands`).set(staff.auth()).send({ action: 'power.set', params: { on: true } });
    expect(on.status).toBe(201);
    const cfg = await h.http().post(`/api/v1/devices/${lobbyDevice}/commands`).set(staff.auth()).send({ action: 'interval.set', params: { seconds: 60 } });
    expect(cfg.status).toBe(403);
    expect((await h.http().patch(`/api/v1/devices/${lobbyDevice}`).set(staff.auth()).send({ name: 'x' })).status).toBe(403);
    expect((await h.http().delete(`/api/v1/devices/${lobbyDevice}`).set(staff.auth())).status).toBe(403);
    expect((await h.http().post('/api/v1/schedules').set(staff.auth()).send({})).status).toBe(403);
    expect((await h.http().get('/api/v1/analytics/devices').set(staff.auth())).status).toBe(403);
    expect((await h.http().get('/api/v1/audit-logs').set(staff.auth())).status).toBe(403);
  });

  it('lets staff record refills/maintenance and report problems', async () => {
    expect((await h.http().post('/api/v1/refill-records').set(staff.auth()).send({ deviceId: lobbyDevice, volumeMl: 250 })).status).toBe(201);
    expect((await h.http().post('/api/v1/maintenance-records').set(staff.auth()).send({ deviceId: lobbyDevice, type: 'CLEANING' })).status).toBe(201);
    expect((await h.http().post('/api/v1/support-requests').set(staff.auth()).send({ deviceId: lobbyDevice, subject: 'Weak scent', description: 'Barely noticeable' })).status).toBe(201);
  });

  it('limits managers to their branch and to inviting staff only', async () => {
    const list = await h.http().get('/api/v1/devices').set(manager.auth());
    expect(list.body.items.map((d: { id: string }) => d.id)).toEqual([lobbyDevice]);
    expect((await invite(manager, `x-${Date.now()}@test.local`, 'MANAGER', [lobbyId])).status).toBe(403);
    expect((await invite(manager, `y-${Date.now()}@test.local`, 'STAFF', [spaId])).status).toBe(403); // outside scope
    expect((await h.http().post('/api/v1/locations').set(manager.auth()).send({ name: 'Top', type: 'BRANCH' })).status).toBe(403);
    const reg = await h.http().post('/api/v1/devices/register').set(manager.auth()).send({ serialNumber: 'NOPE-123', claimCode: 'ABCD2345', locationId: spaId });
    expect(reg.status).toBe(403);
  });

  it('allows granting extra permissions to staff within limits', async () => {
    const members = await h.http().get('/api/v1/organizations/members').set(owner.auth());
    const staffMember = members.body.find((x: { user: { email: string } }) => x.user.email === staff.email);
    const bad = await h.http().patch(`/api/v1/organizations/members/${staffMember.id}`).set(owner.auth()).send({ grantedPermissions: ['org.transfer'] });
    expect(bad.status).toBe(400);
    const ok = await h.http().patch(`/api/v1/organizations/members/${staffMember.id}`).set(owner.auth()).send({ grantedPermissions: ['devices.configure'] });
    expect(ok.status).toBe(200);
    const cfg = await h.http().post(`/api/v1/devices/${lobbyDevice}/commands`).set(staff.auth()).send({ action: 'interval.set', params: { seconds: 60 } });
    expect(cfg.status).toBe(201);
  });

  it('revoking access takes effect immediately', async () => {
    const members = await h.http().get('/api/v1/organizations/members').set(owner.auth());
    const staffMember = members.body.find((x: { user: { email: string } }) => x.user.email === staff.email);
    expect((await h.http().delete(`/api/v1/organizations/members/${staffMember.id}`).set(owner.auth())).status).toBe(200);
    expect((await h.http().get('/api/v1/devices').set(staff.auth())).status).toBe(403);
  });

  it('transfers ownership only via the two-step flow', async () => {
    const members = await h.http().get('/api/v1/organizations/members').set(owner.auth());
    const mgr = members.body.find((x: { user: { email: string } }) => x.user.email === manager.email);
    expect((await h.http().post('/api/v1/organizations/ownership-transfer').set(manager.auth()).send({ memberId: mgr.id, password: 'TestPass1234' })).status).toBe(403);
    expect((await h.http().post('/api/v1/organizations/ownership-transfer').set(owner.auth()).send({ memberId: mgr.id, password: 'wrong' })).status).toBe(400);
    const t = await h.http().post('/api/v1/organizations/ownership-transfer').set(owner.auth()).send({ memberId: mgr.id, password: 'TestPass1234' });
    expect(t.status).toBe(201);
    expect((await h.http().post(`/api/v1/organizations/ownership-transfer/${t.body.id}/accept`).set(owner.auth())).status).toBe(403);
    expect((await h.http().post(`/api/v1/organizations/ownership-transfer/${t.body.id}/accept`).set(manager.auth())).status).toBe(200);
    const me = await h.http().get('/api/v1/organizations/current').set(manager.auth());
    expect(me.body.role).toBe('OWNER');
    const prev = await h.http().get('/api/v1/organizations/current').set(owner.auth());
    expect(prev.body.role).toBe('MANAGER');
  });
});
