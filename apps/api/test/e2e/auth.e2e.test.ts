import jwt from 'jsonwebtoken';
import { configureTestEnv, createHarness, login, register, uniqueEmail, PASSWORD, type Harness } from './harness';

configureTestEnv();
let h: Harness;
beforeAll(async () => {
  h = await createHarness();
}, 60_000);
afterAll(async () => h?.close());

const mailboxCode = async (email: string, subject: RegExp) => {
  const res = await h.http().get(`/api/v1/dev/mailbox?email=${encodeURIComponent(email)}`);
  const msg = res.body.messages.find((m: { subject: string }) => subject.test(m.subject));
  return /(\d{6})/.exec(msg.body)![1];
};

describe('Authentication (scenarios 1–3)', () => {
  it('registers, verifies email through the dev mailbox, and logs in', async () => {
    const s = await register(h, 'auth');
    const me = await h.http().get('/api/v1/users/me').set({ authorization: `Bearer ${s.token}` });
    expect(me.status).toBe(200);
    expect(me.body.emailVerified).toBe(false);
    expect(me.body.organizations[0]).toMatchObject({ role: 'OWNER', type: 'BUSINESS' });

    const code = await mailboxCode(s.email, /Verify/);
    expect((await h.http().post('/api/v1/auth/verify-email').send({ email: s.email, code: '000000' })).body.code).toBe('CODE_INVALID');
    expect((await h.http().post('/api/v1/auth/verify-email').send({ email: s.email, code })).body).toEqual({ verified: true });
    const again = await login(h, s.email);
    const me2 = await h.http().get('/api/v1/users/me').set({ authorization: `Bearer ${again.token}` });
    expect(me2.body.emailVerified).toBe(true);
  });

  it('creates a personal workspace for individual users', async () => {
    const s = await register(h, 'indiv', false);
    const me = await h.http().get('/api/v1/users/me').set({ authorization: `Bearer ${s.token}` });
    expect(me.body.organizations[0]).toMatchObject({ type: 'PERSONAL', role: 'OWNER' });
  });

  it('rejects duplicate email and weak passwords', async () => {
    const s = await register(h, 'dup');
    const dup = await h.http().post('/api/v1/auth/register').send({ email: s.email, password: PASSWORD, fullName: 'X Y' });
    expect(dup.status).toBe(409);
    const weak = await h.http().post('/api/v1/auth/register').send({ email: uniqueEmail('weak'), password: 'short', fullName: 'X Y' });
    expect(weak.status).toBe(400);
    expect(weak.body.code).toBe('VALIDATION_FAILED');
  });

  it('rejects invalid credentials with a generic message and locks after repeated failures', async () => {
    const s = await register(h, 'lock');
    const unknown = await h.http().post('/api/v1/auth/login').send({ email: uniqueEmail('nobody'), password: 'whatever123' });
    const wrong = await h.http().post('/api/v1/auth/login').send({ email: s.email, password: 'wrongpass123' });
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body.message).toBe(wrong.body.message); // no account enumeration
    for (let i = 0; i < 4; i++) await h.http().post('/api/v1/auth/login').send({ email: s.email, password: 'wrongpass123' });
    const locked = await h.http().post('/api/v1/auth/login').send({ email: s.email, password: PASSWORD });
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe('ACCOUNT_LOCKED');
  });

  it('rejects expired, forged and missing access tokens', async () => {
    const s = await register(h, 'expired');
    const expired = jwt.sign({ sub: s.userId, email: s.email, typ: 'access', exp: Math.floor(Date.now() / 1000) - 10 }, process.env.JWT_ACCESS_SECRET!);
    const forged = jwt.sign({ sub: s.userId, email: s.email, typ: 'access' }, 'not-the-secret-not-the-secret-123');
    for (const token of [expired, forged]) {
      const res = await h.http().get('/api/v1/users/me').set({ authorization: `Bearer ${token}` });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('TOKEN_INVALID');
    }
    expect((await h.http().get('/api/v1/users/me')).status).toBe(401);
  });

  it('rotates refresh tokens and revokes the family when a rotated token is replayed', async () => {
    const s = await register(h, 'refresh');
    const r1 = await h.http().post('/api/v1/auth/refresh').send({ refreshToken: s.refreshToken });
    expect(r1.status).toBe(200);
    expect(r1.body.refreshToken).not.toBe(s.refreshToken);
    const replay = await h.http().post('/api/v1/auth/refresh').send({ refreshToken: s.refreshToken });
    expect(replay.status).toBe(401);
    // the whole family is now revoked, including the newest token
    const after = await h.http().post('/api/v1/auth/refresh').send({ refreshToken: r1.body.refreshToken });
    expect(after.status).toBe(401);
  });

  it('logs out by revoking the refresh token', async () => {
    const s = await register(h, 'logout');
    expect((await h.http().post('/api/v1/auth/logout').send({ refreshToken: s.refreshToken })).status).toBe(200);
    expect((await h.http().post('/api/v1/auth/refresh').send({ refreshToken: s.refreshToken })).status).toBe(401);
  });

  it('resets a forgotten password and revokes existing sessions', async () => {
    const s = await register(h, 'forgot');
    const unknown = await h.http().post('/api/v1/auth/forgot-password').send({ email: uniqueEmail('ghost') });
    expect(unknown.status).toBe(200); // same response for unknown accounts
    await h.http().post('/api/v1/auth/forgot-password').send({ email: s.email });
    const code = await mailboxCode(s.email, /Reset/);
    const reset = await h.http().post('/api/v1/auth/reset-password').send({ email: s.email, code, newPassword: 'BrandNewPass99' });
    expect(reset.status).toBe(200);
    expect((await h.http().post('/api/v1/auth/refresh').send({ refreshToken: s.refreshToken })).status).toBe(401);
    expect((await h.http().post('/api/v1/auth/login').send({ email: s.email, password: 'BrandNewPass99' })).status).toBe(200);
    // code is single use
    expect((await h.http().post('/api/v1/auth/reset-password').send({ email: s.email, code, newPassword: 'AnotherPass99' })).status).toBe(400);
  });

  it('changes password only with the current password', async () => {
    const s = await register(h, 'change');
    const auth = { authorization: `Bearer ${s.token}` };
    expect((await h.http().post('/api/v1/users/me/change-password').set(auth).send({ currentPassword: 'nope', newPassword: 'Another1234x' })).status).toBe(400);
    expect((await h.http().post('/api/v1/users/me/change-password').set(auth).send({ currentPassword: PASSWORD, newPassword: 'Another1234x' })).status).toBe(200);
  });

  it('rate-limits login attempts (429)', async () => {
    process.env.THROTTLE_DISABLED = 'false';
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) statuses.push((await h.http().post('/api/v1/auth/login').send({ email: uniqueEmail('rl'), password: 'x1234567890' })).status);
      expect(statuses).toContain(429);
    } finally {
      process.env.THROTTLE_DISABLED = 'true';
    }
  });

  it('never leaks secrets in audit logs', async () => {
    const rows = await h.prisma.auditLog.findMany();
    expect(JSON.stringify(rows.map((r) => r.metadata))).not.toMatch(new RegExp(PASSWORD));
  });
});
