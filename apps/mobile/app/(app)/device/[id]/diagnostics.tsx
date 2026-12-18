import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Permission } from '@scent/shared-types';
import { SimulatorNotice } from '../../../../src/components/domain';
import { Badge, Banner, BottomSheet, Button, Card, Chip, Header, Icon, Input, KeyValue, QueryView, Row, Screen, Section, Text } from '../../../../src/components/ui';
import { errorMessage, post } from '../../../../src/services/api';
import { useDiagnostics, useInvalidate, useTroubleshooting } from '../../../../src/features/queries';
import { useCan } from '../../../../src/stores/session';
import { useTheme } from '../../../../src/theme';
import { formatDate, formatDateTime, severityTone, titleCase } from '../../../../src/utils/format';

export default function Diagnostics() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const t = useTheme();
  const diag = useDiagnostics(id);
  const ts = useTroubleshooting(id);
  const inv = useInvalidate();
  const canReport = useCan(Permission.SUPPORT_REPORT);
  const [report, setReport] = useState(false);
  const [form, setForm] = useState({ subject: '', description: '', severity: 'WARNING' });
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async () => {
    try {
      await post('/support-requests', { ...form, deviceId: id });
      setResult({ ok: true, text: 'Problem reported. Managers have been notified.' });
      setReport(false);
      inv('support');
    } catch (e) {
      setResult({ ok: false, text: errorMessage(e) });
    }
  };
  return (
    <Screen refreshing={diag.isRefetching} onRefresh={() => { void diag.refetch(); void ts.refetch(); }}>
      <Header title="Diagnostics" subtitle="Live connectivity checks" back={() => router.back()} />
      {result ? <Banner tone={result.ok ? 'success' : 'danger'} title={result.text} /> : null}
      <QueryView query={diag} loadingLabel="Running checks…">
        {(d) => (
          <>
            {d.simulated ? <SimulatorNotice /> : null}
            <Card>
              {d.checks.map((c) => (
                <Row key={c.name} align="flex-start" gap={t.spacing.sm}>
                  <Icon name={c.ok ? 'checkmark-circle' : 'close-circle'} size={18} color={c.ok ? t.colors.success : t.colors.danger} />
                  <Text variant="caption" style={{ flex: 1 }}>{c.name}</Text>
                  <Text variant="caption" muted>{c.detail ?? (c.ok ? 'OK' : 'Failed')}</Text>
                </Row>
              ))}
              <KeyValue label="Adapter" value={`${d.adapter.id} v${d.adapter.version}`} mono />
              <KeyValue label="Integration status" value={titleCase(d.adapter.verificationStatus)} />
              <KeyValue label="Collected" value={formatDateTime(d.collectedAt)} />
            </Card>
            <Button title="Run checks again" kind="secondary" icon="refresh" onPress={() => diag.refetch()} />
          </>
        )}
      </QueryView>
      <QueryView query={ts}>
        {(x) => (
          <>
            {x.activeFault ? (
              <Card style={{ borderColor: t.colors.danger }}>
                <Badge label={`Active fault ${x.activeFault.code}`} tone="danger" />
                <Text variant="heading">{x.activeFault.title}</Text>
                {x.activeFault.troubleshooting.map((s, i) => <Text key={s} variant="caption">{`${i + 1}. ${s}`}</Text>)}
              </Card>
            ) : null}
            <Section title="General checks">
              <Card>{x.generalSteps.map((s, i) => <Text key={s} variant="caption">{`${i + 1}. ${s}`}</Text>)}</Card>
            </Section>
            {x.faultTable.length ? (
              <Section title="Fault codes for this model">
                {x.faultTable.map((f) => (
                  <Card key={f.code} style={{ gap: 6 }}>
                    <Row justify="space-between"><Text variant="bodyStrong">{f.code} · {f.title}</Text><Badge label={titleCase(f.severity)} tone={severityTone(f.severity)} /></Row>
                    <Text variant="caption" muted>{f.troubleshooting.join(' ')}</Text>
                  </Card>
                ))}
              </Section>
            ) : null}
            <Section title="Warranty & firmware">
              <Card>
                <KeyValue label="Purchased" value={formatDate(x.warranty.purchaseDate)} />
                <KeyValue label="Warranty" value={x.warranty.inWarranty == null ? 'Not recorded' : x.warranty.inWarranty ? `Active until ${formatDate(x.warranty.warrantyUntil)}` : `Expired ${formatDate(x.warranty.warrantyUntil)}`} />
                <KeyValue label="Last service" value={x.lastService ? `${titleCase(x.lastService.type)} · ${formatDate(x.lastService.performedAt)}` : 'None recorded'} />
                <KeyValue label="Firmware" value={x.firmware.version ?? 'Not reported'} />
                <Text variant="caption" muted>{x.firmware.note}</Text>
              </Card>
            </Section>
          </>
        )}
      </QueryView>
      {canReport ? <Button title="Report a problem" icon="flag-outline" kind="secondary" onPress={() => setReport(true)} /> : null}
      <BottomSheet visible={report} onClose={() => setReport(false)} title="Report a problem">
        <Input label="Subject" value={form.subject} onChangeText={(subject) => setForm({ ...form, subject })} />
        <Input label="What happened?" value={form.description} onChangeText={(description) => setForm({ ...form, description })} multiline style={{ minHeight: 90, textAlignVertical: 'top' }} />
        <Row gap={8}>{['INFO', 'WARNING', 'CRITICAL'].map((s) => <Chip key={s} label={titleCase(s)} selected={form.severity === s} onPress={() => setForm({ ...form, severity: s })} />)}</Row>
        <Button title="Send report" onPress={submit} disabled={form.subject.length < 3 || form.description.length < 3} />
      </BottomSheet>
    </Screen>
  );
}
