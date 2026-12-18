import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Permission } from '@scent/shared-types';
import { CommandLifecycle, ConnectionBadge, OperatingBadge, SimulatorNotice, useIsOnline } from '../../../../src/components/domain';
import {
  Badge,
  Banner,
  BottomSheet,
  Button,
  Card,
  Chip,
  ConfirmDialog,
  Divider,
  Header,
  KeyValue,
  LevelStepper,
  ListItem,
  QueryView,
  Row,
  Screen,
  SegmentedControl,
  SimulatedTag,
  SwitchRow,
  Text,
} from '../../../../src/components/ui';
import { del, errorMessage, post } from '../../../../src/services/api';
import { useDevice, useDeviceCommand, useDeviceHistory, useGroups, useInvalidate } from '../../../../src/features/queries';
import { useCan } from '../../../../src/stores/session';
import { useTheme } from '../../../../src/theme';
import type { DeviceDetail } from '../../../../src/types/api';
import { describeAction, formatDate, formatDateTime, timeAgo, titleCase } from '../../../../src/utils/format';

type Tab = 'control' | 'details' | 'activity';

export default function DeviceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const device = useDevice(id);
  const [tab, setTab] = useState<Tab>('control');
  return (
    <Screen refreshing={device.isRefetching} onRefresh={() => device.refetch()}>
      <QueryView query={device} loadingLabel="Loading device…">
        {(d) => (
          <>
            <Header title={d.name} subtitle={`${d.model.name.split(' (')[0]} · ${d.serialNumber}`} back={() => router.back()} />
            <Row gap={6} style={{ flexWrap: 'wrap' }}>
              <ConnectionBadge state={d.connectionState} />
              <OperatingBadge state={d.operatingState} />
              {d.simulated ? <SimulatedTag /> : null}
              <Badge label={titleCase(d.model.verificationStatus)} tone={d.model.verificationStatus === 'VERIFIED' ? 'success' : 'neutral'} icon="shield-checkmark-outline" />
            </Row>
            {d.simulated ? <SimulatorNotice /> : null}
            {d.activeFault ? (
              <Banner tone="danger" title={`Fault ${d.activeFault.code}: ${d.activeFault.title}`} message={d.activeFault.troubleshooting.join(' ')} action={<Button title="Troubleshoot" compact kind="secondary" onPress={() => router.push(`/(app)/device/${d.id}/diagnostics`)} />} />
            ) : null}
            <SegmentedControl<Tab> options={[{ value: 'control', label: 'Control' }, { value: 'details', label: 'Details' }, { value: 'activity', label: 'Activity' }]} value={tab} onChange={setTab} />
            {tab === 'control' ? <ControlPanel d={d} /> : tab === 'details' ? <Details d={d} /> : <Activity id={d.id} />}
          </>
        )}
      </QueryView>
    </Screen>
  );
}

