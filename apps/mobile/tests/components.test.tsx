import { fireEvent, render, screen } from '@testing-library/react-native';
import { CommandLifecycle, DeviceCard } from '../src/components/domain';
import { Badge, Button, EmptyState, ErrorState, LevelStepper, SimulatedTag } from '../src/components/ui';
import { pairingErrorText } from '../src/features/pairing';
import { ApiError } from '../src/services/api';
import type { Command, DeviceSummary } from '../src/types/api';
import { daysLabel, describeAction, timeAgo } from '../src/utils/format';

const command = (over: Partial<Command>): Command => ({
  id: 'c1', deviceId: 'd1', action: 'intensity.set', params: { level: 7 }, status: 'SENT', source: 'USER',
  errorCode: null, errorMessage: null, attempts: 1, createdAt: new Date().toISOString(), sentAt: new Date().toISOString(),
  acknowledgedAt: null, completedAt: null, ...over,
});

const device = (over: Partial<DeviceSummary> = {}): DeviceSummary => ({
  id: 'd1', name: 'Lobby Diffuser', serialNumber: 'SIM-1', simulated: true,
  manufacturer: { code: 'SCENTOS-SIM', name: 'Sim' }, model: { id: 'm', code: 'SIM-AURA-PRO', name: 'Aura Pro (simulated)', verificationStatus: 'SIMULATOR_TESTED', protocol: 'SPP/1' },
  connectionType: 'SIMULATED', connectionState: 'ONLINE', operatingState: 'ACTIVE', state: { power: true, intensity: 6 }, errorCode: null,
  lastSeenAt: new Date().toISOString(), firmwareVersion: null, location: { id: 'l', name: 'Lobby', type: 'FLOOR' }, groups: [], fragrance: null, gateway: null,
  capabilities: { power: true, intensity: { min: 1, max: 10, step: 1, unit: 'level' } }, controls: ['power', 'intensity'],
  liquidLevel: null, notes: null, purchaseDate: null, warrantyUntil: null, createdAt: new Date().toISOString(), ...over,
});

describe('CommandLifecycle', () => {
  it('does not show success while only SENT', async () => {
    await render(<CommandLifecycle command={command({ status: 'SENT' })} />);
    expect(screen.getByLabelText('Sent done')).toBeTruthy();
    expect(screen.getByLabelText('Executed pending')).toBeTruthy();
    expect(screen.getByText(/waiting for the device/)).toBeTruthy();
  });
  it('marks executed only when SUCCEEDED', async () => {
    await render(<CommandLifecycle command={command({ status: 'SUCCEEDED', acknowledgedAt: new Date().toISOString() })} />);
    expect(screen.getByLabelText('Executed done')).toBeTruthy();
    expect(screen.getByText(/confirmed by the device/)).toBeTruthy();
  });
  it('explains timeouts and lets queued commands be cancelled', async () => {
    const onCancel = jest.fn();
    const { rerender } = await render(<CommandLifecycle command={command({ status: 'TIMED_OUT', errorMessage: 'No acknowledgement from the device after 3 attempt(s)' })} />);
    expect(screen.getByText(/No acknowledgement/)).toBeTruthy();
    await rerender(<CommandLifecycle command={command({ status: 'QUEUED', sentAt: null })} onCancel={onCancel} />);
    await fireEvent.press(screen.getByText('Cancel command'));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe('DeviceCard', () => {
  it('always labels simulated devices', async () => {
    await render(<DeviceCard device={device()} onPress={() => undefined} />);
    expect(screen.getByText('SIMULATED')).toBeTruthy();
    expect(screen.getByText(/Intensity 6\/10/)).toBeTruthy();
  });
  it('shows faults and no simulated tag for real devices', async () => {
    await render(<DeviceCard device={device({ simulated: false, errorCode: 'E02', operatingState: 'ERROR' })} onPress={() => undefined} />);
    expect(screen.queryByText('SIMULATED')).toBeNull();
    expect(screen.getByText('Fault E02')).toBeTruthy();
  });
  it('never invents a liquid level when the device has no sensor', async () => {
    await render(<DeviceCard device={device({ liquidLevel: null })} onPress={() => undefined} />);
    expect(screen.queryByText(/Liquid/)).toBeNull();
  });
});

describe('design system', () => {
  it('buttons fire and respect disabled/loading', async () => {
    const fn = jest.fn();
    const { rerender } = await render(<Button title="Go" onPress={fn} />);
    await fireEvent.press(screen.getByText('Go'));
    expect(fn).toHaveBeenCalledTimes(1);
    await rerender(<Button title="Go" onPress={fn} disabled />);
    await fireEvent.press(screen.getByText('Go'));
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it('stepper clamps to the declared range', async () => {
    const onChange = jest.fn();
    await render(<LevelStepper value={10} min={1} max={10} onChange={onChange} />);
    await fireEvent.press(screen.getByLabelText('Increase'));
    expect(onChange).toHaveBeenLastCalledWith(10);
    await fireEvent.press(screen.getByLabelText('Decrease'));
    expect(onChange).toHaveBeenLastCalledWith(9);
  });
  it('renders empty, error and status states', async () => {
    const retry = jest.fn();
    await render(<><EmptyState title="Nothing" message="here" /><ErrorState error={new Error('boom')} onRetry={retry} /><Badge label="Online" tone="success" /><SimulatedTag /></>);
    expect(screen.getByText('Nothing')).toBeTruthy();
    await fireEvent.press(screen.getByText('Try again'));
    expect(retry).toHaveBeenCalled();
    expect(screen.getByText('SIMULATED')).toBeTruthy();
  });
});

describe('helpers', () => {
  it('maps pairing errors to guidance', async () => {
    expect(pairingErrorText(new ApiError(400, 'PAIRING_FAILED', 'x')).title).toBe('Incorrect pairing information');
    expect(pairingErrorText(new ApiError(409, 'ALREADY_REGISTERED', 'x')).title).toBe('Already registered');
    expect(pairingErrorText(new ApiError(422, 'UNSUPPORTED_MODEL', 'no')).title).toBe('Unsupported manufacturer/model');
  });
  it('formats actions, days and times', async () => {
    expect(describeAction('power.set', { on: true })).toBe('Power on');
    expect(daysLabel([1, 3])).toBe('Mon, Wed');
    expect(daysLabel([])).toBe('Every day');
    expect(timeAgo(null)).toBe('never');
  });
});
