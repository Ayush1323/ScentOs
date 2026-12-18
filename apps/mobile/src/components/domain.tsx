import NetInfo from '@react-native-community/netinfo';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { describeStatus } from '@scent/device-core';
import type { CommandStatus } from '@scent/shared-types';
import { useTheme } from '../theme';
import type { Command, DeviceSummary } from '../types/api';
import { commandTone, connectionTone, describeAction, operatingTone, timeAgo, titleCase } from '../utils/format';
import { Badge, Banner, Button, Card, Icon, Row, SimulatedTag, StatusDot, Text } from './ui';

export function ConnectionBadge({ state }: { state: string }) {
  return <Badge label={titleCase(state)} tone={connectionTone(state)} icon={state === 'ONLINE' ? 'wifi' : state === 'OFFLINE' ? 'cloud-offline-outline' : 'help-circle-outline'} />;
}

export function OperatingBadge({ state }: { state: string }) {
  if (state === 'NOT_APPLICABLE') return null;
  return <Badge label={titleCase(state)} tone={operatingTone(state)} />;
}

export function DeviceCard({ device, onPress }: { device: DeviceSummary; onPress: () => void }) {
  const t = useTheme();
  const level = device.state.intensity;
  return (
    <Card onPress={onPress} style={{ gap: t.spacing.sm }}>
      <Row justify="space-between" align="flex-start">
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="heading" numberOfLines={1}>
            {device.name}
          </Text>
          <Text variant="caption" muted numberOfLines={1}>
            {device.model.name.split(' (')[0]} · {device.location?.name ?? 'No location'}
          </Text>
        </View>
        <StatusDot tone={device.errorCode ? 'danger' : connectionTone(device.connectionState)} />
      </Row>
      <Row gap={6} style={{ flexWrap: 'wrap' }}>
        <ConnectionBadge state={device.connectionState} />
        <OperatingBadge state={device.operatingState} />
        {device.errorCode ? <Badge label={`Fault ${device.errorCode}`} tone="danger" icon="warning-outline" /> : null}
        {device.simulated ? <SimulatedTag /> : null}
      </Row>
      <Row justify="space-between">
        <Text variant="caption" muted>
          {!device.capabilities.power ? 'No power control' : level !== undefined && device.capabilities.intensity ? `Intensity ${level}/${device.capabilities.intensity.max}${device.state.power ? '' : ' · off'}` : device.state.power === undefined ? 'State unknown' : device.state.power ? 'Running' : 'Off'}
          {device.liquidLevel?.percent != null ? ` · Liquid ${Math.round(device.liquidLevel.percent)}%${device.liquidLevel.source === 'SIMULATED' ? ' (sim)' : ''}` : ''}
        </Text>
        <Text variant="caption" muted>
          {timeAgo(device.lastSeenAt)}
        </Text>
      </Row>
    </Card>
  );
}

const STEPS: CommandStatus[] = ['PENDING', 'SENT', 'ACKNOWLEDGED', 'SUCCEEDED'];
const STEP_LABEL: Record<string, string> = { PENDING: 'Requested', SENT: 'Sent', ACKNOWLEDGED: 'Acknowledged', SUCCEEDED: 'Executed' };

/** Shows requested → sent → acknowledged → executed, so success is never implied early. */
export function CommandLifecycle({ command, onCancel, onDismiss }: { command: Command; onCancel?: () => void; onDismiss?: () => void }) {
  const t = useTheme();
  const failed = ['FAILED', 'TIMED_OUT', 'CANCELLED'].includes(command.status);
  const reached = command.status === 'QUEUED' ? 0 : failed ? (command.acknowledgedAt ? 2 : command.sentAt ? 1 : 0) : STEPS.indexOf(command.status);
  return (
    <Card style={{ gap: t.spacing.sm, borderColor: failed ? t.colors.danger : t.colors.border }}>
      <Row justify="space-between">
        <Text variant="bodyStrong">{describeAction(command.action, command.params)}</Text>
        <Badge label={titleCase(command.status)} tone={commandTone(command.status)} />
      </Row>
      <Row gap={4}>
        {STEPS.map((s, i) => {
          const done = i <= reached && !(failed && i > reached);
          return (
            <View key={s} style={{ flex: 1, gap: 4 }} accessibilityLabel={`${STEP_LABEL[s]} ${done ? 'done' : 'pending'}`}>
              <View style={{ height: 4, borderRadius: 2, backgroundColor: done ? (command.status === 'SUCCEEDED' || !failed ? t.colors.primary : t.colors.danger) : t.colors.surfaceAlt }} />
              <Text variant="caption" muted={!done} style={{ fontSize: 11 }}>
                {STEP_LABEL[s]}
              </Text>
            </View>
          );
        })}
      </Row>
      <Text variant="caption" muted>
        {command.statusText ?? describeStatus(command.status)}
        {command.errorMessage && failed ? ` — ${command.errorMessage}` : ''}
      </Text>
      {(command.status === 'QUEUED' || command.status === 'PENDING') && onCancel ? <Button title="Cancel command" kind="secondary" compact onPress={onCancel} /> : null}
      {failed && onDismiss ? <Button title="Dismiss" kind="ghost" compact onPress={onDismiss} /> : null}
    </Card>
  );
}

export function useIsOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => NetInfo.addEventListener((s) => setOnline(s.isConnected !== false)), []);
  return online;
}

export function OfflineBanner() {
  const online = useIsOnline();
  if (online) return null;
  return <Banner tone="warning" icon="cloud-offline-outline" title="You’re offline" message="Showing saved data. Device controls are disabled until you reconnect." />;
}

export function SimulatorNotice() {
  return <Banner tone="simulated" icon="flask-outline" title="Simulated device" message="This is a simulator, not real hardware. Readings and behaviour are simulated for development and QA." />;
}

export function MetricRow({ icon, label, value }: { icon: Parameters<typeof Icon>[0]['name']; label: string; value: string }) {
  const t = useTheme();
  return (
    <Row gap={t.spacing.sm}>
      <Icon name={icon} size={16} color={t.colors.textMuted} />
      <Text variant="caption" muted style={{ flex: 1 }}>
        {label}
      </Text>
      <Text variant="caption" style={{ fontWeight: '600' }}>
        {value}
      </Text>
    </Row>
  );
}
