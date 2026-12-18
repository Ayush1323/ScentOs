import { useRouter } from 'expo-router';
import type { PairResult } from '../features/pairing';
import { ConnectionBadge } from './domain';
import { Banner, Button, Card, Row, SimulatedTag, Text } from './ui';

export function PairSuccess({ result }: { result: PairResult }) {
  const router = useRouter();
  const online = result.connectionTest.state === 'ONLINE';
  return (
    <>
      <Banner tone={online ? 'success' : 'warning'} title={online ? 'Device paired and online' : 'Device paired — not online yet'} message={result.connectionTest.message} />
      <Card>
        <Text variant="heading">{result.device.name}</Text>
        <Text variant="caption" muted>{result.device.model.name} · {result.device.serialNumber}</Text>
        <Row gap={6}>
          <ConnectionBadge state={result.connectionTest.state} />
          {result.device.simulated ? <SimulatedTag /> : null}
        </Row>
      </Card>
      <Button title="Open device" onPress={() => router.replace(`/(app)/device/${result.device.id}`)} />
      <Button title="Add another" kind="secondary" onPress={() => router.replace('/(app)/pair')} />
    </>
  );
}
