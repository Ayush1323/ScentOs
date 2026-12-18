import { aclAllows, canTransition, decodeCommand, decodeUplink, describeStatus, isTerminal, parseTopic, topics } from '../src';

describe('command lifecycle', () => {
  it('allows the documented transitions only', () => {
    expect(canTransition('PENDING', 'SENT')).toBe(true);
    expect(canTransition('SENT', 'ACKNOWLEDGED')).toBe(true);
    expect(canTransition('ACKNOWLEDGED', 'SUCCEEDED')).toBe(true);
    expect(canTransition('PENDING', 'SUCCEEDED')).toBe(false);
    expect(canTransition('SUCCEEDED', 'FAILED')).toBe(false);
    expect(canTransition('TIMED_OUT', 'SUCCEEDED')).toBe(false);
    expect(isTerminal('CANCELLED')).toBe(true);
    expect(describeStatus('SENT')).toMatch(/waiting/);
  });
});

describe('SPP/1 protocol', () => {
  it('parses topics', () => {
    expect(parseTopic('scent/v1/ABC-123/ack')).toEqual({ serial: 'ABC-123', channel: 'ack' });
    expect(parseTopic('scent/v1/../ack')).toBeNull();
    expect(parseTopic('other/v1/ABC/ack')).toBeNull();
  });

  it('enforces the MQTT ACL', () => {
    expect(aclAllows(['DEV1'], topics.telemetry('DEV1'), 'publish')).toBe(true);
    expect(aclAllows(['DEV1'], topics.cmd('DEV1'), 'publish')).toBe(false); // devices cannot forge commands
    expect(aclAllows(['DEV1'], topics.cmd('DEV1'), 'subscribe')).toBe(true);
    expect(aclAllows(['DEV1'], topics.cmd('DEV2'), 'subscribe')).toBe(false); // no cross-device access
    expect(aclAllows(['DEV1'], 'scent/v1/+/cmd', 'subscribe')).toBe(false); // no wildcards
  });

  it('decodes valid uplinks', () => {
    expect(decodeUplink(topics.ack('DEV1'), JSON.stringify({ id: 'c1' }), true)).toMatchObject({ type: 'ack', commandId: 'c1' });
    expect(decodeUplink(topics.result('DEV1'), JSON.stringify({ id: 'c1', success: false, error: { code: 'E', message: 'm' } }), true))
      .toMatchObject({ type: 'result', result: { status: 'FAILED', error: { code: 'E' } } });
    expect(decodeUplink(topics.availability('DEV1'), 'offline', true)).toMatchObject({ type: 'availability', online: false });
  });

  it('rejects invalid telemetry', () => {
    expect(decodeUplink(topics.telemetry('DEV1'), '{not json', true)).toMatchObject({ type: 'invalid', reason: 'Malformed JSON' });
    expect(decodeUplink(topics.telemetry('DEV1'), JSON.stringify({ metrics: { liquidLevelPercent: 140 } }), true)).toMatchObject({ type: 'invalid' });
    expect(decodeUplink(topics.telemetry('DEV1'), JSON.stringify({ metrics: { 'bad key': 1 } }), true)).toMatchObject({ type: 'invalid' });
    expect(decodeUplink(topics.telemetry('DEV1'), JSON.stringify({ metrics: { a: { nested: 1 } } }), true)).toMatchObject({ type: 'invalid' });
    expect(decodeUplink(topics.telemetry('DEV1'), JSON.stringify([1, 2]), true)).toMatchObject({ type: 'invalid' });
    expect(decodeUplink(topics.availability('DEV1'), 'maybe', true)).toMatchObject({ type: 'invalid' });
    expect(decodeUplink(topics.cmd('DEV1'), '{}', true)).toMatchObject({ type: 'invalid' });
  });

  it('never lets a simulated device claim measured data', () => {
    const ev = decodeUplink(topics.telemetry('DEV1'), JSON.stringify({ source: 'MEASURED', metrics: { liquidLevelPercent: 50 } }), true);
    expect(ev).toMatchObject({ type: 'telemetry', telemetry: { source: 'SIMULATED' } });
  });

  it('round-trips commands', () => {
    expect(decodeCommand(JSON.stringify({ id: 'x', action: 'power.set', params: { on: true } }))).toMatchObject({ id: 'x', params: { on: true } });
    expect(decodeCommand('nope')).toBeNull();
  });
});
