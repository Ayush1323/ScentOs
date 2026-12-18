import { useQuery } from '@tanstack/react-query';
import { get } from '../services/api';
import { formatDateTime } from '../utils/format';
import { Badge, Button, Card, Text } from './ui';

/**
 * DEVELOPMENT ONLY. No email/OTP provider is configured locally, so verification and reset
 * codes go to the API's dev mailbox. This panel is hidden in production builds (__DEV__ false)
 * and the endpoint itself returns 404 unless DEV_MAILBOX_ENABLED=true.
 */
export function DevMailbox({ email }: { email: string }) {
  const q = useQuery({
    queryKey: ['dev-mailbox', email],
    queryFn: () => get<{ messages: Array<{ id: string; subject: string; body: string; createdAt: string }> }>(`/dev/mailbox?email=${encodeURIComponent(email)}`, { auth: false, org: false }),
    enabled: __DEV__ && !!email,
    retry: false,
  });
  if (!__DEV__ || !email) return null;
  return (
    <Card style={{ borderStyle: 'dashed' }}>
      <Badge label="DEVELOPMENT MAILBOX" tone="warning" icon="construct-outline" />
      <Text variant="caption" muted>
        No email provider is configured in local development. Messages that would be emailed appear here.
      </Text>
      {q.error ? <Text variant="caption" muted>Dev mailbox is disabled on this server.</Text> : null}
      {q.data?.messages.slice(0, 3).map((m) => (
        <Card key={m.id} style={{ padding: 10 }}>
          <Text variant="bodyStrong">{m.subject}</Text>
          <Text variant="caption" selectable>{m.body}</Text>
          <Text variant="caption" muted>{formatDateTime(m.createdAt)}</Text>
        </Card>
      ))}
      <Button title="Refresh mailbox" kind="ghost" compact icon="refresh" onPress={() => q.refetch()} />
    </Card>
  );
}
