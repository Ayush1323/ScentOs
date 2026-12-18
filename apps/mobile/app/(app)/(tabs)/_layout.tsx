import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import { useNotifications } from '../../../src/features/queries';
import { useTheme } from '../../../src/theme';

export default function TabsLayout() {
  const t = useTheme();
  const unread = useNotifications(true).data?.unreadCount ?? 0;
  const icon = (name: React.ComponentProps<typeof Ionicons>['name']) => ({ color, size }: { color: unknown; size: number }) => <Ionicons name={name} color={color as string} size={size} />;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: t.colors.primary,
        tabBarInactiveTintColor: t.colors.textMuted,
        tabBarStyle: { backgroundColor: t.colors.surface, borderTopColor: t.colors.border },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('grid-outline') }} />
      <Tabs.Screen name="devices" options={{ title: 'Devices', tabBarIcon: icon('hardware-chip-outline') }} />
      <Tabs.Screen name="schedules" options={{ title: 'Schedules', tabBarIcon: icon('calendar-outline') }} />
      <Tabs.Screen name="alerts" options={{ title: 'Alerts', tabBarIcon: icon('notifications-outline'), tabBarBadge: unread ? (unread > 99 ? '99+' : unread) : undefined, tabBarBadgeStyle: { backgroundColor: t.colors.danger } }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: icon('menu-outline') }} />
    </Tabs>
  );
}
