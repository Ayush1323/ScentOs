import { useRouter } from 'expo-router';
import { Card, EmptyState, Header, ListItem, QueryView, Screen } from '../../src/components/ui';
import { useAudit } from '../../src/features/queries';
import { useTheme } from '../../src/theme';
import { formatDateTime } from '../../src/utils/format';

export default function ActivityLog() {
  const router = useRouter();
  const t = useTheme();
  const q = useAudit();
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      <Header title="Activity log" subtitle="Audit history for this organization" back={() => router.back()} />
      <QueryView query={q}>
        {(d) => d.items.length ? (
          <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
            {d.items.map((a) => <ListItem key={a.id} icon="document-text-outline" title={a.action} subtitle={`${a.actor?.fullName ?? 'System'} · ${a.entityType} · ${formatDateTime(a.createdAt)}`} />)}
          </Card>
        ) : <Card><EmptyState icon="document-text-outline" title="No activity yet" /></Card>}
      </QueryView>
    </Screen>
  );
}
