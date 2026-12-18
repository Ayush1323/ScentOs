import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { TERMINAL_COMMAND_STATUSES } from '@scent/shared-types';
import { del, get, patch, post } from '../services/api';
import { useSession } from '../stores/session';
import type { Command, DeviceDetail, DeviceSummary, Group, Location, Member, Notification, Overview, Paged, Report, Schedule } from '../types/api';

/** Every query is keyed by the active organization so switching orgs never shows stale tenant data. */
function useOrgKey(key: QueryKey): QueryKey {
  const org = useSession((s) => s.activeOrgId);
  return [org, ...key];
}

export function useOrgQuery<T>(key: QueryKey, path: string | null, opts: { refetchInterval?: number; enabled?: boolean } = {}) {
  const fullKey = useOrgKey(key);
  return useQuery<T>({ queryKey: fullKey, queryFn: () => get<T>(path!), enabled: !!path && opts.enabled !== false, refetchInterval: opts.refetchInterval });
}

/** Invalidate by suffix key regardless of org prefix. */
export function useInvalidate() {
  const qc = useQueryClient();
  return useCallback(
    (...keys: string[]) => qc.invalidateQueries({ predicate: (q) => keys.some((k) => q.queryKey.includes(k)) }),
    [qc],
  );
}

// Dashboard & devices
export const useOverview = () => useOrgQuery<Overview>(['overview'], '/analytics/overview', { refetchInterval: 30_000 });
export const useDevices = (params: Record<string, string | undefined> = {}) => {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as Array<[string, string]>).toString();
  return useOrgQuery<Paged<DeviceSummary>>(['devices', qs], `/devices${qs ? `?${qs}` : ''}`);
};
export const useDevice = (id?: string) => useOrgQuery<DeviceDetail>(['device', id], id ? `/devices/${id}` : null);
export const useDeviceHistory = (id?: string) =>
  useOrgQuery<{ status: Array<{ id: string; at: string; connectionState: string; power: boolean | null; errorCode: string | null; reason: string | null }>; commands: Command[]; maintenance: Array<{ id: string; type: string; notes: string | null; performedAt: string; performedBy: { fullName: string } | null }>; refills: Array<{ id: string; volumeMl: number; performedAt: string }> }>(
    ['device', id, 'history'],
    id ? `/devices/${id}/history` : null,
  );
export const useDiagnostics = (id?: string, enabled = true) =>
  useOrgQuery<{ simulated: boolean; adapter: { id: string; version: string; verificationStatus: string }; checks: Array<{ name: string; ok: boolean; detail?: string }>; connection: { state: string; type: string; address?: string } | null; collectedAt: string }>(
    ['device', id, 'diagnostics'],
    id ? `/devices/${id}/diagnostics` : null,
    { enabled },
  );
export const useDeviceFragrance = (id?: string) => useOrgQuery<{
  simulated: boolean;
  fragrance: { id: string; name: string } | null;
  liquidSensor: { available: boolean; source?: string; percent?: number | null; readingSource?: string | null; at?: string | null; lowThresholdPercent?: number; message?: string };
  cartridge: { capacityMl: number; installedAt: string } | null;
  estimate: { source: 'ESTIMATED'; method: string | null; sinceRefillAt: string; operatingHours: number; consumedMl: number | null; remainingMl: number | null } | null;
  refills: Array<{ id: string; volumeMl: number; performedAt: string; cartridgeReplaced: boolean; fragrance: { name: string } | null; performedBy: { fullName: string } | null }>;
}>(['device', id, 'fragrance'], id ? `/devices/${id}/fragrance` : null);
export const useTroubleshooting = (id?: string) => useOrgQuery<{
  simulated: boolean;
  activeFault: { code: string; title: string; troubleshooting: string[]; severity?: string } | null;
  faultTable: Array<{ code: string; title: string; severity: string; troubleshooting: string[] }>;
  generalSteps: string[];
  warranty: { purchaseDate: string | null; warrantyUntil: string | null; inWarranty: boolean | null };
  lastService: { performedAt: string; type: string } | null;
  firmware: { version: string | null; updateMethod: string; note: string };
}>(['device', id, 'troubleshooting'], id ? `/devices/${id}/troubleshooting` : null);

