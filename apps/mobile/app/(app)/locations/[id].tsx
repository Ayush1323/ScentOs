import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Permission } from '@scent/shared-types';
import { Banner, BottomSheet, Button, Card, ConfirmDialog, Header, IconButton, Input, ListItem, QueryView, Row, Screen, Section, SimulatedTag, Stat, Text } from '../../../src/components/ui';
import { del, errorMessage, patch } from '../../../src/services/api';
import { useInvalidate, useLocation } from '../../../src/features/queries';
import { useCan } from '../../../src/stores/session';
import { useTheme } from '../../../src/theme';
import { connectionTone, formatDateTime, titleCase } from '../../../src/utils/format';

export default function LocationDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const t = useTheme();
  const q = useLocation(id);
  const inv = useInvalidate();
  const canManage = useCan(Permission.LOCATIONS_MANAGE);
  const [edit, setEdit] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [form, setForm] = useState({ name: '', address: '', timezone: '' });
  const [err, setErr] = useState<string | null>(null);
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      <QueryView query={q}>
        {(l) => (
          <>
            <Header title={l.name} subtitle={`${titleCase(l.type)}${l.address ? ` · ${l.address}` : ''}${l.timezone ? ` · ${l.timezone}` : ''}`} back={() => router.back()} right={canManage ? <IconButton icon="create-outline" label="Edit" onPress={() => { setForm({ name: l.name, address: l.address ?? '', timezone: l.timezone ?? '' }); setEdit(true); }} /> : undefined} />
            {err ? <Banner tone="danger" title={err} /> : null}
            <Row gap={t.spacing.sm}>
              <Stat label="Devices" value={l.summary.total} />
              <Stat label="Online" value={l.summary.online} tone="success" />
              <Stat label="Errors" value={l.summary.errors} tone={l.summary.errors ? 'danger' : undefined} />
            </Row>
            {l.children.length ? (
              <Section title="Inside this location">
                <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>{l.children.map((c) => <ListItem key={c.id} icon="location-outline" title={c.name} subtitle={titleCase(c.type)} onPress={() => router.push(`/(app)/locations/${c.id}`)} />)}</Card>
              </Section>
            ) : null}
            <Section title="Devices (including sub-locations)">
              <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
                {l.devices.length ? l.devices.map((d) => <ListItem key={d.id} icon="hardware-chip-outline" tone={d.errorCode ? t.colors.danger : connectionTone(d.connectionState) === 'success' ? t.colors.success : t.colors.textMuted} title={d.name} subtitle={`${titleCase(d.connectionState)}${d.errorCode ? ` · fault ${d.errorCode}` : ''}${d.state?.power ? ' · running' : ''}`} right={d.simulated ? <SimulatedTag /> : undefined} onPress={() => router.push(`/(app)/device/${d.id}`)} />) : <Text variant="caption" muted style={{ paddingVertical: 12 }}>No devices here yet.</Text>}
              </Card>
            </Section>
            {l.groups.length ? <Section title="Groups"><Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>{l.groups.map((g) => <ListItem key={g.id} icon="albums-outline" title={g.name} onPress={() => router.push(`/(app)/groups/${g.id}`)} />)}</Card></Section> : null}
            <Section title="Location schedules">
              <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
                {l.schedules.length ? l.schedules.map((s) => <ListItem key={s.id} icon="calendar-outline" title={s.name} onPress={() => router.push(`/(app)/schedule/${s.id}`)} />) : <ListItem icon="add" title="Add a location schedule" onPress={() => router.push('/(app)/schedule/new')} />}
              </Card>
            </Section>
            <Section title="Recent activity">
              <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
                {l.activity.length ? l.activity.map((a) => <ListItem key={a.id} icon="pulse-outline" title={a.device.name} subtitle={`${a.errorCode ? `Fault ${a.errorCode}` : a.reason ?? a.connectionState} · ${formatDateTime(a.at)}`} />) : <Text variant="caption" muted style={{ paddingVertical: 12 }}>No activity yet.</Text>}
              </Card>
            </Section>
            {canManage ? <Button title="Delete location" kind="danger" icon="trash-outline" onPress={() => setConfirm(true)} /> : null}
            <BottomSheet visible={edit} onClose={() => setEdit(false)} title="Edit location">
              <Input label="Name" value={form.name} onChangeText={(name) => setForm({ ...form, name })} />
              <Input label="Address" value={form.address} onChangeText={(address) => setForm({ ...form, address })} />
              <Input label="Timezone" value={form.timezone} onChangeText={(timezone) => setForm({ ...form, timezone })} autoCapitalize="none" />
              <Button title="Save" onPress={async () => { try { await patch(`/locations/${id}`, { name: form.name, address: form.address || null, timezone: form.timezone || null }); inv('location', 'locations'); setEdit(false); } catch (e) { setErr(errorMessage(e)); setEdit(false); } }} />
            </BottomSheet>
            <ConfirmDialog visible={confirm} title="Delete location?" message="Only empty locations (no devices or sub-locations) can be deleted." destructive confirmLabel="Delete" onCancel={() => setConfirm(false)} onConfirm={async () => { setConfirm(false); try { await del(`/locations/${id}`); inv('locations'); router.back(); } catch (e) { setErr(errorMessage(e)); } }} />
          </>
        )}
      </QueryView>
    </Screen>
  );
}
