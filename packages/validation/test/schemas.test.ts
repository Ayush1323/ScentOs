import { parsePairingQr, registerSchema, scheduleSchema, registerDeviceSchema } from '../src';

describe('validation schemas', () => {
  it('requires strong passwords', () => {
    expect(registerSchema.safeParse({ email: 'a@b.co', password: 'short', fullName: 'Al' }).success).toBe(false);
    expect(registerSchema.safeParse({ email: 'A@B.co', password: 'longenough1', fullName: 'Al' }).data?.email).toBe('a@b.co');
  });
  it('validates claim codes and serials', () => {
    expect(registerDeviceSchema.safeParse({ serialNumber: 'SIM-1', claimCode: 'abcd1234' }).data?.claimCode).toBe('ABCD1234');
    expect(registerDeviceSchema.safeParse({ serialNumber: 'bad serial', claimCode: 'ABCD1234' }).success).toBe(false);
  });
  it('parses pairing QR codes', () => {
    expect(parsePairingQr('scentos://pair?serial=SIM-AP-0001&code=ABCD1234')).toEqual({ serialNumber: 'SIM-AP-0001', claimCode: 'ABCD1234' });
    expect(parsePairingQr('https://evil.example')).toBeNull();
  });
  it('validates schedules', () => {
    const base = { name: 'x', type: 'WEEKLY', targetType: 'DEVICE', targetId: '7b1d7c8e-6b8a-4d0b-9a3c-1b2c3d4e5f60', timezone: 'UTC' };
    expect(scheduleSchema.safeParse({ ...base, slots: [] }).success).toBe(false);
    expect(scheduleSchema.safeParse({ ...base, slots: [{ daysOfWeek: [], start: '09:00', end: '10:00' }] }).success).toBe(false);
    expect(scheduleSchema.safeParse({ ...base, slots: [{ daysOfWeek: [1], start: '22:00', end: '02:00' }] }).success).toBe(true);
    expect(scheduleSchema.safeParse({ ...base, type: 'ONE_TIME', slots: [{ start: '09:00', end: '10:00' }] }).success).toBe(false);
    expect(scheduleSchema.safeParse({ ...base, kind: 'HOLIDAY', type: 'ONE_TIME', startDate: '2026-12-25', slots: [] }).success).toBe(true);
  });
});
