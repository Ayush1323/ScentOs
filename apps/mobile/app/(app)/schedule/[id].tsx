import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Permission } from '@scent/shared-types';
import { ScheduleForm } from '../../../src/components/ScheduleForm';
import { Badge, Banner, Button, Card, Chip, ConfirmDialog, Header, ListItem, QueryView, Row, Screen, Section, SegmentedControl, SimulatedTag, Text } from '../../../src/components/ui';
import { del, errorMessage, patch, post } from '../../../src/services/api';
import { useGroups, useInvalidate, useSchedule, useScheduleExecutions } from '../../../src/features/queries';
import { useCan } from '../../../src/stores/session';
import { useTheme } from '../../../src/theme';
import { commandTone, daysLabel, formatDateTime, titleCase } from '../../../src/utils/format';

export default function ScheduleDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const t = useTheme();
  const q = useSchedule(id);
  const ex = useScheduleExecutions(id);
  const groups = useGroups();
  const inv = useInvalidate();
  const canManage = useCan(Permission.SCHEDULES_MANAGE);
  const [tab, setTab] = useState<'overview' | 'edit' | 'history'>('overview');
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setMsg({ ok: true, text: ok });
      inv('schedules', 'schedule');
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    }
  };
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); void ex.refetch(); }}>
      <QueryView query={q}>
        {(s) => (
          <>
            <Header title={s.name} subtitle={`${titleCase(s.type)} · ${s.timezone}`} back={() => router.back()} />
            <Row gap={6} style={{ flexWrap: 'wrap' }}>
              <Badge label={s.enabled ? 'Enabled' : 'Disabled'} tone={s.enabled ? 'success' : 'neutral'} />
              <Badge label={titleCase(s.kind)} tone={s.kind === 'NORMAL' ? 'primary' : 'warning'} />
              <Badge label={s.executionMode === 'DEVICE' ? 'On device' : 'Cloud'} tone="info" />
              {s.isTemplate ? <Badge label="Template" tone="neutral" /> : null}
              {s.deviceSyncStatus ? <Badge label={`Device sync: ${titleCase(s.deviceSyncStatus)}`} tone="info" /> : null}
            </Row>
            {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} title={msg.text} /> : null}
            <SegmentedControl options={[{ value: 'overview', label: 'Overview' }, ...(canManage ? [{ value: 'edit' as const, label: 'Edit' }] : []), { value: 'history', label: 'History' }]} value={tab} onChange={setTab} />
            {tab === 'overview' ? (
              <>
                <Card>
                  {s.rules.length ? s.rules.map((r) => (
                    <Text key={r.id} variant="body">{s.type === 'WEEKLY' ? daysLabel(r.daysOfWeek) : s.type === 'ONE_TIME' ? s.startDate : 'Every day'} · {r.start}–{r.end}{r.end <= r.start ? ' (overnight)' : ''}{r.intensity != null ? ` · level ${r.intensity}` : ''}</Text>
                  )) : <Text>Off all day{s.startDate ? ` on ${s.startDate}${s.endDate ? `–${s.endDate}` : ''}` : ''}</Text>}
                </Card>
                <Section title="Next runs">
                  <Card>
                    {s.next.length ? s.next.map((n) => <Text key={n.start} variant="caption">{formatDateTime(n.start, s.timezone)} → {formatDateTime(n.end, s.timezone)}</Text>) : <Text variant="caption" muted>{s.enabled ? 'No upcoming runs.' : 'Disabled.'}</Text>}
                  </Card>
                </Section>
                <Section title={`Devices (${s.devices.length})`}>
                  <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
                    {s.devices.map((d) => <ListItem key={d.id} icon="hardware-chip-outline" title={d.name} subtitle={titleCase(d.connectionState)} right={d.simulated ? <SimulatedTag /> : undefined} onPress={() => router.push(`/(app)/device/${d.id}`)} />)}
                  </Card>
                </Section>
                {canManage ? (
                  <>
                    <Button title={s.enabled ? 'Disable schedule' : 'Enable schedule'} kind="secondary" onPress={() => run(() => patch(`/schedules/${s.id}`, { enabled: !s.enabled }), s.enabled ? 'Disabled' : 'Enabled')} />
                    <Button title="Duplicate" kind="secondary" icon="copy-outline" onPress={() => run(async () => { const c = await post<{ id: string }>(`/schedules/${s.id}/duplicate`); router.replace(`/(app)/schedule/${c.id}`); }, 'Duplicated (disabled copy)')} />
                    {s.isTemplate ? (
                      <Section title="Apply template to a group">
                        <Row gap={8} style={{ flexWrap: 'wrap' }}>
                          {groups.data?.map((g) => <Chip key={g.id} label={g.name} onPress={() => run(() => post(`/schedules/${s.id}/apply-template`, { targetType: 'GROUP', targetId: g.id }), `Applied to ${g.name}`)} />)}
                        </Row>
                      </Section>
                    ) : null}
                    <Button title="Delete schedule" kind="danger" icon="trash-outline" onPress={() => setConfirm(true)} />
                  </>
                ) : null}
              </>
            ) : tab === 'edit' ? (
              <ScheduleForm initial={s} submitLabel="Save changes" onSubmit={async (body) => { await patch(`/schedules/${s.id}`, body); inv('schedules', 'schedule'); setTab('overview'); setMsg({ ok: true, text: 'Schedule saved' }); }} />
            ) : (
              <QueryView query={ex}>
                {(rows) => rows.length ? (
                  <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
                    {rows.map((r) => <ListItem key={r.id} icon={r.desiredOn ? 'play-outline' : 'stop-outline'} title={`${r.device.name}: ${r.desiredOn ? 'on' : 'off'}${r.detail ? ` (${r.detail})` : ''}`} subtitle={formatDateTime(r.at, s.timezone)} right={<Badge label={titleCase(r.status)} tone={commandTone(r.status)} />} />)}
                  </Card>
                ) : <Text variant="caption" muted>No executions yet.</Text>}
              </QueryView>
            )}
            <ConfirmDialog visible={confirm} title="Delete schedule?" message={s.executionMode === 'DEVICE' ? 'The schedule will also be cleared from the devices.' : 'Devices keep their current state.'} destructive confirmLabel="Delete" onCancel={() => setConfirm(false)} onConfirm={() => run(async () => { await del(`/schedules/${s.id}`); router.back(); }, 'Deleted')} />
          </>
        )}
      </QueryView>
    </Screen>
  );
}