// Organization structure
export const useLocations = () => useOrgQuery<Location[]>(['locations'], '/locations');
export const useLocation = (id?: string) => useOrgQuery<Location & { children: Location[]; groups: Array<{ id: string; name: string }>; devices: Array<{ id: string; name: string; connectionState: string; errorCode: string | null; simulated: boolean; state: Record<string, unknown> }>; summary: Record<string, number>; schedules: Schedule[]; activity: Array<{ id: string; at: string; reason: string | null; connectionState: string; errorCode: string | null; device: { name: string } }> }>(['location', id], id ? `/locations/${id}` : null);
export const useGroups = () => useOrgQuery<Group[]>(['groups'], '/device-groups');
export const useGroup = (id?: string) => useOrgQuery<Group & { devices: DeviceSummary[]; schedules: Schedule[]; recentCommands: Array<{ id: string; action: string; createdAt: string; outcome: string; succeeded: number; failed: number; total: number }> }>(['group', id], id ? `/device-groups/${id}` : null);
export const useSchedules = () => useOrgQuery<Schedule[]>(['schedules'], '/schedules');
export const useSchedule = (id?: string) => useOrgQuery<Schedule & { devices: Array<{ id: string; name: string; simulated: boolean; connectionState: string }>; next: Array<{ start: string; end: string; intensity: number | null }> }>(['schedule', id], id ? `/schedules/${id}` : null);
export const useUpcoming = () => useOrgQuery<Array<{ scheduleId: string; name: string; kind: string; targetName: string; start: string; end: string; intensity: number | null }>>(['schedules', 'upcoming'], '/schedules/upcoming');
export const useScheduleExecutions = (id?: string) => useOrgQuery<Array<{ id: string; at: string; status: string; detail: string | null; desiredOn: boolean; device: { name: string } }>>(['schedule', id, 'executions'], id ? `/schedules/${id}/executions` : null);
export const useNotifications = (unread = false) => useOrgQuery<Paged<Notification> & { unreadCount: number }>(['notifications', unread], `/notifications${unread ? '?unread=true' : ''}`, { refetchInterval: 60_000 });
export const useMembers = (enabled = true) => useOrgQuery<Member[]>(['members'], '/organizations/members', { enabled });
export const usePendingInvites = (enabled = true) => useOrgQuery<Array<{ id: string; email: string; role: string; expiresAt: string }>>(['invitations'], '/organizations/invitations/pending', { enabled });
export const useFragranceTypes = () => useOrgQuery<Array<{ id: string; name: string; family: string | null; supplier: string | null; deviceCount: number; refillCount: number }>>(['fragrance-types'], '/fragrance-types');
export const useRefills = () => useOrgQuery<Array<{ id: string; volumeMl: number; performedAt: string; cartridgeReplaced: boolean; device: { id: string; name: string }; fragrance: { name: string } | null; performedBy: { fullName: string } | null }>>(['refills'], '/refill-records');
export const useMaintenanceRecords = () => useOrgQuery<Array<{ id: string; type: string; notes: string | null; performedAt: string; device: { id: string; name: string }; performedBy: { fullName: string } | null }>>(['maintenance-records'], '/maintenance-records');
export const useMaintenancePlans = () => useOrgQuery<Array<{ id: string; type: string; intervalDays: number; nextDueAt: string; device: { id: string; name: string; simulated: boolean } }>>(['maintenance-plans'], '/maintenance-plans');
export const useSupportRequests = () => useOrgQuery<Array<{ id: string; subject: string; description: string; severity: string; status: string; createdAt: string; device: { name: string } | null; reportedBy: { fullName: string } | null }>>(['support'], '/support-requests');
export const useReport = (report: string, period: string, enabled = true) => useOrgQuery<Report>(['report', report, period], `/analytics/${report}?period=${period}`, { enabled });
export const useAudit = (enabled = true) => useOrgQuery<Paged<{ id: string; action: string; entityType: string; createdAt: string; actor: { fullName: string } | null; metadata: Record<string, unknown> }>>(['audit'], '/audit-logs', { enabled });
export const useModels = () => useQuery({ queryKey: ['models'], queryFn: () => get<Array<{ id: string; code: string; name: string; manufacturer: { code: string; name: string }; verificationStatus: string; simulated: boolean; connectionTypes: string[]; controls: string[]; pairingMethod: string }>>('/integrations/models', { org: false }) });
export const useMyInvitations = () => useQuery({ queryKey: ['my-invitations'], queryFn: () => get<Array<{ id: string; role: string; organization: { id: string; name: string }; invitedBy: string; expiresAt: string }>>('/invitations/mine', { org: false }) });

// Generic mutation that invalidates listed keys
export function useApiMutation<TBody, TRes = unknown>(fn: (body: TBody) => Promise<TRes>, invalidate: string[] = []) {
  const inv = useInvalidate();
  return useMutation<TRes, Error, TBody>({ mutationFn: fn, onSuccess: () => inv(...invalidate) });
}

/**
 * Sends a device command and follows it through PENDING → … → terminal state.
 * The UI shows the real lifecycle; it never displays success before the device confirms.
 */
export function useDeviceCommand(deviceId: string) {
  const [command, setCommand] = useState<Command | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const inv = useInvalidate();
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);

  const send = useCallback(
    async (action: string, params: Record<string, unknown> = {}) => {
      stop();
      setError(null);
      try {
        const idempotencyKey = `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        const c = await post<Command>(`/devices/${deviceId}/commands`, { action, params, idempotencyKey });
        setCommand(c);
        if (!TERMINAL_COMMAND_STATUSES.includes(c.status)) {
          timer.current = setInterval(async () => {
            try {
              const next = await get<Command>(`/commands/${c.id}`);
              setCommand(next);
              if (TERMINAL_COMMAND_STATUSES.includes(next.status)) {
                stop();
                inv('device', 'devices', 'overview');
              }
            } catch {
              /* transient; keep polling */
            }
          }, 700);
        } else inv('device', 'devices', 'overview');
        return c;
      } catch (e) {
        setError(e as Error);
        return null;
      }
    },
    [deviceId, inv],
  );

  const cancel = useCallback(async () => {
    if (!command) return;
    const c = await post<Command>(`/commands/${command.id}/cancel`);
    setCommand(c);
    stop();
  }, [command]);

  return { command, error, send, cancel, busy: !!command && !TERMINAL_COMMAND_STATUSES.includes(command.status) };
}

export { del, get, patch, post };
