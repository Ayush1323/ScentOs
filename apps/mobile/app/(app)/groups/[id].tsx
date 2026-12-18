import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Permission } from '@scent/shared-types';
import { DeviceCard } from '../../../src/components/domain';
import { Badge, Banner, BottomSheet, Button, Card, ConfirmDialog, Header, IconButton, Input, LevelStepper, ListItem, QueryView, Row, Screen, Section, SimulatedTag, SwitchRow, Text } from '../../../src/components/ui';
import { del, errorMessage, get, patch, post } from '../../../src/services/api';
import { useDevices, useGroup, useInvalidate } from '../../../src/features/queries';
import { useCan } from '../../../src/stores/session';
import { useTheme } from '../../../src/theme';
import { commandTone, describeAction, titleCase } from '../../../src/utils/format';

interface Outcome {
  groupCommandId: string;
  action?: string;
  results: Array<{ deviceId: string; name: string; simulated: boolean; status: string; error?: string | null }>;
  summary: { total: number; succeeded: number; failed: number; inProgress: number; outcome: string };
}

export default function GroupDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const t = useTheme();
  const q = useGroup(id);
  const all = useDevices();
  const inv = useInvalidate();
  const canControl = useCan(Permission.DEVICES_CONTROL);
  const canManage = useCan(Permission.GROUPS_MANAGE);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [level, setLevel] = useState(5);
  const [sheet, setSheet] = useState<null | 'members' | 'rename'>(null);
  const [name, setName] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => { if (poll.current) clearInterval(poll.current); }, []);

  const bulk = async (action: string, params: Record<string, unknown>) => {
    setErr(null);
    try {
      const first = await post<Outcome>(`/device-groups/${id}/commands`, { action, params });
      setOutcome(first);
      if (poll.current) clearInterval(poll.current);
      poll.current = setInterval(async () => {
        const next = await get<Outcome>(`/device-groups/commands/${first.groupCommandId}`);
        // keep devices that never got a command (unsupported/forbidden) from the first response
        const skipped = first.results.filter((r) => !next.results.some((n) => n.deviceId === r.deviceId));
        setOutcome({ ...next, results: [...next.results, ...skipped] });
        if (next.summary.inProgress === 0) {
          clearInterval(poll.current!);
          inv('group', 'devices', 'overview');
        }
      }, 800);
    } catch (e) {
      setErr(errorMessage(e));
    }
  };

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      <QueryView query={q}>
        {(g) => {
          const ids = new Set(g.devices.map((d) => d.id));
          const anyIntensity = g.devices.some((d) => d.capabilities.intensity);
          return (
            <>
              <Header title={g.name} subtitle={`${g.devices.length} devices${g.location ? ` · ${g.location.name}` : ''}`} back={() => router.back()} right={canManage ? <IconButton icon="create-outline" label="Rename" onPress={() => { setName(g.name); setSheet('rename'); }} /> : undefined} />
              {err ? <Banner tone="danger" title="Command rejected" message={err} /> : null}
              {canControl && g.devices.length ? (
                <Card>
                  <Text variant="label" muted>Group control</Text>
                  <Row gap={8}>
                    <Button title="All on" icon="power" onPress={() => bulk('power.set', { on: true })} style={{ flex: 1 }} />
                    <Button title="All off" kind="secondary" onPress={() => bulk('power.set', { on: false })} style={{ flex: 1 }} />
                  </Row>
                  {anyIntensity ? (
                    <>
                      <LevelStepper value={level} min={1} max={10} onChange={setLevel} />
                      <Button title={`Set intensity ${level}`} kind="secondary" onPress={() => bulk('intensity.set', { level })} />
                      <Text variant="caption" muted>Devices without intensity control, or with a smaller range, report their own result below.</Text>
                    </>
                  ) : null}
                </Card>
              ) : null}
              {outcome ? (
                <Card style={{ borderColor: outcome.summary.outcome === 'ALL_SUCCEEDED' ? t.colors.success : outcome.summary.outcome === 'IN_PROGRESS' ? t.colors.border : t.colors.danger }}>
                  <Row justify="space-between">
                    <Text variant="bodyStrong">{outcome.action ? describeAction(outcome.action) : 'Group command'}</Text>
                    <Badge label={titleCase(outcome.summary.outcome)} tone={outcome.summary.outcome === 'ALL_SUCCEEDED' ? 'success' : outcome.summary.outcome === 'IN_PROGRESS' ? 'info' : 'danger'} />
                  </Row>
                  <Text variant="caption" muted>{outcome.summary.succeeded} confirmed · {outcome.summary.failed} failed · {outcome.summary.inProgress} in progress{outcome.results.length > outcome.summary.total ? ` · ${outcome.results.length - outcome.summary.total} not sent` : ''}</Text>
                  {outcome.results.map((r) => (
                    <Row key={r.deviceId} justify="space-between" align="flex-start">
                      <Text variant="caption" style={{ flex: 1 }}>{r.name}{r.error ? ` — ${r.error}` : ''}</Text>
                      <Badge label={titleCase(r.status)} tone={['UNSUPPORTED', 'FORBIDDEN', 'REJECTED'].includes(r.status) ? 'danger' : commandTone(r.status)} />
                    </Row>
                  ))}
                </Card>
              ) : null}
              <Section title="Devices" action={canManage ? <Button title="Manage" kind="ghost" compact onPress={() => setSheet('members')} /> : undefined}>
                {g.devices.length ? g.devices.map((d) => <DeviceCard key={d.id} device={d} onPress={() => router.push(`/(app)/device/${d.id}`)} />) : <Text variant="caption" muted>No devices in this group.</Text>}
              </Section>
              <Section title="Schedules">
                <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
                  {g.schedules.length ? g.schedules.map((s) => <ListItem key={s.id} icon="calendar-outline" title={s.name} subtitle={s.enabled ? 'Enabled' : 'Disabled'} onPress={() => router.push(`/(app)/schedule/${s.id}`)} />) : <ListItem icon="add" title="Add a group schedule" onPress={() => router.push('/(app)/schedule/new')} />}
                </Card>
              </Section>
              {canManage ? <Button title="Delete group" kind="danger" icon="trash-outline" onPress={() => setConfirm(true)} /> : null}
              <BottomSheet visible={sheet === 'members'} onClose={() => setSheet(null)} title="Devices in group">
                {all.data?.items.map((d) => (
                  <SwitchRow key={d.id} label={d.name} description={`${d.model.name.split(' (')[0]}${d.simulated ? ' · simulated' : ''}`} value={ids.has(d.id)} onValueChange={async (on) => {
                    try {
                      if (on) await post(`/device-groups/${id}/devices`, { deviceIds: [d.id] });
                      else await del(`/device-groups/${id}/devices`, { deviceIds: [d.id] });
                      inv('group', 'groups', 'device');
                    } catch (e) { setErr(errorMessage(e)); }
                  }} />
                ))}
              </BottomSheet>
              <BottomSheet visible={sheet === 'rename'} onClose={() => setSheet(null)} title="Rename group">
                <Input label="Name" value={name} onChangeText={setName} />
                <Button title="Save" onPress={async () => { try { await patch(`/device-groups/${id}`, { name }); inv('group', 'groups'); setSheet(null); } catch (e) { setErr(errorMessage(e)); } }} />
              </BottomSheet>
              <ConfirmDialog visible={confirm} title="Delete group?" message="Devices are not removed, only the grouping." destructive confirmLabel="Delete" onCancel={() => setConfirm(false)} onConfirm={async () => { try { await del(`/device-groups/${id}`); inv('groups'); router.back(); } catch (e) { setErr(errorMessage(e)); setConfirm(false); } }} />
              {g.devices.some((d) => d.simulated) ? <Row gap={6}><SimulatedTag /><Text variant="caption" muted>This group contains simulated devices.</Text></Row> : null}
            </>
          );
        }}
      </QueryView>
    </Screen>
  );
}
