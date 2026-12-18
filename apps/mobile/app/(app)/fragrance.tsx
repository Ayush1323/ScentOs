import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Permission } from '@scent/shared-types';
import { Banner, BottomSheet, Button, Card, EmptyState, Header, IconButton, Input, ListItem, QueryView, Screen, Section, SegmentedControl, Text } from '../../src/components/ui';
import { errorMessage, post } from '../../src/services/api';
import { useFragranceTypes, useInvalidate, useRefills } from '../../src/features/queries';
import { useCan } from '../../src/stores/session';
import { useTheme } from '../../src/theme';
import { formatDateTime } from '../../src/utils/format';

export default function Fragrance() {
  const router = useRouter();
  const t = useTheme();
  const types = useFragranceTypes();
  const refills = useRefills();
  const inv = useInvalidate();
  const canManage = useCan(Permission.FRAGRANCE_MANAGE);
  const [tab, setTab] = useState<'library' | 'refills'>('library');
  const [sheet, setSheet] = useState(false);
  const [form, setForm] = useState({ name: '', family: '', supplier: '' });
  const [err, setErr] = useState<string | null>(null);
  return (
    <Screen refreshing={types.isRefetching} onRefresh={() => { void types.refetch(); void refills.refetch(); }}>
      <Header title="Fragrances & refills" back={() => router.back()} right={canManage ? <IconButton icon="add-circle" label="Add fragrance" onPress={() => setSheet(true)} /> : undefined} />
      {err ? <Banner tone="danger" title={err} /> : null}
      <SegmentedControl options={[{ value: 'library', label: 'Library' }, { value: 'refills', label: 'Refill log' }]} value={tab} onChange={setTab} />
      {tab === 'library' ? (
        <QueryView query={types}>
          {(list) => list.length ? (
            <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
              {list.map((f) => <ListItem key={f.id} icon="flower-outline" title={f.name} subtitle={`${f.family ?? 'No family'}${f.supplier ? ` · ${f.supplier}` : ''} · ${f.deviceCount} devices · ${f.refillCount} refills`} />)}
            </Card>
          ) : <Card><EmptyState icon="flower-outline" title="No fragrances" message="Add the fragrances you use to assign them to devices and track refills." /></Card>}
        </QueryView>
      ) : (
        <QueryView query={refills}>
          {(list) => list.length ? (
            <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
              {list.map((r) => <ListItem key={r.id} icon="water-outline" title={`${r.device.name} · ${r.volumeMl} ml`} subtitle={`${formatDateTime(r.performedAt)}${r.fragrance ? ` · ${r.fragrance.name}` : ''}${r.cartridgeReplaced ? ' · new cartridge' : ''}${r.performedBy ? ` · ${r.performedBy.fullName}` : ''}`} onPress={() => router.push(`/(app)/device/${r.device.id}/fragrance`)} />)}
            </Card>
          ) : <Card><EmptyState icon="water-outline" title="No refills recorded" message="Record refills from a device’s Fragrance page." /></Card>}
        </QueryView>
      )}
      <Section title="About consumption">
        <Text variant="caption" muted>Liquid levels are shown only for devices with a real sensor (or a clearly marked simulated one). Consumption figures are estimates from operating time and the model’s published rate.</Text>
      </Section>
      <BottomSheet visible={sheet} onClose={() => setSheet(false)} title="Add fragrance">
        <Input label="Name" value={form.name} onChangeText={(name) => setForm({ ...form, name })} />
        <Input label="Family" placeholder="e.g. Woody, Citrus" value={form.family} onChangeText={(family) => setForm({ ...form, family })} />
        <Input label="Supplier" value={form.supplier} onChangeText={(supplier) => setForm({ ...form, supplier })} />
        <Button title="Add" disabled={!form.name} onPress={async () => { try { await post('/fragrance-types', { name: form.name, family: form.family || null, supplier: form.supplier || null }); inv('fragrance-types'); setSheet(false); setForm({ name: '', family: '', supplier: '' }); } catch (e) { setErr(errorMessage(e)); setSheet(false); } }} />
      </BottomSheet>
    </Screen>
  );
}
