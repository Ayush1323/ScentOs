import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { io, type Socket } from 'socket.io-client';
import { RealtimeEvent } from '@scent/shared-types';
import { usePreferences } from '../stores/preferences';
import { useSession } from '../stores/session';
import { resolveApiBaseUrl } from './api';
import { log } from './logger';
import { presentLocalNotification } from './notifications';

/** Live updates over socket.io; keeps the query cache fresh and raises local notifications. */
export function useRealtime() {
  const qc = useQueryClient();
  const token = useSession((s) => s.accessToken);
  const orgId = useSession((s) => s.activeOrgId);

  useEffect(() => {
    if (!token || !orgId) return;
    const base = resolveApiBaseUrl().replace(/\/api\/v1$/, '');
    const socket: Socket = io(base, { path: '/realtime', transports: ['websocket'], auth: { token, organizationId: orgId }, reconnectionDelay: 2000 });
    socket.on('connect_error', (e) => log('warn', `realtime: ${e.message}`));
    // Query keys are prefixed with the organization id, so match by content.
    const invalidate = (...parts: Array<string | undefined>) =>
      qc.invalidateQueries({ predicate: (q) => parts.every((p) => p === undefined || q.queryKey.includes(p)) });
    socket.on(RealtimeEvent.DEVICE_STATUS, (d: { id: string }) => {
      invalidate('device', d.id);
      invalidate('devices');
      invalidate('overview');
    });
    socket.on(RealtimeEvent.DEVICE_TELEMETRY, (t: { deviceId: string }) => {
      invalidate('device', t.deviceId, 'fragrance');
    });
    socket.on(RealtimeEvent.COMMAND_UPDATE, (c: { id: string; deviceId: string }) => {
      invalidate('device', c.deviceId);
    });
    socket.on(RealtimeEvent.NOTIFICATION, (n: { title: string; body: string; severity: string }) => {
      invalidate('notifications');
      if (usePreferences.getState().localNotifications) void presentLocalNotification(n.title, n.body);
    });
    return () => {
      socket.disconnect();
    };
  }, [token, orgId, qc]);
}
