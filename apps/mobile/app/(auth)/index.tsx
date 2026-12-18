import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { Banner, Button, Icon, Row, Screen, Text } from '../../src/components/ui';
import { useSession } from '../../src/stores/session';
import { useTheme } from '../../src/theme';

const POINTS: Array<{ icon: 'hardware-chip-outline' | 'time-outline' | 'business-outline' | 'shield-checkmark-outline'; title: string; body: string }> = [
  { icon: 'hardware-chip-outline', title: 'Every compatible machine, one app', body: 'Bluetooth, Wi-Fi, MQTT and gateway devices through verified integrations.' },
  { icon: 'time-outline', title: 'Schedules that respect local time', body: 'Daily, weekly, overnight and holiday schedules — DST handled for you.' },
  { icon: 'business-outline', title: 'Built for teams and locations', body: 'Branches, rooms, groups, staff roles and audit history.' },
  { icon: 'shield-checkmark-outline', title: 'Confirmed, not assumed', body: 'Commands show success only after the device confirms it.' },
];

export default function Welcome() {
  const router = useRouter();
  const t = useTheme();
  const reason = useSession((s) => s.signOutReason);
  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ gap: t.spacing.sm, marginTop: t.spacing.xxl }}>
        <View style={{ width: 52, height: 52, borderRadius: 14, backgroundColor: t.colors.primary, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="leaf" size={28} color={t.colors.onPrimary} />
        </View>
        <Text variant="display">ScentOS</Text>
        <Text variant="body" muted>
          Manage, schedule and monitor scent diffusers across your home or every location of your business.
        </Text>
      </View>
      {reason === 'expired' ? <Banner tone="warning" title="Session expired" message="Please sign in again." /> : null}
      <View style={{ gap: t.spacing.lg, marginVertical: t.spacing.lg }}>
        {POINTS.map((p) => (
          <Row key={p.title} align="flex-start" gap={t.spacing.md}>
            <Icon name={p.icon} size={22} color={t.colors.primary} />
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong">{p.title}</Text>
              <Text variant="caption" muted>
                {p.body}
              </Text>
            </View>
          </Row>
        ))}
      </View>
      <Button title="Create account" onPress={() => router.push('/(auth)/register')} />
      <Button title="Sign in" kind="secondary" onPress={() => router.push('/(auth)/login')} />
    </Screen>
  );
}
