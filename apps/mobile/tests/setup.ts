/* Test doubles for native-only modules (no device available in Jest). */
const mockMem = new Map<string, string>();
jest.mock('expo-sqlite/kv-store', () => ({
  __esModule: true,
  default: {
    getItem: async (k: string) => mockMem.get(k) ?? null,
    setItem: async (k: string, v: string) => void mockMem.set(k, v),
    removeItem: async (k: string) => void mockMem.delete(k),
    getItemSync: (k: string) => mockMem.get(k) ?? null,
    setItemSync: (k: string, v: string) => void mockMem.set(k, v),
  },
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockMem.get(`ss:${k}`) ?? null,
  setItemAsync: async (k: string, v: string) => void mockMem.set(`ss:${k}`, v),
  deleteItemAsync: async (k: string) => void mockMem.delete(`ss:${k}`),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('@react-native-community/netinfo', () => require('@react-native-community/netinfo/jest/netinfo-mock.js'));
