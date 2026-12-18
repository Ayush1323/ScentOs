import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Permission, STAFF_GRANTABLE_PERMISSIONS } from '@scent/shared-types';
import { Badge, Banner, BottomSheet, Button, Card, Chip, ConfirmDialog, EmptyState, Header, IconButton, Input, ListItem, QueryView, Row, Screen, Section, SwitchRow, Text } from '../../../src/components/ui';
import { del, errorMessage, get, patch, post } from '../../../src/services/api';
import { useInvalidate, useLocations, useMembers, usePendingInvites } from '../../../src/features/queries';
import { useActiveOrg, useCan } from '../../../src/stores/session';
import { useTheme } from '../../../src/theme';
import type { Member } from '../../../src/types/api';
import { formatDate, formatDateTime, titleCase } from '../../../src/utils/format';

export default function Team() {
  const router = useRouter();
  const t = useTheme();
  const org = useActiveOrg();
  const canManage = useCan(Permission.MEMBERS_MANAGE);
  const canTransfer = useCan(Permission.ORG_TRANSFER);
  const canAudit = useCan(Permission.AUDIT_READ);
  const members = useMembers();
  const invites = usePendingInvites(canManage);
  const locations = useLocations();
  const inv = useInvalidate();
  const [invite, setInvite] = useState(false);
  const [form, setForm] = useState({ email: '', role: 'STAFF' as 'STAFF' | 'MANAGER', locationIds: [] as string[] });
  const [editing, setEditing] = useState<Member | null>(null);
  const [editForm, setEditForm] = useState({ role: 'STAFF' as 'STAFF' | 'MANAGER', locationIds: [] as string[], grantedPermissions: [] as string[] });
  const [activity, setActivity] = useState<{ member: Member; data: { audit: Array<{ id: string; action: string; createdAt: string }>; commands: Array<{ id: string; action: string; status: string; createdAt: string; device: { name: string } }> } } | null>(null);
  const [transfer, setTransfer] = useState<Member | null>(null);
  const [password, setPassword] = useState('');
  const [revoke, setRevoke] = useState<Member | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setMsg({ ok: true, text: ok });
      inv('members', 'invitations');
      return true;
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
      return false;
    }
  };
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  if (org?.type === 'PERSONAL') {
    return <Screen><Header title="Team" back={() => router.back()} /><Card><EmptyState icon="people-outline" title="Personal space" message="Personal spaces don’t have staff. Create a business organization to invite people." action={<Button title="Create organization" onPress={() => router.push('/(app)/settings/organizations')} />} /></Card></Screen>;
  }
  return (
    <Screen refreshing={members.isRefetching} onRefresh={() => members.refetch()}>
      <Header title="Team" subtitle="Roles are enforced by the server" back={() => router.back()} right={canManage ? <IconButton icon="person-add-outline" label="Invite" onPress={() => setInvite(true)} /> : undefined} />
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} title={msg.text} /> : null}
      <QueryView query={members}>
        {(list) => (
          <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
            {list.map((m) => (
              <ListItem
                key={m.id}
                icon={m.role === 'OWNER' ? 'star-outline' : m.role === 'MANAGER' ? 'briefcase-outline' : 'person-outline'}
                title={`${m.user.fullName}${m.status === 'REVOKED' ? ' (revoked)' : ''}`}
                subtitle={`${m.user.email} · ${titleCase(m.role)}${m.locations.length ? ` · ${m.locations.map((l) => l.name).join(', ')}` : m.role !== 'OWNER' ? ' · no locations' : ''}${m.grantedPermissions.length ? ` · +${m.grantedPermissions.length} perms` : ''}`}
                right={<Badge label={titleCase(m.role)} tone={m.role === 'OWNER' ? 'primary' : 'neutral'} />}
                onPress={m.editable && m.status === 'ACTIVE' ? () => { setEditing(m); setEditForm({ role: m.role === 'MANAGER' ? 'MANAGER' : 'STAFF', locationIds: m.locations.map((l) => l.id), grantedPermissions: m.grantedPermissions }); } : canAudit ? async () => setActivity({ member: m, data: await get(`/organizations/members/${m.id}/activity`) }) : undefined}
              />
            ))}
          </Card>
        )}
      </QueryView>
      {canManage && invites.data?.length ? (
        <Section title="Pending invitations">
          <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
            {invites.data.map((i) => <ListItem key={i.id} icon="mail-outline" title={i.email} subtitle={`${titleCase(i.role)} · expires ${formatDate(i.expiresAt)}`} right={<Button title="Revoke" compact kind="ghost" onPress={() => act(() => del(`/organizations/invitations/${i.id}`), 'Invitation revoked')} />} />)}
          </Card>
        </Section>
      ) : null}

      <BottomSheet visible={invite} onClose={() => setInvite(false)} title="Invite a team member">
        <Input label="Email" value={form.email} onChangeText={(email) => setForm({ ...form, email })} keyboardType="email-address" autoCapitalize="none" />
        <Text variant="caption" style={{ fontWeight: '600' }}>Role</Text>
        <Row gap={8}>
          {(org?.role === 'OWNER' ? ['MANAGER', 'STAFF'] : ['STAFF']).map((r) => <Chip key={r} label={titleCase(r)} selected={form.role === r} onPress={() => setForm({ ...form, role: r as 'STAFF' })} />)}
        </Row>
        <Text variant="caption" style={{ fontWeight: '600' }}>Locations they can access</Text>
        <Row gap={8} style={{ flexWrap: 'wrap' }}>{locations.data?.map((l) => <Chip key={l.id} label={l.name} selected={form.locationIds.includes(l.id)} onPress={() => setForm({ ...form, locationIds: toggle(form.locationIds, l.id) })} />)}</Row>
        <Text variant="caption" muted>Managers and staff only see devices in their locations (and the locations inside them).</Text>
        <Button title="Send invitation" disabled={!form.email} onPress={async () => { if (await act(() => post('/organizations/members/invite', form), `Invitation created for ${form.email}. They accept it in the app after signing in.`)) setInvite(false); }} />
      </BottomSheet>

      <BottomSheet visible={!!editing} onClose={() => setEditing(null)} title={editing?.user.fullName ?? ''}>
        {org?.role === 'OWNER' ? (
          <>
            <Text variant="caption" style={{ fontWeight: '600' }}>Role</Text>
            <Row gap={8}>{(['MANAGER', 'STAFF'] as const).map((r) => <Chip key={r} label={titleCase(r)} selected={editForm.role === r} onPress={() => setEditForm({ ...editForm, role: r })} />)}</Row>
          </>
        ) : null}
        <Text variant="caption" style={{ fontWeight: '600' }}>Locations</Text>
        <Row gap={8} style={{ flexWrap: 'wrap' }}>{locations.data?.map((l) => <Chip key={l.id} label={l.name} selected={editForm.locationIds.includes(l.id)} onPress={() => setEditForm({ ...editForm, locationIds: toggle(editForm.locationIds, l.id) })} />)}</Row>
        {editForm.role === 'STAFF' ? (
          <>
            <Text variant="caption" style={{ fontWeight: '600' }}>Extra permissions</Text>
            {STAFF_GRANTABLE_PERMISSIONS.map((p) => <SwitchRow key={p} label={titleCase(p.replace('.', ' '))} value={editForm.grantedPermissions.includes(p)} onValueChange={() => setEditForm({ ...editForm, grantedPermissions: toggle(editForm.grantedPermissions, p) })} />)}
          </>
        ) : null}
        <Button title="Save" onPress={async () => { if (editing && (await act(() => patch(`/organizations/members/${editing.id}`, editForm), 'Member updated'))) setEditing(null); }} />
        {canAudit && editing ? <Button title="View activity" kind="secondary" onPress={async () => { const m = editing; setEditing(null); setActivity({ member: m, data: await get(`/organizations/members/${m.id}/activity`) }); }} /> : null}
        {canTransfer && editing ? <Button title="Make owner…" kind="secondary" onPress={() => { setTransfer(editing); setEditing(null); }} /> : null}
        <Button title="Revoke access" kind="danger" onPress={() => { setRevoke(editing); setEditing(null); }} />
      </BottomSheet>

      <BottomSheet visible={!!activity} onClose={() => setActivity(null)} title={`Activity · ${activity?.member.user.fullName ?? ''}`}>
        {activity?.data.commands.map((c) => <Text key={c.id} variant="caption">{formatDateTime(c.createdAt)} · {c.device.name}: {c.action} → {titleCase(c.status)}</Text>)}
        {activity?.data.audit.map((a) => <Text key={a.id} variant="caption" muted>{formatDateTime(a.createdAt)} · {a.action}</Text>)}
        {activity && !activity.data.audit.length && !activity.data.commands.length ? <Text variant="caption" muted>No activity recorded.</Text> : null}
      </BottomSheet>

      <BottomSheet visible={!!transfer} onClose={() => setTransfer(null)} title="Transfer ownership">
        <Banner tone="warning" title={`Make ${transfer?.user.fullName} the owner?`} message="They must accept the transfer. You will become a manager of all top-level locations." />
        <Input label="Confirm with your password" value={password} onChangeText={setPassword} secureTextEntry />
        <Button title="Request transfer" kind="danger" disabled={!password} onPress={async () => { if (transfer && (await act(() => post('/organizations/ownership-transfer', { memberId: transfer.id, password }), 'Transfer requested — waiting for acceptance'))) { setTransfer(null); setPassword(''); } }} />
      </BottomSheet>
      <ConfirmDialog visible={!!revoke} title="Revoke access?" message={`${revoke?.user.fullName} will immediately lose access to this organization.`} destructive confirmLabel="Revoke" onCancel={() => setRevoke(null)} onConfirm={async () => { if (revoke) await act(() => del(`/organizations/members/${revoke.id}`), 'Access revoked'); setRevoke(null); }} />
    </Screen>
  );
}
