import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { usePreferences } from '../stores/preferences';
import { useSession } from '../stores/session';
import { log } from './logger';

/**
 * API client. No secrets live in the bundle: the base URL is derived from the dev server host
 * (or set in Settings → Developer), and tokens come from the signed-in session.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export function resolveApiBaseUrl(): string {
  const override = usePreferences.getState().apiUrlOverride;
  if (override) return override.replace(/\/$/, '');
  const env = process.env.EXPO_PUBLIC_API_URL;
  if (env) return env.replace(/\/$/, '');
  const port = (Constants.expoConfig?.extra as { apiPort?: number } | undefined)?.apiPort ?? 4000;
  const hostUri = Constants.expoConfig?.hostUri; // e.g. "192.168.1.20:8081" — the Metro host is also the API host in dev
  const host = hostUri?.split(':')[0];
  if (host && host !== 'localhost' && host !== '127.0.0.1') return `http://${host}:${port}/api/v1`;
  return Platform.OS === 'android' ? `http://10.0.2.2:${port}/api/v1` : `http://localhost:${port}/api/v1`;
}

let refreshing: Promise<boolean> | null = null;

async function refreshTokens(): Promise<boolean> {
  if (!refreshing) {
    refreshing = (async () => {
      const refreshToken = useSession.getState().refreshToken;
      if (!refreshToken) return false;
      try {
        const res = await fetch(`${resolveApiBaseUrl()}/auth/refresh`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
        });
        if (!res.ok) return false;
        const body = await res.json();
        await useSession.getState().setTokens(body.accessToken, body.refreshToken);
        return true;
      } catch {
        return false;
      }
    })().finally(() => {
      setTimeout(() => (refreshing = null), 0);
    });
  }
  return refreshing;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Send the X-Organization-Id header (default true). */
  org?: boolean;
  auth?: boolean;
  /** Return the raw Response (downloads). */
  raw?: boolean;
  timeoutMs?: number;
}

export async function api<T = unknown>(path: string, opts: RequestOptions = {}, retried = false): Promise<T> {
  const { method = 'GET', body, org = true, auth = true, raw = false, timeoutMs = 15000 } = opts;
  const session = useSession.getState();
  const headers: Record<string, string> = { accept: raw ? '*/*' : 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth && session.accessToken) headers.authorization = `Bearer ${session.accessToken}`;
  if (org && session.activeOrgId) headers['x-organization-id'] = session.activeOrgId;

  let res: Response;
  try {
    res = await fetch(`${resolveApiBaseUrl()}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    log('warn', `network error ${method} ${path}: ${(e as Error).message}`);
    throw new ApiError(0, 'NETWORK', 'Can’t reach the ScentOS server. Check your connection.');
  }

  if (res.status === 401 && auth && !retried && session.refreshToken) {
    if (await refreshTokens()) return api<T>(path, opts, true);
    await useSession.getState().signOut('expired');
    throw new ApiError(401, 'SESSION_EXPIRED', 'Your session expired. Please sign in again.');
  }
  if (raw) {
    if (!res.ok) throw new ApiError(res.status, 'DOWNLOAD_FAILED', `Download failed (${res.status})`);
    return res as unknown as T;
  }
  const text = await res.text();
  const json = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    log('warn', `${method} ${path} → ${res.status} ${json?.code ?? ''}`);
    throw new ApiError(res.status, json?.code ?? `HTTP_${res.status}`, json?.message ?? `Request failed (${res.status})`, json?.details);
  }
  return json as T;
}

export const get = <T>(path: string, opts?: RequestOptions) => api<T>(path, { ...opts, method: 'GET' });
export const post = <T>(path: string, body?: unknown, opts?: RequestOptions) => api<T>(path, { ...opts, method: 'POST', body: body ?? {} });
export const patch = <T>(path: string, body?: unknown, opts?: RequestOptions) => api<T>(path, { ...opts, method: 'PATCH', body: body ?? {} });
export const del = <T>(path: string, body?: unknown, opts?: RequestOptions) => api<T>(path, { ...opts, method: 'DELETE', body });

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong';
}
