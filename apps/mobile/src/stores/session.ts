import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import type { Permission, Role } from '@scent/shared-types';

export interface OrgMembership {
  id: string;
  name: string;
  type: 'PERSONAL' | 'BUSINESS';
  timezone: string;
  role: Role;
  memberId: string;
  permissions: Permission[];
  locationIds: string[];
}

export interface Me {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  emailVerified: boolean;
  timezone: string;
  language: string;
  theme: string;
  notificationPreferences: Record<string, boolean>;
  organizations: OrgMembership[];
}

type Status = 'loading' | 'signedOut' | 'signedIn';

interface SessionState {
  status: Status;
  accessToken: string | null;
  refreshToken: string | null;
  activeOrgId: string | null;
  user: Me | null;
  signOutReason: 'expired' | 'manual' | null;
  hydrate: () => Promise<{ refreshToken: string | null; activeOrgId: string | null }>;
  setTokens: (access: string, refresh: string) => Promise<void>;
  setUser: (user: Me) => Promise<void>;
  setActiveOrg: (orgId: string) => Promise<void>;
  signOut: (reason?: 'expired' | 'manual') => Promise<void>;
}

// The refresh token lives only in the OS keychain/keystore (SecureStore); the access token only in memory.
const KEY_REFRESH = 'scentos.refreshToken';
const KEY_ORG = 'scentos.activeOrgId';

export const useSession = create<SessionState>()((set, get) => ({
  status: 'loading',
  accessToken: null,
  refreshToken: null,
  activeOrgId: null,
  user: null,
  signOutReason: null,

  hydrate: async () => {
    const [refreshToken, activeOrgId] = await Promise.all([SecureStore.getItemAsync(KEY_REFRESH), SecureStore.getItemAsync(KEY_ORG)]);
    set({ refreshToken, activeOrgId });
    return { refreshToken, activeOrgId };
  },

  setTokens: async (accessToken, refreshToken) => {
    await SecureStore.setItemAsync(KEY_REFRESH, refreshToken);
    set({ accessToken, refreshToken });
  },

  setUser: async (user) => {
    let activeOrgId = get().activeOrgId;
    if (!activeOrgId || !user.organizations.some((o) => o.id === activeOrgId)) {
      activeOrgId = user.organizations[0]?.id ?? null;
      if (activeOrgId) await SecureStore.setItemAsync(KEY_ORG, activeOrgId);
    }
    set({ user, activeOrgId, status: 'signedIn', signOutReason: null });
  },

  setActiveOrg: async (orgId) => {
    await SecureStore.setItemAsync(KEY_ORG, orgId);
    set({ activeOrgId: orgId });
  },

  signOut: async (reason = 'manual') => {
    await SecureStore.deleteItemAsync(KEY_REFRESH);
    set({ status: 'signedOut', accessToken: null, refreshToken: null, user: null, signOutReason: reason });
  },
}));

export function useActiveOrg(): OrgMembership | null {
  return useSession((s) => s.user?.organizations.find((o) => o.id === s.activeOrgId) ?? null);
}

export function useCan(permission: Permission): boolean {
  const org = useActiveOrg();
  return !!org?.permissions.includes(permission);
}
