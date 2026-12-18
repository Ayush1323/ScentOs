import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Permission } from '@scent/shared-types';
import { Banner, BottomSheet, Button, Card, Chip, EmptyState, Header, IconButton, Input, ListItem, QueryView, Row, Screen, Text } from '../../../src/components/ui';
import { errorMessage, post } from '../../../src/services/api';
import { useInvalidate, useLocations } from '../../../src/features/queries';
import { useCan } from '../../../src/stores/session';
import { useTheme } from '../../../src/theme';
import type { Location } from '../../../src/types/api';
import { titleCase } from '../../../src/utils/format';

const TYPES = ['BRANCH', 'BUILDING', 'FLOOR', 'ROOM', 'AREA'] as const;
const ICON = { BRANCH: 'business-outline', BUILDING: 'home-outline', FLOOR: 'layers-outline', ROOM: 'cube-outline', AREA: 'location-outline' } as const;

export default function Locations() {
  const router = useRouter();
  const t = useTheme();
  const q = useLocations();
  const inv = useInvalidate();
  const canManage = useCan(Permission.LOCATIONS_MANAGE);
  const [sheet, setSheet] = useState(false);
  const [form, setForm] = useState({ name: '', type: 'BRANCH' as (typeof TYPES)[number], parentId: null as string | null, address: '', timezone: '' });
  const [err, setErr] = useState<string | null>(null);
  const create = async () => {
    try {
      await post('/locations', { ...form, address: form.address || null, timezone: form.timezone || null });
      inv('locations');
      setSheet(false);
      setForm({ ...form, name: '' });
    } catch (e) {
      setErr(errorMessage(e));
    }
  };
  const renderTree = (all: Location[], parentId: string | null, depth: number): React.ReactNode[] =>
    all.filter((l) => l.parentId === parentId).flatMap((l) => [
      <View key={l.id} style={{ paddingLeft: depth * 18 }}>
        <ListItem icon={ICON[l.type as keyof typeof ICON] ?? 'location-outline'} title={l.name} subtitle={`${titleCase(l.type)} · ${l.onlineCount}/${l.deviceCount} online${l.groupCount ? ` · ${l.groupCount} groups` : ''}`} onPress={() => router.push(`/(app)/locations/${l.id}`)} />
      </View>,
      ...renderTree(all, l.id, depth + 1),
    ]);
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      <Header title="Locations" subtitle="Branches, buildings, floors and rooms" back={() => router.back()} right={canManage ? <IconButton icon="add-circle" label="Add location" onPress={() => setSheet(true)} /> : undefined} />
      <QueryView query={q}>
        {(locs) => locs.length ? <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>{renderTree(locs, null, 0)}</Card> : <Card><EmptyState icon="business-outline" title="No locations" message="Add your branches and rooms to organise devices, staff access and reports." action={canManage ? <Button title="Add location" onPress={() => setSheet(true)} /> : undefined} /></Card>}
      </QueryView>
      <BottomSheet visible={sheet} onClose={() => setSheet(false)} title="Add location">
        {err ? <Banner tone="danger" title={err} /> : null}
        <Input label="Name" value={form.name} onChangeText={(name) => setForm({ ...form, name })} />
        <Text variant="caption" style={{ fontWeight: '600' }}>Type</Text>
        <Row gap={8} style={{ flexWrap: 'wrap' }}>{TYPES.map((ty) => <Chip key={ty} label={titleCase(ty)} selected={form.type === ty} onPress={() => setForm({ ...form, type: ty })} />)}</Row>
        <Text variant="caption" style={{ fontWeight: '600' }}>Inside</Text>
        <Row gap={8} style={{ flexWrap: 'wrap' }}>
          <Chip label="Top level" selected={!form.parentId} onPress={() => setForm({ ...form, parentId: null })} />
          {q.data?.map((l) => <Chip key={l.id} label={l.name} selected={form.parentId === l.id} onPress={() => setForm({ ...form, parentId: l.id })} />)}
        </Row>
        <Input label="Address (optional)" value={form.address} onChangeText={(address) => setForm({ ...form, address })} />
        <Input label="Timezone (optional)" placeholder="e.g. Asia/Kolkata" value={form.timezone} onChangeText={(timezone) => setForm({ ...form, timezone })} autoCapitalize="none" />
        <Button title="Add location" onPress={create} disabled={!form.name} />
      </BottomSheet>
    </Screen>
  );
}
