import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { PairSuccess } from '../../../src/components/PairSuccess';
import { Banner, BottomSheet, Button, Card, EmptyState, Header, Input, ListItem, QueryView, Screen, SimulatedTag, Text } from '../../../src/components/ui';
import { usePair } from '../../../src/features/pairing';
import { get } from '../../../src/services/api';

export default function NetworkDiscover() {
  const router = useRouter();
  const q = useQuery({ queryKey: ['discover-network'], queryFn: () => get<Array<{ serialNumber: string; model: string; simulated: boolean }>>('/devices/discover/network') });
  const { result, error, busy, pair } = usePair();
  const [selected, setSelected] = useState<string | null>(null);
  const [code, setCode] = useState('');
  if (result) return <Screen><Header title="Device added" /><PairSuccess result={result} /></Screen>;
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      <Header title="Find on network" subtitle="Devices online on the platform broker that are not registered yet" back={() => router.back()} />
      {error ? <Banner tone="danger" title={error.title} message={error.message} /> : null}
      <Text variant="caption" muted>Only SPP/1 devices and gateways connected to this server appear here. Having Wi-Fi does not mean a machine exposes a controllable API.</Text>
      <QueryView query={q}>
        {(list) => list.length ? (
          <Card padded={false} style={{ paddingHorizontal: 16 }}>
            {list.map((d) => <ListItem key={d.serialNumber} icon="radio-outline" title={d.serialNumber} subtitle={d.model} right={d.simulated ? <SimulatedTag /> : undefined} onPress={() => setSelected(d.serialNumber)} />)}
          </Card>
        ) : (
          <Card><EmptyState icon="wifi-outline" title="Nothing found" message="No unregistered devices are online. Check the device is powered and connected, then pull to refresh." action={<Button title="Scan again" kind="secondary" icon="refresh" onPress={() => q.refetch()} />} /></Card>
        )}
      </QueryView>
      <BottomSheet visible={!!selected} onClose={() => setSelected(null)} title={`Pair ${selected ?? ''}`}>
        <Input label="Claim code" autoCapitalize="characters" maxLength={8} value={code} onChangeText={setCode} hint="Printed on the device label (or shown in the simulator panel)" />
        <Button title="Pair device" loading={busy} disabled={code.length !== 8} onPress={() => pair({ serialNumber: selected, claimCode: code })} />
      </BottomSheet>
    </Screen>
  );
}
