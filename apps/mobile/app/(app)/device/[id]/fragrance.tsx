import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Permission } from '@scent/shared-types';
import { Badge, Banner, BottomSheet, Button, Card, Chip, Header, Input, KeyValue, ListItem, QueryView, Row, Screen, Section, SwitchRow, Text } from '../../../../src/components/ui';
import { errorMessage, post } from '../../../../src/services/api';
import { useDeviceFragrance, useFragranceTypes, useInvalidate } from '../../../../src/features/queries';
import { useCan } from '../../../../src/stores/session';
import { useTheme } from '../../../../src/theme';
import { formatDateTime, timeAgo } from '../../../../src/utils/format';

export default function DeviceFragrance() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const t = useTheme();
  const q = useDeviceFragrance(id);
  const types = useFragranceTypes();
  const inv = useInvalidate();
  const canRefill = useCan(Permission.REFILLS_RECORD);
  const canMaint = useCan(Permission.MAINTENANCE_RECORD);
  const [sheet, setSheet] = useState(false);
  const [form, setForm] = useState({ volumeMl: '', fragranceTypeId: null as string | null, cartridgeReplaced: false, notes: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async () => {
    try {
      await post('/refill-records', { deviceId: id, volumeMl: Number(form.volumeMl), fragranceTypeId: form.fragranceTypeId, cartridgeReplaced: form.cartridgeReplaced, notes: form.notes || null });
      setSheet(false);
      setMsg({ ok: true, text: 'Refill recorded' });
      inv('device', 'refills', 'maintenance-records');
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    }
  };
  const recordCleaning = async () => {
    try {
      await post('/maintenance-records', { deviceId: id, type: 'CLEANING' });
      setMsg({ ok: true, text: 'Cleaning recorded' });
      inv('device', 'maintenance-records', 'maintenance-plans');
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    }
  };
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      <Header title="Fragrance & refills" back={() => router.back()} />
      {msg ? <Banner tone={msg.ok ? 'success' : 'danger'} title={msg.text} /> : null}
      <QueryView query={q}>
        {(f) => (
          <>
            <Card>
              <Text variant="label" muted>Liquid level</Text>
              {f.liquidSensor.available ? (
                <>
                  <Row justify="space-between">
                    <Text variant="display">{f.liquidSensor.percent != null ? `${Math.round(f.liquidSensor.percent)}%` : '—'}</Text>
                    <Badge label={f.liquidSensor.readingSource === 'SIMULATED' ? 'SIMULATED READING' : 'MEASURED'} tone={f.liquidSensor.readingSource === 'SIMULATED' ? 'simulated' : 'success'} />
                  </Row>
                  <Text variant="caption" muted>{f.liquidSensor.at ? `Reported ${timeAgo(f.liquidSensor.at)} by the device sensor` : 'No reading yet'} · low below {f.liquidSensor.lowThresholdPercent}%</Text>
                </>
              ) : (
                <Text variant="caption">{f.liquidSensor.message}</Text>
              )}
            </Card>
            <Card>
              <Row justify="space-between"><Text variant="label" muted>Consumption since last refill</Text><Badge label="ESTIMATED" tone="warning" /></Row>
              {f.estimate ? (
                <>
                  <KeyValue label="Operating time" value={`${f.estimate.operatingHours} h`} />
                  <KeyValue label="Estimated used" value={f.estimate.consumedMl != null ? `${f.estimate.consumedMl} ml` : 'Unknown (no rate for this model)'} />
                  <KeyValue label="Estimated remaining" value={f.estimate.remainingMl != null ? `${f.estimate.remainingMl} ml` : '—'} />
                  {f.estimate.method ? <Text variant="caption" muted>Method: {f.estimate.method}. Not a measurement.</Text> : null}
                </>
              ) : (
                <Text variant="caption" muted>Record a refill to start estimating consumption.</Text>
              )}
            </Card>
            <Card>
              <KeyValue label="Fragrance" value={f.fragrance?.name ?? 'Not set'} />
              <KeyValue label="Cartridge" value={f.cartridge ? `${f.cartridge.capacityMl} ml · installed ${formatDateTime(f.cartridge.installedAt)}` : 'Not recorded'} />
            </Card>
            <Row gap={8}>
              {canRefill ? <Button title="Record refill" icon="water" onPress={() => setSheet(true)} style={{ flex: 1 }} /> : null}
              {canMaint ? <Button title="Record cleaning" icon="sparkles-outline" kind="secondary" onPress={recordCleaning} style={{ flex: 1 }} /> : null}
            </Row>
            <Section title="Refill history">
              <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
                {f.refills.length ? f.refills.map((r) => (
                  <ListItem key={r.id} icon="water-outline" title={`${r.volumeMl} ml${r.cartridgeReplaced ? ' · new cartridge' : ''}`} subtitle={`${formatDateTime(r.performedAt)}${r.fragrance ? ` · ${r.fragrance.name}` : ''}${r.performedBy ? ` · ${r.performedBy.fullName}` : ''}`} />
                )) : <Text variant="caption" muted style={{ paddingVertical: t.spacing.md }}>No refills recorded.</Text>}
              </Card>
            </Section>
          </>
        )}
      </QueryView>
      <BottomSheet visible={sheet} onClose={() => setSheet(false)} title="Record refill">
        <Input label="Volume (ml)" keyboardType="decimal-pad" value={form.volumeMl} onChangeText={(volumeMl) => setForm({ ...form, volumeMl })} />
        <Text variant="caption" style={{ fontWeight: '600' }}>Fragrance</Text>
        <Row gap={8} style={{ flexWrap: 'wrap' }}>
          {types.data?.map((ft) => <Chip key={ft.id} label={ft.name} selected={form.fragranceTypeId === ft.id} onPress={() => setForm({ ...form, fragranceTypeId: ft.id })} />)}
        </Row>
        <SwitchRow label="Cartridge replaced" value={form.cartridgeReplaced} onValueChange={(cartridgeReplaced) => setForm({ ...form, cartridgeReplaced })} />
        <Input label="Notes" value={form.notes} onChangeText={(notes) => setForm({ ...form, notes })} />
        <Button title="Save refill" onPress={submit} disabled={!(Number(form.volumeMl) > 0)} />
      </BottomSheet>
    </Screen>
  );
}
