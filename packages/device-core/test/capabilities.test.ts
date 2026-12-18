import { BUILTIN_PROFILES, controlsFor, findProfile, validateCommand, validateDeviceScheduleSlots, supportedActions } from '../src';

const pro = findProfile('SCENTOS-SIM', 'SIM-AURA-PRO')!.capabilities;
const basic = findProfile('SCENTOS-SIM', 'SIM-BASIC')!.capabilities;
const mini = findProfile('SCENTOS-SIM', 'SIM-MINI')!.capabilities;

describe('capability model', () => {
  it('renders only the controls a device declares', () => {
    expect(controlsFor(basic)).toEqual(['power', 'diagnostics']);
    expect(controlsFor(pro)).toEqual(expect.arrayContaining(['power', 'intensity', 'mode', 'pauseResume', 'fan']));
    expect(controlsFor(mini)).toEqual(['power', 'intensity', 'diagnostics']);
  });

  it('rejects unsupported actions', () => {
    expect(validateCommand(basic, 'intensity.set', { level: 3 })).toMatchObject({ ok: false, code: 'UNSUPPORTED_CAPABILITY' });
    expect(validateCommand(basic, 'power.set', { on: true })).toEqual({ ok: true });
    expect(validateCommand(basic, 'self.destruct', {})).toMatchObject({ ok: false, code: 'UNKNOWN_ACTION' });
  });

  it('validates parameter ranges', () => {
    expect(validateCommand(pro, 'intensity.set', { level: 11 })).toMatchObject({ code: 'OUT_OF_RANGE' });
    expect(validateCommand(pro, 'intensity.set', { level: 2.5 })).toMatchObject({ code: 'OUT_OF_RANGE' });
    expect(validateCommand(pro, 'intensity.set', { level: 7 })).toEqual({ ok: true });
    expect(validateCommand(pro, 'mode.set', { mode: 'TURBO' })).toMatchObject({ code: 'INVALID_PARAMS' });
    expect(validateCommand(pro, 'power.set', { on: 'yes' })).toMatchObject({ code: 'INVALID_PARAMS' });
    expect(validateCommand(pro, 'interval.set', { seconds: 5 })).toMatchObject({ code: 'OUT_OF_RANGE' });
  });

  it('enforces device-side schedule limitations', () => {
    const slot = { daysOfWeek: [1, 2, 3, 4, 5, 6, 7], start: '09:00', end: '17:00' };
    expect(validateDeviceScheduleSlots(basic, [slot])).toMatchObject({ code: 'UNSUPPORTED_CAPABILITY' });
    expect(validateDeviceScheduleSlots(mini, [slot, slot, slot])).toMatchObject({ code: 'DEVICE_SCHEDULE_LIMIT' });
    expect(validateDeviceScheduleSlots(mini, [{ ...slot, start: '22:00', end: '02:00' }])).toMatchObject({ code: 'DEVICE_SCHEDULE_LIMIT' });
    expect(validateDeviceScheduleSlots(mini, [{ ...slot, daysOfWeek: [1, 2] }])).toMatchObject({ code: 'DEVICE_SCHEDULE_LIMIT' });
    expect(validateDeviceScheduleSlots(mini, [{ ...slot, intensity: 2 }])).toMatchObject({ code: 'DEVICE_SCHEDULE_LIMIT' });
    expect(validateDeviceScheduleSlots(mini, [slot])).toEqual({ ok: true });
    expect(validateDeviceScheduleSlots(pro, [{ ...slot, start: '22:00', end: '02:00', intensity: 5 }])).toEqual({ ok: true });
  });

  it('declares no liquid sensor where the hardware has none', () => {
    expect(basic.liquidLevel).toBeUndefined();
    expect(pro.liquidLevel?.source).toBe('SIMULATED');
  });

  it('marks every built-in profile as simulated and never as hardware verified', () => {
    for (const p of BUILTIN_PROFILES) {
      expect(p.simulated).toBe(true);
      expect(['HARDWARE_TESTED', 'VERIFIED']).not.toContain(p.verificationStatus);
    }
  });

  it('lists supported actions', () => {
    expect(supportedActions(basic)).toEqual(['power.set', 'diagnostics.run']);
  });
});
