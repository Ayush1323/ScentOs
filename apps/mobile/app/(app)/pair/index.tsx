import { useRouter } from 'expo-router';
import { Card, Divider, Header, ListItem, Screen, Text } from '../../../src/components/ui';
import { useTheme } from '../../../src/theme';

export default function PairMethod() {
  const router = useRouter();
  const t = useTheme();
  return (
    <Screen>
      <Header title="Add a device" subtitle="Choose how to connect your scent machine" back={() => router.back()} />
      <Card padded={false} style={{ paddingHorizontal: t.spacing.lg }}>
        <ListItem icon="qr-code-outline" title="Scan QR code" subtitle="Fastest: scan the pairing code on the device label" onPress={() => router.push('/(app)/pair/scan')} />
        <Divider />
        <ListItem icon="keypad-outline" title="Enter serial number" subtitle="Type the serial number and claim code" onPress={() => router.push('/(app)/pair/manual')} />
        <Divider />
        <ListItem icon="wifi-outline" title="Find on network" subtitle="Wi-Fi/MQTT devices and gateways already online" onPress={() => router.push('/(app)/pair/network')} />
        <Divider />
        <ListItem icon="bluetooth-outline" title="Scan nearby Bluetooth" subtitle="Find devices in range of this phone" onPress={() => router.push('/(app)/pair/ble')} />
      </Card>
      <Text variant="caption" muted>
        Only models with a verified integration can be added. Pairing proves ownership with the device’s claim code. See More → Supported devices.
      </Text>
    </Screen>
  );
}