/** Renders ONLY the controls this device declares in its capabilities. */
function ControlPanel({ d }: { d: DeviceDetail }) {
  const t = useTheme();
  const online = useIsOnline();
  const canControl = useCan(Permission.DEVICES_CONTROL);
  const canConfigure = useCan(Permission.DEVICES_CONFIGURE);
  const { command, error, send, cancel, busy } = useDeviceCommand(d.id);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const caps = d.capabilities;
  const [intensity, setIntensity] = useState<number>(d.state.intensity ?? caps.intensity?.min ?? 1);
  const [workDuration, setWorkDuration] = useState<number>(d.state.workDurationSeconds ?? caps.workDuration?.minSeconds ?? 0);
  const [interval, setIntervalSec] = useState<number>(d.state.intervalSeconds ?? caps.interval?.minSeconds ?? 0);
  const [confirm, setConfirm] = useState<null | { action: string; title: string; message: string }>(null);
  useEffect(() => {
    if (d.state.intensity !== undefined) setIntensity(d.state.intensity);
  }, [d.state.intensity]);

  const disabled = !online || !canControl || busy;
  const deviceOffline = d.connectionState !== 'ONLINE';
  if (!d.controls.length) {
    return <Banner tone="info" title="No remote controls" message="This model does not declare any remotely controllable features." />;
  }
  return (
    <View style={{ gap: t.spacing.lg }}>
      {!online ? <Banner tone="warning" title="You’re offline" message="Controls are disabled until you reconnect." /> : null}
      {online && deviceOffline ? <Banner tone="warning" title="Device is offline" message="Commands will be queued and sent when it reconnects (they expire after a few minutes)." /> : null}
      {!canControl ? <Banner tone="info" title="View only" message="Your role can’t operate this device." /> : null}
      {error ? <Banner tone="danger" title="Command rejected" message={errorMessage(error)} /> : null}
      {command && dismissed !== command.id ? <CommandLifecycle command={command} onCancel={cancel} onDismiss={() => setDismissed(command.id)} /> : null}

      {caps.power ? (
        <Card>
          <Row justify="space-between">
            <View>
              <Text variant="label" muted>Power</Text>
              <Text variant="title">{d.state.power === undefined ? 'Unknown' : d.state.power ? 'On' : 'Off'}</Text>
              <Text variant="caption" muted>Last confirmed state from the device</Text>
            </View>
            <Button title={d.state.power ? 'Turn off' : 'Turn on'} icon="power" kind={d.state.power ? 'secondary' : 'primary'} disabled={disabled} onPress={() => send('power.set', { on: !d.state.power })} testID="power-toggle" />
          </Row>
        </Card>
      ) : null}

      {caps.intensity ? (
        <Card>
          <Text variant="label" muted>Intensity</Text>
          <LevelStepper value={intensity} min={caps.intensity.min} max={caps.intensity.max} step={caps.intensity.step} onChange={setIntensity} disabled={disabled} unit={caps.intensity.unit === 'percent' ? '%' : undefined} />
          <Button title={intensity === d.state.intensity ? `Current level ${intensity}` : `Apply level ${intensity}`} disabled={disabled || intensity === d.state.intensity} onPress={() => send('intensity.set', { level: intensity })} />
        </Card>
      ) : null}

      {caps.modes?.length || caps.pauseResume || caps.fan ? (
        <Card>
          {caps.modes?.length ? (
            <>
              <Text variant="label" muted>Operating mode</Text>
              <Row gap={8} style={{ flexWrap: 'wrap' }}>
                {caps.modes.map((m) => (
                  <Chip key={m} label={titleCase(m)} selected={d.state.mode === m} onPress={() => !disabled && d.state.mode !== m && send('mode.set', { mode: m })} />
                ))}
              </Row>
            </>
          ) : null}
          {caps.pauseResume ? (
            <Button title={d.state.paused ? 'Resume dispensing' : 'Pause dispensing'} icon={d.state.paused ? 'play' : 'pause'} kind="secondary" disabled={disabled} onPress={() => send(d.state.paused ? 'resume' : 'pause')} />
          ) : null}
          {caps.fan ? <SwitchRow label="Fan" value={!!d.state.fan} disabled={disabled} onValueChange={(on) => send('fan.set', { on })} /> : null}
        </Card>
      ) : null}

      {(caps.workDuration || caps.interval) && canConfigure ? (
        <Card>
          <Text variant="label" muted>Dispensing cycle</Text>
          {caps.workDuration ? (
            <>
              <Text variant="caption">Work duration (seconds)</Text>
              <LevelStepper value={workDuration} min={caps.workDuration.minSeconds} max={caps.workDuration.maxSeconds} step={5} onChange={setWorkDuration} disabled={disabled} unit="s" />
              <Button title="Apply work duration" kind="secondary" disabled={disabled || workDuration === d.state.workDurationSeconds} onPress={() => send('workDuration.set', { seconds: workDuration })} />
            </>
          ) : null}
          {caps.interval ? (
            <>
              <Divider />
              <Text variant="caption">Interval between bursts (seconds)</Text>
              <LevelStepper value={interval} min={caps.interval.minSeconds} max={caps.interval.maxSeconds} step={10} onChange={setIntervalSec} disabled={disabled} unit="s" />
              <Button title="Apply interval" kind="secondary" disabled={disabled || interval === d.state.intervalSeconds} onPress={() => send('interval.set', { seconds: interval })} />
            </>
          ) : null}
        </Card>
      ) : null}

      {(caps.restart || caps.resetConfig || caps.diagnostics) && canConfigure ? (
        <Card>
          <Text variant="label" muted>Maintenance actions</Text>
          {caps.diagnostics ? <Button title="Run device diagnostics" kind="secondary" icon="pulse-outline" disabled={disabled} onPress={() => send('diagnostics.run')} /> : null}
          {caps.restart ? <Button title="Restart device" kind="secondary" icon="refresh" disabled={disabled} onPress={() => setConfirm({ action: 'device.restart', title: 'Restart device?', message: 'The device will stop dispensing briefly while it restarts.' })} /> : null}
          {caps.resetConfig ? <Button title="Reset configuration" kind="danger" icon="nuclear-outline" disabled={disabled} onPress={() => setConfirm({ action: 'config.reset', title: 'Reset configuration?', message: 'Intensity, mode and timing return to factory defaults. Device-side schedules are not affected.' })} /> : null}
        </Card>
      ) : null}

      <ConfirmDialog
        visible={!!confirm}
        title={confirm?.title ?? ''}
        message={confirm?.message ?? ''}
        destructive={confirm?.action === 'config.reset'}
        confirmLabel="Continue"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm) void send(confirm.action);
          setConfirm(null);
        }}
      />
    </View>
  );
}

