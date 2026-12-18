import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Permission } from '@scent/shared-types';
import { Banner, BottomSheet, Button, Card, Chip, EmptyState, Header, IconButton, Input, QueryView, Row, Screen, SwitchRow, Text } from '../../src/components/ui';
import { del, errorMessage, get, patch, post } from '../../src/services/api';
import { useGroups } from '../../src/features/queries';
import { useCan, useSession } from '../../src/stores/session';
import { titleCase } from '../../src/utils/format';

interface Rule { id: string; name: string; enabled: boolean; trigger: { type: string }; action: { type: string; roles?: string[]; action?: string; params?: Record<string, unknown> }; groupId: string | null }
const TRIGGERS = ['DEVICE_OFFLINE', 'DEVICE_ONLINE', 'DEVICE_ERROR', 'LOW_LIQUID'];

export default function Automation() {
  const router = useRouter();
  const org = useSession((s) => s.activeOrgId);
  const q = useQuery({ queryKey: [org, 'automation'], queryFn: () => get<Rule[]>('/automation-rules') });
  const groups = useGroups();
  const canManage = useCan(Permission.SCHEDULES_MANAGE);
  const [sheet, setSheet] = useState(false);
  const [form, setForm] = useState({ name: '', trigger: 'DEVICE_OFFLINE', action: 'NOTIFY' as 'NOTIFY' | 'POWER_OFF', groupId: null as string | null, message: '' });
  const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); void q.refetch(); setSheet(false); } catch (e) { setErr(errorMessage(e)); } };
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      <Header title="Automation" subtitle="React to device events" back={() => router.back()} right={canManage ? <IconButton icon="add-circle" label="New rule" onPress={() => setSheet(true)} /> : undefined} />
      {err ? <Banner tone="danger" title={err} /> : null}
      <QueryView query={q}>
        {(rules) => rules.length ? <>{rules.map((r) => (
          <Card key={r.id}>
            <Row justify="space-between"><Text variant="heading" style={{ flex: 1 }}>{r.name}</Text>{canManage ? <IconButton icon="trash-outline" label="Delete rule" onPress={() => run(() => del(`/automation-rules/${r.id}`))} /> : null}</Row>
            <Text variant="caption" muted>When {titleCase(r.trigger.type)}{r.groupId ? ` in ${groups.data?.find((g) => g.id === r.groupId)?.name ?? 'group'}` : ''} → {r.action.type === 'NOTIFY' ? `notify ${r.action.roles?.map(titleCase).join(', ')}` : `${r.action.action} ${JSON.stringify(r.action.params)}`}</Text>
            {canManage ? <SwitchRow label="Enabled" value={r.enabled} onValueChange={(enabled) => run(() => patch(`/automation-rules/${r.id}`, { enabled }))} /> : null}
          </Card>
        ))}</> : <Card><EmptyState icon="git-branch-outline" title="No automation rules" message="Example: when a lobby device goes offline, notify managers." /></Card>}
      </QueryView>
      <BottomSheet visible={sheet} onClose={() => setSheet(false)} title="New rule">
        <Input label="Name" value={form.name} onChangeText={(name) => setForm({ ...form, name })} />
        <Text variant="caption" style={{ fontWeight: '600' }}>When</Text>
        <Row gap={8} style={{ flexWrap: 'wrap' }}>{TRIGGERS.map((tr) => <Chip key={tr} label={titleCase(tr)} selected={form.trigger === tr} onPress={() => setForm({ ...form, trigger: tr })} />)}</Row>
        <Text variant="caption" style={{ fontWeight: '600' }}>Devices</Text>
        <Row gap={8} style={{ flexWrap: 'wrap' }}><Chip label="All" selected={!form.groupId} onPress={() => setForm({ ...form, groupId: null })} />{groups.data?.map((g) => <Chip key={g.id} label={g.name} selected={form.groupId === g.id} onPress={() => setForm({ ...form, groupId: g.id })} />)}</Row>
        <Text variant="caption" style={{ fontWeight: '600' }}>Then</Text>
        <Row gap={8}><Chip label="Notify owners & managers" selected={form.action === 'NOTIFY'} onPress={() => setForm({ ...form, action: 'NOTIFY' })} /><Chip label="Turn the device off" selected={form.action === 'POWER_OFF'} onPress={() => setForm({ ...form, action: 'POWER_OFF' })} /></Row>
        {form.action === 'NOTIFY' ? <Input label="Message (optional)" value={form.message} onChangeText={(message) => setForm({ ...form, message })} /> : null}
        <Button title="Create rule" disabled={!form.name} onPress={() => run(() => post('/automation-rules', { name: form.name, trigger: { type: form.trigger }, groupId: form.groupId, action: form.action === 'NOTIFY' ? { type: 'NOTIFY', roles: ['OWNER', 'MANAGER'], ...(form.message ? { message: form.message } : {}) } : { type: 'COMMAND', action: 'power.set', params: { on: false } } }))} />
      </BottomSheet>
    </Screen>
  );
}
