import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Banner, Button, Chip, Header, Input, QueryView, Row, Screen, Section, Text } from '../../../../src/components/ui';
import { errorMessage, patch } from '../../../../src/services/api';
import { useDevice, useFragranceTypes, useInvalidate, useLocations } from '../../../../src/features/queries';

export default function EditDevice() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const device = useDevice(id);
  const locations = useLocations();
  const fragrances = useFragranceTypes();
  const inv = useInvalidate();
  const [form, setForm] = useState({ name: '', locationId: null as string | null, fragranceTypeId: null as string | null, notes: '', purchaseDate: '', warrantyUntil: '' });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const d = device.data;
    if (d) setForm({ name: d.name, locationId: d.location?.id ?? null, fragranceTypeId: d.fragrance?.id ?? null, notes: d.notes ?? '', purchaseDate: d.purchaseDate?.slice(0, 10) ?? '', warrantyUntil: d.warrantyUntil?.slice(0, 10) ?? '' });
  }, [device.data]);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await patch(`/devices/${id}`, { ...form, notes: form.notes || null, purchaseDate: form.purchaseDate || null, warrantyUntil: form.warrantyUntil || null });
      inv('device', 'devices', 'overview');
      router.back();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Screen edges={['top', 'bottom']} footer={<Button title="Save changes" onPress={save} loading={saving} />}>
      <QueryView query={device}>
        {() => (
          <>
            <Header title="Edit device" back={() => router.back()} />
            {error ? <Banner tone="danger" title="Couldn’t save" message={error} /> : null}
            <Input label="Name" value={form.name} onChangeText={(name) => setForm({ ...form, name })} maxLength={80} />
            <Section title="Location">
              <Row gap={8} style={{ flexWrap: 'wrap' }}>
                {locations.data?.map((l) => (
                  <Chip key={l.id} label={l.name} selected={form.locationId === l.id} onPress={() => setForm({ ...form, locationId: l.id })} />
                ))}
              </Row>
            </Section>
            <Section title="Fragrance">
              <Row gap={8} style={{ flexWrap: 'wrap' }}>
                <Chip label="None" selected={!form.fragranceTypeId} onPress={() => setForm({ ...form, fragranceTypeId: null })} />
                {fragrances.data?.map((f) => (
                  <Chip key={f.id} label={f.name} selected={form.fragranceTypeId === f.id} onPress={() => setForm({ ...form, fragranceTypeId: f.id })} />
                ))}
              </Row>
            </Section>
            <Input label="Purchase date" placeholder="YYYY-MM-DD" value={form.purchaseDate} onChangeText={(purchaseDate) => setForm({ ...form, purchaseDate })} />
            <Input label="Warranty until" placeholder="YYYY-MM-DD" value={form.warrantyUntil} onChangeText={(warrantyUntil) => setForm({ ...form, warrantyUntil })} />
            <Input label="Notes" value={form.notes} onChangeText={(notes) => setForm({ ...form, notes })} multiline style={{ minHeight: 90, textAlignVertical: 'top' }} />
            <Text variant="caption" muted>Changes are recorded in the activity log.</Text>
          </>
        )}
      </QueryView>
    </Screen>
  );
}
