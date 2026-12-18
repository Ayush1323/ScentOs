import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Banner, Button, Card, Chip, Header, QueryView, Row, Screen, SegmentedControl, Text } from '../../src/components/ui';
import { errorMessage, resolveApiBaseUrl } from '../../src/services/api';
import { useReport } from '../../src/features/queries';
import { useSession } from '../../src/stores/session';
import { useTheme } from '../../src/theme';
import { formatDateTime } from '../../src/utils/format';

const REPORTS = [
  { key: 'devices', label: 'Usage & uptime' },
  { key: 'locations', label: 'Locations' },
  { key: 'fragrance', label: 'Fragrance' },
  { key: 'schedules', label: 'Schedules' },
  { key: 'errors', label: 'Errors' },
  { key: 'maintenance', label: 'Maintenance' },
] as const;

export default function Reports() {
  const router = useRouter();
  const t = useTheme();
  const [report, setReport] = useState<(typeof REPORTS)[number]['key']>('devices');
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const q = useReport(report, period);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const exportAs = async (format: 'csv' | 'pdf') => {
    setBusy(format);
    setErr(null);
    try {
      const s = useSession.getState();
      const res = await fetch(`${resolveApiBaseUrl()}/analytics/export?report=${report}&format=${format}&period=${period}`, { headers: { authorization: `Bearer ${s.accessToken}`, 'x-organization-id': s.activeOrgId ?? '' } });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const file = new File(Paths.cache, `scentos-${report}-${period}.${format}`);
      if (file.exists) file.delete();
      file.create();
      file.write(new Uint8Array(await res.arrayBuffer()));
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: format === 'csv' ? 'text/csv' : 'application/pdf' });
      else setErr(`Saved to ${file.uri}`);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      <Header title="Reports" subtitle="Built only from recorded data" back={() => router.back()} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {REPORTS.map((r) => <Chip key={r.key} label={r.label} selected={report === r.key} onPress={() => setReport(r.key)} />)}
      </ScrollView>
      <SegmentedControl options={[{ value: 'daily', label: '24 hours' }, { value: 'weekly', label: '7 days' }, { value: 'monthly', label: '30 days' }]} value={period} onChange={setPeriod} />
      {err ? <Banner tone="danger" title={err} /> : null}
      <Row gap={8}>
        <Button title="Export CSV" icon="document-outline" kind="secondary" loading={busy === 'csv'} onPress={() => exportAs('csv')} style={{ flex: 1 }} />
        <Button title="Export PDF" icon="document-attach-outline" kind="secondary" loading={busy === 'pdf'} onPress={() => exportAs('pdf')} style={{ flex: 1 }} />
      </Row>
      <QueryView query={q} loadingLabel="Computing report…">
        {(r) => (
          <>
            <Text variant="heading">{r.title}</Text>
            <Text variant="caption" muted>{formatDateTime(r.range.from)} → {formatDateTime(r.range.to)}</Text>
            {r.rows.length ? (
              <ScrollView horizontal>
                <Card padded={false}>
                  <View style={{ flexDirection: 'row', backgroundColor: t.colors.surfaceAlt }}>
                    {r.columns.map((c) => <Text key={c} variant="caption" style={{ width: 110, padding: 8, fontWeight: '700' }}>{c}</Text>)}
                  </View>
                  {r.rows.map((row, i) => (
                    <View key={i} style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: t.colors.border }}>
                      {row.map((cell, j) => <Text key={j} variant="caption" style={{ width: 110, padding: 8 }}>{cell === null ? '—' : String(cell)}</Text>)}
                    </View>
                  ))}
                </Card>
              </ScrollView>
            ) : <Card><Text variant="caption" muted>No recorded data for this period.</Text></Card>}
            {r.notes.map((n) => <Text key={n} variant="caption" muted>{n}</Text>)}
          </>
        )}
      </QueryView>
    </Screen>
  );
}
