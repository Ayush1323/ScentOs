import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Badge, Button, Card, EmptyState, Header, QueryView, Row, Screen, SegmentedControl, StatusDot, Text } from '../../../src/components/ui';
import { patch, post, useInvalidate, useNotifications } from '../../../src/features/queries';
import { useTheme } from '../../../src/theme';
import { severityTone, timeAgo, titleCase } from '../../../src/utils/format';

export default function Alerts() {
  const router = useRouter();
  const t = useTheme();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const q = useNotifications(filter === 'unread');
  const inv = useInvalidate();
  const markAll = async () => {
    await post('/notifications/read-all');
    inv('notifications');
  };
  const open = async (id: string, deviceId?: unknown, read?: boolean) => {
    if (!read) await patch(`/notifications/${id}/read`).catch(() => undefined);
    inv('notifications');
    if (typeof deviceId === 'string') router.push(`/(app)/device/${deviceId}`);
  };
  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      <Header title="Alerts" subtitle={q.data ? `${q.data.unreadCount} unread` : undefined} right={q.data?.unreadCount ? <Button title="Mark all read" kind="ghost" compact onPress={markAll} /> : undefined} />
      <SegmentedControl options={[{ value: 'all', label: 'All' }, { value: 'unread', label: 'Unread' }]} value={filter} onChange={setFilter} />
      <Text variant="caption" muted>
        Alerts arrive in-app and as local notifications while ScentOS is running. Remote push is not configured on this server.
      </Text>
      <QueryView query={q}>
        {(d) =>
          d.items.length ? (
            <>
              {d.items.map((n) => (
                <Card key={n.id} onPress={() => open(n.id, n.data?.deviceId, !!n.readAt)} style={{ gap: 6, opacity: n.readAt ? 0.75 : 1 }}>
                  <Row justify="space-between">
                    <Row gap={8} style={{ flex: 1 }}>
                      {!n.readAt ? <StatusDot tone="primary" /> : null}
                      <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={2}>{n.title}</Text>
                    </Row>
                    <Badge label={titleCase(n.severity)} tone={severityTone(n.severity)} />
                  </Row>
                  <Text variant="caption">{n.body}</Text>
                  <Row justify="space-between">
                    <Text variant="caption" muted>{titleCase(n.type)} · {timeAgo(n.createdAt)}</Text>
                    {n.data?.simulated ? <Badge label="SIMULATED" tone="simulated" /> : <View />}
                  </Row>
                  {n.readAt ? (
                    <Button title="Mark unread" kind="ghost" compact onPress={async () => { await patch(`/notifications/${n.id}/unread`); inv('notifications'); }} style={{ alignSelf: 'flex-start', marginLeft: -t.spacing.md }} />
                  ) : null}
                </Card>
              ))}
            </>
          ) : (
            <Card>
              <EmptyState icon="notifications-off-outline" title={filter === 'unread' ? 'All caught up' : 'No alerts yet'} message="Offline devices, faults, low fragrance, maintenance and schedule problems appear here." />
            </Card>
          )
        }
      </QueryView>
    </Screen>
  );
}
