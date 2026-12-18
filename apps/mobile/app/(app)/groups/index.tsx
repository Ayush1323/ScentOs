import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Permission } from '@scent/shared-types';
import { Badge, Banner, BottomSheet, Button, Card, Chip, EmptyState, Header, IconButton, Input, QueryView, Row, Screen, Text } from '../../../src/components/ui';
import { errorMessage, post } from '../../../src/services/api';
import { useGroups, useInvalidate, useLocations } from '../../../src/features/queries';
import { useCan } from '../../../src/stores/session';

export default function Groups() {
  const router = useRouter();
  const q = useGroups();
  const locations = useLocations();
  const inv = useInvalidate();
  const canManage = useCan(Permission.GROUPS_MANAGE);
  const [sheet, setSheet] = useState(false);
  const [form, setForm] = useState({ name: '', description: '', locationId: null as string | null });
  const [err, setErr] = useState<string | null>(null);
  const create = async () => {
    try {
      const g = await post<{ id: string }>('/device-groups', { ...form, description: form.description || null });
      inv('groups');
      setSheet(false);
      router.push(`/(app)/groups/${g.id}`);
    } catch (e) {
      setErr(errorMessage(e));
    }
  };
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      <Header title="Groups" subtitle="Control several devices together" back={() => router.back()} right={canManage ? <IconButton icon="add-circle" label="New group" onPress={() => setSheet(true)} /> : undefined} />
      <QueryView query={q}>
        {(groups) => groups.length ? (
          <>{groups.map((g) => (
            <Card key={g.id} onPress={() => router.push(`/(app)/groups/${g.id}`)}>
              <Row justify="space-between"><Text variant="heading">{g.name}</Text>{g.errors ? <Badge label={`${g.errors} fault`} tone="danger" /> : null}</Row>
              <Text variant="caption" muted>{g.location?.name ?? 'No location'} · {g.deviceCount} devices · {g.online} online · {g.active} active</Text>
            </Card>
          ))}</>
        ) : <Card><EmptyState icon="albums-outline" title="No groups" message="Group devices (e.g. “Lobby”, “All restrooms”) to control them and apply schedules at once." action={canManage ? <Button title="Create group" onPress={() => setSheet(true)} /> : undefined} /></Card>}
      </QueryView>
      <BottomSheet visible={sheet} onClose={() => setSheet(false)} title="New group">
        {err ? <Banner tone="danger" title={err} /> : null}
        <Input label="Name" value={form.name} onChangeText={(name) => setForm({ ...form, name })} />
        <Input label="Description" value={form.description} onChangeText={(description) => setForm({ ...form, description })} />
        <Text variant="caption" style={{ fontWeight: '600' }}>Location</Text>
        <Row gap={8} style={{ flexWrap: 'wrap' }}>
          <Chip label="None" selected={!form.locationId} onPress={() => setForm({ ...form, locationId: null })} />
          {locations.data?.map((l) => <Chip key={l.id} label={l.name} selected={form.locationId === l.id} onPress={() => setForm({ ...form, locationId: l.id })} />)}
        </Row>
        <Button title="Create group" onPress={create} disabled={!form.name} />
      </BottomSheet>
    </Screen>
  );
}