function Details({ d }: { d: DeviceDetail }) {
  const router = useRouter();
  const t = useTheme();
  const inv = useInvalidate();
  const canManage = useCan(Permission.DEVICES_MANAGE);
  const canGroups = useCan(Permission.GROUPS_MANAGE);
  const groups = useGroups();
  const [sheet, setSheet] = useState<null | 'groups'>(null);
  const [confirm, setConfirm] = useState<null | 'remove' | 'transfer'>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger' | 'info'; title: string; body?: string } | null>(null);
  const caps = d.capabilities;

  const reconnect = async () => {
    setBusy(true);
    try {
      const r = await post<{ state: string; message: string }>(`/devices/${d.id}/reconnect`);
      setMessage({ tone: r.state === 'ONLINE' ? 'success' : 'info', title: r.message });
      inv('device', 'devices');
    } catch (e) {
      setMessage({ tone: 'danger', title: 'Reconnect failed', body: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  const toggleGroup = async (groupId: string, member: boolean) => {
    try {
      if (member) await del(`/device-groups/${groupId}/devices`, { deviceIds: [d.id] });
      else await post(`/device-groups/${groupId}/devices`, { deviceIds: [d.id] });
      inv('device', 'groups');
    } catch (e) {
      setMessage({ tone: 'danger', title: 'Could not update group', body: errorMessage(e) });
    }
  };
  const doConfirm = async () => {
    setBusy(true);
    try {
      if (confirm === 'remove') {
        await del(`/devices/${d.id}`);
        inv('devices', 'overview');
        router.back();
      } else {
        const r = await post<{ transferCode: string; serialNumber: string; note: string }>(`/devices/${d.id}/transfer`);
        inv('devices', 'overview');
        setMessage({ tone: 'success', title: `Transfer code: ${r.transferCode}`, body: `${r.note} Serial ${r.serialNumber}.` });
      }
    } catch (e) {
      setMessage({ tone: 'danger', title: 'Action failed', body: errorMessage(e) });
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const capList = [
    caps.power && 'Power',
    caps.intensity && `Intensity ${caps.intensity.min}–${caps.intensity.max}`,
    caps.modes?.length && `Modes (${caps.modes.map(titleCase).join(', ')})`,
    caps.pauseResume && 'Pause/resume',
    caps.workDuration && 'Work duration',
    caps.interval && 'Interval',
    caps.fan && 'Fan',
    caps.deviceSchedules && `On-device schedules (max ${caps.deviceSchedules.maxSlots} slots${caps.deviceSchedules.supportsOvernight ? ', overnight' : ''})`,
    caps.liquidLevel && `Liquid sensor (${caps.liquidLevel.source.toLowerCase()})`,
    caps.restart && 'Restart',
    caps.resetConfig && 'Reset',
    caps.diagnostics && 'Diagnostics',
  ].filter(Boolean) as string[];

  return (
    <View style={{ gap: t.spacing.lg }}>
      {message ? <Banner tone={message.tone} title={message.title} message={message.body} /> : null}
      <Card>
        <KeyValue label="Manufacturer" value={d.manufacturer.name} />
        <KeyValue label="Model" value={d.model.name} />
        <KeyValue label="Serial number" value={d.serialNumber} mono />
        <KeyValue label="Protocol" value={d.model.protocol} />
        <KeyValue label="Connection" value={`${titleCase(d.connectionType)} · ${titleCase(d.connectionState)}`} />
        {d.gateway ? <KeyValue label="Gateway" value={`${d.gateway.name} (${titleCase(d.gateway.connectionState)})`} /> : null}
        <KeyValue label="Last seen" value={d.lastSeenAt ? `${timeAgo(d.lastSeenAt)} · ${formatDateTime(d.lastSeenAt)}` : 'Never'} />
        <KeyValue label="Firmware" value={d.firmwareVersion ?? 'Not reported'} />
        <KeyValue label="Integration status" value={titleCase(d.model.verificationStatus)} />
        <KeyValue label="Location" value={d.location?.name ?? 'Not assigned'} />
        <KeyValue label="Groups" value={d.groups.map((g) => g.name).join(', ') || 'None'} />
        <KeyValue label="Fragrance" value={d.fragrance?.name ?? 'Not set'} />
        <KeyValue
          label="Liquid level"
          value={d.liquidLevel ? (d.liquidLevel.percent != null ? `${Math.round(d.liquidLevel.percent)}% (${d.liquidLevel.source === 'SIMULATED' ? 'simulated' : 'measured'})` : 'No reading yet') : 'No sensor on this model'}
        />
        <KeyValue label="Warranty until" value={formatDate(d.warrantyUntil)} />
        {d.lastTelemetry ? <KeyValue label="Last telemetry" value={`${timeAgo(d.lastTelemetry.at)}${d.lastTelemetry.source === 'SIMULATED' ? ' (simulated)' : ''}`} /> : null}
      </Card>
      <Card>
        <Text variant="label" muted>Supported capabilities</Text>
        <Row gap={6} style={{ flexWrap: 'wrap' }}>
          {capList.map((c) => <Badge key={c} label={c} tone="primary" />)}
        </Row>
        <Text variant="caption" muted>Only these features are offered for this model. Firmware: {d.firmwareUpdate.note}</Text>
      </Card>
      <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
        <ListItem icon="water-outline" title="Fragrance & refills" subtitle="Liquid level, estimates, refill log" onPress={() => router.push(`/(app)/device/${d.id}/fragrance`)} />
        <Divider />
        <ListItem icon="pulse-outline" title="Diagnostics & troubleshooting" subtitle="Connectivity checks, fault codes, report a problem" onPress={() => router.push(`/(app)/device/${d.id}/diagnostics`)} />
        <Divider />
        <ListItem icon="refresh-outline" title="Reconnect" subtitle="Re-check connectivity and send queued commands" onPress={busy ? undefined : reconnect} />
        {canManage ? (
          <>
            <Divider />
            <ListItem icon="create-outline" title="Edit details" subtitle="Name, location, notes, warranty" onPress={() => router.push(`/(app)/device/${d.id}/edit`)} />
          </>
        ) : null}
        {canGroups ? (
          <>
            <Divider />
            <ListItem icon="albums-outline" title="Groups" subtitle="Add to or remove from groups" onPress={() => setSheet('groups')} />
          </>
        ) : null}
      </Card>
      {canManage ? (
        <Card>
          <Text variant="label" muted>Ownership</Text>
          <Button title="Transfer to another owner" kind="secondary" icon="swap-horizontal" onPress={() => setConfirm('transfer')} />
          <Button title="Remove device" kind="danger" icon="trash-outline" onPress={() => setConfirm('remove')} />
        </Card>
      ) : null}
      <BottomSheet visible={sheet === 'groups'} onClose={() => setSheet(null)} title="Groups">
        {groups.data?.length ? (
          groups.data.map((g) => {
            const member = d.groups.some((x) => x.id === g.id);
            return <SwitchRow key={g.id} label={g.name} description={`${g.deviceCount} devices`} value={member} onValueChange={() => toggleGroup(g.id, member)} />;
          })
        ) : (
          <Text variant="caption" muted>No groups yet. Create one under More → Groups.</Text>
        )}
      </BottomSheet>
      <ConfirmDialog
        visible={!!confirm}
        title={confirm === 'remove' ? 'Remove this device?' : 'Transfer this device?'}
        message={
          confirm === 'remove'
            ? 'It will be removed from your organization with its history. It can be paired again later with its claim code.'
            : 'The device leaves your organization and a new one-time transfer code is generated for the new owner. The old claim code stops working.'
        }
        destructive
        loading={busy}
        confirmLabel={confirm === 'remove' ? 'Remove' : 'Transfer'}
        onCancel={() => setConfirm(null)}
        onConfirm={doConfirm}
      />
    </View>
  );
}

function Activity({ id }: { id: string }) {
  const t = useTheme();
  const history = useDeviceHistory(id);
  return (
    <QueryView query={history}>
      {(h) => {
        const items = [
          ...h.status.map((s) => ({ at: s.at, icon: (s.errorCode ? 'warning-outline' : s.connectionState === 'OFFLINE' ? 'cloud-offline-outline' : 'pulse-outline') as 'pulse-outline', title: s.errorCode ? `Fault ${s.errorCode}` : s.power === true ? 'Turned on' : s.power === false ? 'Turned off' : titleCase(s.connectionState), sub: s.reason ?? '' })),
          ...h.commands.map((c) => ({ at: c.createdAt, icon: 'send-outline' as const, title: `${describeAction(c.action, c.params)} — ${titleCase(c.status)}`, sub: `${c.requestedBy?.fullName ?? titleCase(c.source)}${c.errorMessage ? ` · ${c.errorMessage}` : ''}` })),
          ...h.maintenance.map((m) => ({ at: m.performedAt, icon: 'construct-outline' as const, title: titleCase(m.type), sub: `${m.performedBy?.fullName ?? ''}${m.notes ? ` · ${m.notes}` : ''}` })),
        ].sort((a, b) => b.at.localeCompare(a.at));
        if (!items.length) return <Text variant="caption" muted>No activity recorded for this device yet.</Text>;
        return (
          <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
            {items.slice(0, 60).map((i, idx) => (
              <ListItem key={`${i.at}${idx}`} icon={i.icon} title={i.title} subtitle={`${formatDateTime(i.at)}${i.sub ? ` · ${i.sub}` : ''}`} />
            ))}
          </Card>
        );
      }}
    </QueryView>
  );
}
