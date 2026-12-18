import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Permission } from '@scent/shared-types';
import { Badge, Banner, BottomSheet, Button, Card, Chip, EmptyState, Header, Input, ListItem, QueryView, Row, Screen, SegmentedControl, Text } from '../../src/components/ui';
import { errorMessage, patch, post } from '../../src/services/api';
import { useDevices, useInvalidate, useMaintenancePlans, useMaintenanceRecords, useSupportRequests } from '../../src/features/queries';
import { useCan } from '../../src/stores/session';
import { useTheme } from '../../src/theme';
import { formatDate, formatDateTime, severityTone, titleCase } from '../../src/utils/format';

const TYPES = ['CLEANING', 'REFILL', 'CARTRIDGE_REPLACEMENT', 'SERVICE', 'REPAIR', 'INSPECTION'] as const;

export default function Maintenance() {
  const router = useRouter();
  const t = useTheme();
  const [tab, setTab] = useState<'plans' | 'records' | 'support'>('plans');
  const plans = useMaintenancePlans();
  const records = useMaintenanceRecords();
  const support = useSupportRequests();
  const devices = useDevices();
  const inv = useInvalidate();
  const canRecord = useCan(Permission.MAINTENANCE_RECORD);
  const canPlan = useCan(Permission.DEVICES_CONFIGURE);
  const canResolve = useCan(Permission.DEVICES_MANAGE);
  const [sheet, setSheet] = useState<null | 'record' | 'plan'>(null);
  const [form, setForm] = useState({ deviceId: '', type: 'CLEANING' as (typeof TYPES)[number], notes: '', intervalDays: '30' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); setMsg({ ok: true, text: ok }); setSheet(null); inv('maintenance-records', 'maintenance-plans', 'support', 'overview'); } catch (e) { setMsg({ ok: false, text: errorMessage(e) }); setSheet(null); }
  };
  const devicePicker = (
    <>
      <Text variant="caption" style={{ fontWeight: '600' }}>Device</Text>
      <Row gap={8} style={{ flexWrap: 'wrap' }}>{devices.data?.items.map((d) => <Chip key={d.id} label={d.name} selected={form.deviceId === d.id} onPress={() => setForm({ ...form, deviceId: d.id })} />)}</Row>
      <Text variant="caption" style={{ fontWeight: '600' }}>Type</Text>
      <Row gap={8} style={{ flexWrap: 'wrap' }}>{TYPES.map((ty) => <Chip key={ty} label={titleCase(ty)} selected={form.type === ty} onPress={() => setForm({ ...form, type: ty })} />)}</Row>
    </>
  );
  return (
    <Screen refreshing={plans.isRefetching} onRefresh={() => { void plans.refetch(); void records.refetch(); void support.refetch(); }}>
      <Header title="Maintenance" back={() => router.back()} />
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} title={msg.text} /> : null}
      <SegmentedControl options={[{ value: 'plans', label: 'Plans' }, { value: 'records', label: 'History' }, { value: 'support', label: 'Problems' }]} value={tab} onChange={setTab} />
      <Row gap={8}>
        {canRecord ? <Button title="Record work" icon="add" compact onPress={() => setSheet('record')} /> : null}
        {canPlan ? <Button title="New plan" icon="repeat" kind="secondary" compact onPress={() => setSheet('plan')} /> : null}
      </Row>
      {tab === 'plans' ? (
        <QueryView query={plans}>
          {(list) => list.length ? <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>{list.map((p) => {
            const overdue = new Date(p.nextDueAt) < new Date();
            return <ListItem key={p.id} icon="repeat-outline" title={`${p.device.name} · ${titleCase(p.type)}`} subtitle={`Every ${p.intervalDays} days · due ${formatDate(p.nextDueAt)}`} right={<Badge label={overdue ? 'Overdue' : 'Scheduled'} tone={overdue ? 'danger' : 'neutral'} />} onPress={() => router.push(`/(app)/device/${p.device.id}`)} />;
          })}</Card> : <Card><EmptyState icon="repeat-outline" title="No maintenance plans" message="Set recurring cleaning, refills or service to get reminders." /></Card>}
        </QueryView>
      ) : tab === 'records' ? (
        <QueryView query={records}>
          {(list) => list.length ? <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>{list.map((r) => <ListItem key={r.id} icon="construct-outline" title={`${r.device.name} · ${titleCase(r.type)}`} subtitle={`${formatDateTime(r.performedAt)}${r.performedBy ? ` · ${r.performedBy.fullName}` : ''}${r.notes ? ` · ${r.notes}` : ''}`} />)}</Card> : <Card><EmptyState icon="construct-outline" title="No maintenance recorded" /></Card>}
        </QueryView>
      ) : (
        <QueryView query={support}>
          {(list) => list.length ? <>{list.map((s) => (
            <Card key={s.id}>
              <Row justify="space-between"><Text variant="bodyStrong" style={{ flex: 1 }}>{s.subject}</Text><Badge label={titleCase(s.severity)} tone={severityTone(s.severity)} /></Row>
              <Text variant="caption">{s.description}</Text>
              <Text variant="caption" muted>{s.device?.name ?? 'General'} · {s.reportedBy?.fullName ?? ''} · {formatDateTime(s.createdAt)} · {titleCase(s.status)}</Text>
              {canResolve && s.status !== 'RESOLVED' ? <Row gap={8}>{s.status === 'OPEN' ? <Button title="In progress" compact kind="secondary" onPress={() => act(() => patch(`/support-requests/${s.id}`, { status: 'IN_PROGRESS' }), 'Updated')} /> : null}<Button title="Resolve" compact onPress={() => act(() => patch(`/support-requests/${s.id}`, { status: 'RESOLVED' }), 'Resolved')} /></Row> : null}
            </Card>
          ))}</> : <Card><EmptyState icon="flag-outline" title="No problem reports" message="Staff can report device problems from the device’s Diagnostics page." /></Card>}
        </QueryView>
      )}
      <BottomSheet visible={sheet === 'record'} onClose={() => setSheet(null)} title="Record maintenance">
        {devicePicker}
        <Input label="Notes" value={form.notes} onChangeText={(notes) => setForm({ ...form, notes })} />
        <Button title="Save record" disabled={!form.deviceId} onPress={() => act(() => post('/maintenance-records', { deviceId: form.deviceId, type: form.type, notes: form.notes || null }), 'Maintenance recorded')} />
      </BottomSheet>
      <BottomSheet visible={sheet === 'plan'} onClose={() => setSheet(null)} title="Maintenance plan">
        {devicePicker}
        <Input label="Repeat every (days)" keyboardType="number-pad" value={form.intervalDays} onChangeText={(intervalDays) => setForm({ ...form, intervalDays })} />
        <Button title="Save plan" disabled={!form.deviceId || !(Number(form.intervalDays) > 0)} onPress={() => act(() => post('/maintenance-plans', { deviceId: form.deviceId, type: form.type, intervalDays: Number(form.intervalDays) }), 'Plan saved')} />
      </BottomSheet>
    </Screen>
  );
}
