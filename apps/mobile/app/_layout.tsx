import NetInfo from '@react-native-community/netinfo';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import Storage from 'expo-sqlite/kv-store';
import { useEffect } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Text } from '../src/components/ui';
import { get, post } from '../src/services/api';
import { log } from '../src/services/logger';
import { useSession, type Me } from '../src/stores/session';
import { ThemeProvider, useTheme } from '../src/theme';

// Offline support: the React Query cache is persisted in SQLite so the last known data is
// readable without a connection; NetInfo drives react-query's online state.
onlineManager.setEventListener((setOnline) => NetInfo.addEventListener((s) => setOnline(s.isConnected !== false)));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, gcTime: 24 * 3600_000, retry: (count, err) => count < 2 && (err as { status?: number }).status !== 403 && (err as { status?: number }).status !== 404, networkMode: 'offlineFirst' },
    mutations: { networkMode: 'online' },
  },
});
const persister = createAsyncStoragePersister({ storage: Storage, key: 'scentos-query-cache', throttleTime: 2000 });

async function bootstrapSession() {
  const s = useSession.getState();
  const { refreshToken } = await s.hydrate();
  if (!refreshToken) return s.signOut('manual');
  try {
    const tokens = await post<{ accessToken: string; refreshToken: string }>('/auth/refresh', { refreshToken }, { auth: false, org: false });
    await s.setTokens(tokens.accessToken, tokens.refreshToken);
    await s.setUser(await get<Me>('/users/me', { org: false }));
  } catch (e) {
    log('warn', `session restore failed: ${(e as Error).message}`);
    // Offline at launch: we cannot validate the session, so ask the user to sign in again.
    await s.signOut((e as { status?: number }).status === 401 ? 'expired' : 'manual');
  }
}

function Splash() {
  const t = useTheme();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.primary, gap: 8 }}>
      <Text variant="display" color={t.colors.onPrimary}>
        ScentOS
      </Text>
      <Text variant="caption" color={t.colors.onPrimary}>
        Scent management platform
      </Text>
    </View>
  );
}

function RootNavigator() {
  const status = useSession((s) => s.status);
  const t = useTheme();
  useEffect(() => {
    void bootstrapSession();
  }, []);
  if (status === 'loading') return <Splash />;
  return (
    <>
      <StatusBar style={t.dark ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.colors.background } }}>
        <Stack.Protected guard={status === 'signedIn'}>
          <Stack.Screen name="(app)" />
        </Stack.Protected>
        <Stack.Protected guard={status !== 'signedIn'}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <PersistQueryClientProvider client={queryClient} persistOptions={{ persister, maxAge: 24 * 3600_000 }}>
        <ThemeProvider>
          <RootNavigator />
        </ThemeProvider>
      </PersistQueryClientProvider>
    </SafeAreaProvider>
  );
}
