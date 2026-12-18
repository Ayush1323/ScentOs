import { useRouter } from 'expo-router';
import { Badge, Banner, Card, Header, QueryView, Row, Screen, SimulatedTag, Text } from '../../src/components/ui';
import { useModels } from '../../src/features/queries';
import { titleCase } from '../../src/utils/format';

export default function Registry() {
  const router = useRouter();
  const q = useModels();
  return (
    <Screen>
      <Header title="Supported devices" subtitle="Manufacturer & model registry" back={() => router.back()} />
      <Banner tone="warning" title="No physical machine verified yet" message="Every model listed below is a simulator. Real manufacturers are added only after their protocol is documented and tested on hardware." />
      <QueryView query={q}>
        {(models) => <>{models.map((m) => (
          <Card key={m.id}>
            <Row justify="space-between" align="flex-start"><Text variant="heading" style={{ flex: 1 }}>{m.name}</Text>{m.simulated ? <SimulatedTag /> : null}</Row>
            <Text variant="caption" muted>{m.manufacturer.name} · {m.code}</Text>
            <Row gap={6} style={{ flexWrap: 'wrap' }}>
              <Badge label={titleCase(m.verificationStatus)} tone={m.verificationStatus === 'VERIFIED' ? 'success' : 'neutral'} icon="shield-checkmark-outline" />
              {m.connectionTypes.map((c) => <Badge key={c} label={titleCase(c)} tone="info" />)}
              <Badge label={`Pairing: ${titleCase(m.pairingMethod)}`} tone="neutral" />
            </Row>
            <Text variant="caption">Controls: {m.controls.map(titleCase).join(', ') || 'none'}</Text>
          </Card>
        ))}</>}
      </QueryView>
    </Screen>
  );
}
