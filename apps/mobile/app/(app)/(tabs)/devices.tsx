import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView } from 'react-native';
import { Permission } from '@scent/shared-types';
import { DeviceCard, OfflineBanner } from '../../../src/components/domain';
import { Button, Card, Chip, EmptyState, Header, IconButton, Input, QueryView, Row, Screen, Text } from '../../../src/components/ui';
import { useDevices, useLocations } from '../../../src/features/queries';
import { useCan } from '../../../src/stores/session';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'online', label: 'Online', params: { connectionState: 'ONLINE' } },
  { key: 'offline', label: 'Offline', params: { connectionState: 'OFFLINE' } },
  { key: 'active', label: 'Active', params: { status: 'active' } },
  { key: 'inactive', label: 'Inactive', params: { status: 'inactive' } },
  { key: 'error', label: 'Errors', params: { status: 'error' } },
] as const;

export default function Devices() {
  const router = useRouter();
  const initial = useLocalSearchParams<{ connectionState?: string; status?: string }>();
  const initialFilter =
    FILTERS.find((f) => {
      if (!('params' in f)) return false;
      const p = f.params as Record<string, string | undefined>;
      return (!!p.connectionState && p.connectionState === initial.connectionState) || (!!p.status && p.status === initial.status);
    })?.key ?? 'all';
  const [filter, setFilter] = useState<string>(initialFilter);
  const [q, setQ] = useState('');
  const [locationId, setLocationId] = useState<string | undefined>();
  const [sort, setSort] = useState<'name' | 'recent' | 'lastSeen'>('name');
  const f = FILTERS.find((x) => x.key === filter);
  const devices = useDevices({ q: q.trim() || undefined, locationId, sort, ...('params' in f! ? (f!.params as Record<string, string>) : {}) });
  const locations = useLocations();
  const canManage = useCan(Permission.DEVICES_MANAGE);

  return (
    <Screen refreshing={devices.isRefetching} onRefresh={() => devices.refetch()}>
      <Header title="Devices" subtitle={devices.data ? `${devices.data.total} device${devices.data.total === 1 ? '' : 's'}` : undefined} right={canManage ? <IconButton icon="add-circle" label="Add device" onPress={() => router.push('/(app)/pair')} /> : undefined} />
      <OfflineBanner />
      <Input placeholder="Search by name or serial" value={q} onChangeText={setQ} autoCapitalize="none" accessibilityLabel="Search devices" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {FILTERS.map((x) => (
          <Chip key={x.key} label={x.label} selected={filter === x.key} onPress={() => setFilter(x.key)} />
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        <Chip label="All locations" icon="location-outline" selected={!locationId} onPress={() => setLocationId(undefined)} />
        {locations.data?.map((l) => (
          <Chip key={l.id} label={l.name} selected={locationId === l.id} onPress={() => setLocationId(l.id)} />
        ))}
      </ScrollView>
      <Row gap={8}>
        <Text variant="caption" muted>Sort</Text>
        {(['name', 'recent', 'lastSeen'] as const).map((s) => (
          <Chip key={s} label={s === 'name' ? 'Name' : s === 'recent' ? 'Newest' : 'Last seen'} selected={sort === s} onPress={() => setSort(s)} />
        ))}
      </Row>
      <QueryView query={devices}>
        {(d) =>
          d.items.length ? (
            <>{d.items.map((dev) => <DeviceCard key={dev.id} device={dev} onPress={() => router.push(`/(app)/device/${dev.id}`)} />)}</>
          ) : (
            <Card>
              <EmptyState
                icon="search-outline"
                title={q || filter !== 'all' || locationId ? 'No matching devices' : 'No devices yet'}
                message={q || filter !== 'all' || locationId ? 'Try a different search or filter.' : 'Pair a device to start managing it.'}
                action={canManage && !q && filter === 'all' ? <Button title="Add a device" icon="add" onPress={() => router.push('/(app)/pair')} /> : undefined}
              />
            </Card>
          )
        }
      </QueryView>
    </Screen>
  );
}
