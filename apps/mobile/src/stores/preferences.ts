import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import Storage from 'expo-sqlite/kv-store';

export type ThemePref = 'system' | 'light' | 'dark';

interface PreferencesState {
  theme: ThemePref;
  apiUrlOverride: string | null;
  localNotifications: boolean;
  setTheme: (t: ThemePref) => void;
  setApiUrlOverride: (u: string | null) => void;
  setLocalNotifications: (v: boolean) => void;
}

/** Device-local preferences (not secrets) persisted in SQLite key-value storage. */
export const usePreferences = create<PreferencesState>()(
  persist(
    (set) => ({
      theme: 'system',
      apiUrlOverride: null,
      localNotifications: true,
      setTheme: (theme) => set({ theme }),
      setApiUrlOverride: (apiUrlOverride) => set({ apiUrlOverride }),
      setLocalNotifications: (localNotifications) => set({ localNotifications }),
    }),
    { name: 'scentos-preferences', storage: createJSONStorage(() => Storage) },
  ),
);
