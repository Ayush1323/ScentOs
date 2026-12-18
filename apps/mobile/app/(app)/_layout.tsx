import { Stack } from 'expo-router';
import { useEffect } from 'react';
import { setupLocalNotifications } from '../../src/services/notifications';
import { useRealtime } from '../../src/services/realtime';
import { usePreferences } from '../../src/stores/preferences';
import { useTheme } from '../../src/theme';

export default function AppLayout() {
  const t = useTheme();
  useRealtime();
  const local = usePreferences((s) => s.localNotifications);
  useEffect(() => {
    if (local) void setupLocalNotifications();
  }, [local]);
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.colors.background } }} />;
}
