import { useRouter } from 'expo-router';
import { useState } from 'react';
import { registerDeviceSchema } from '@scent/validation';
import { PairSuccess } from '../../../src/components/PairSuccess';
import { Badge, Banner, Button, Chip, Header, Input, Row, Screen, Section, Text } from '../../../src/components/ui';
import { usePair } from '../../../src/features/pairing';
import { useLocations, useModels } from '../../../src/features/queries';
import { useActiveOrg } from '../../../src/stores/session';
import { titleCase } from '../../../src/utils/format';

export default function ManualPair() {
  const router = useRouter();
  const org = useActiveOrg();
  const locations = useLocations();
  const models = useModels();
  const { result, error, busy, pair } = usePair();
  const [form, setForm] = useState({ serialNumber: '', claimCode: '', name: '', locationId: null as string | null, modelCode: null as string | null });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const needsLocation = !!org?.locationIds.length && org.role !== 'OWNER';

  const submit = async () => {
    const parsed = registerDeviceSchema.safeParse({ serialNumber: form.serialNumber, claimCode: form.claimCode, name: form.name || undefined, locationId: form.locationId ?? undefined, ...(form.modelCode ? { modelCode: form.modelCode, manufacturerCode: models.data?.find((m) => m.code === form.modelCode)?.manufacturer.code } : {}) });
    if (!parsed.success) {
      setFieldErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setFieldErrors({});
    await pair(parsed.data);
  };

  if (result) return <Screen><Header title="Device added" /><PairSuccess result={result} /></Screen>;
  return (
    <Screen edges={['top', 'bottom']} footer={<Button title="Pair device" onPress={submit} loading={busy} />}>
      <Header title="Enter serial number" subtitle="Both are printed on the device label" back={() => router.back()} />
      {error ? <Banner tone="danger" title={error.title} message={error.message} /> : null}
      <Input label="Serial number" autoCapitalize="characters" autoCorrect={false} value={form.serialNumber} onChangeText={(serialNumber) => setForm({ ...form, serialNumber: serialNumber.trim() })} error={fieldErrors.serialNumber} />
      <Input label="Claim code" autoCapitalize="characters" autoCorrect={false} maxLength={8} value={form.claimCode} onChangeText={(claimCode) => setForm({ ...form, claimCode })} error={fieldErrors.claimCode} hint="8 characters — proves you own the device" />
      <Input label="Name (optional)" value={form.name} onChangeText={(name) => setForm({ ...form, name })} placeholder="e.g. Lobby diffuser" />
      <Section title={needsLocation ? 'Location (required for your role)' : 'Location'}>
        <Row gap={8} style={{ flexWrap: 'wrap' }}>
          {!needsLocation ? <Chip label="None" selected={!form.locationId} onPress={() => setForm({ ...form, locationId: null })} /> : null}
          {locations.data?.map((l) => <Chip key={l.id} label={l.name} selected={form.locationId === l.id} onPress={() => setForm({ ...form, locationId: l.id })} />)}
        </Row>
        {fieldErrors.locationId ? <Text variant="caption" color="danger">{fieldErrors.locationId}</Text> : null}
      </Section>
      <Section title="Model (optional check)">
        <Row gap={8} style={{ flexWrap: 'wrap' }}>
          <Chip label="Detect automatically" selected={!form.modelCode} onPress={() => setForm({ ...form, modelCode: null })} />
          {models.data?.filter((m) => m.code !== 'SIM-GATEWAY').map((m) => <Chip key={m.id} label={m.name.split(' (')[0]} selected={form.modelCode === m.code} onPress={() => setForm({ ...form, modelCode: m.code })} />)}
        </Row>
        {form.modelCode ? <Badge label={titleCase(models.data?.find((m) => m.code === form.modelCode)?.verificationStatus ?? '')} tone="neutral" /> : null}
      </Section>
    </Screen>
  );
}
