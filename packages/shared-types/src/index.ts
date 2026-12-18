/**
 * Shared domain types for the Universal Scent Management Platform.
 * Owned by the Product Architect (see agents/product-architect.md).
 * Changing anything here is a contract change: update docs/ARCHITECTURE.md.
 */

// ---------------------------------------------------------------------------
// Organizations, roles and permissions
// ---------------------------------------------------------------------------

export const OrganizationType = { PERSONAL: 'PERSONAL', BUSINESS: 'BUSINESS' } as const;
export type OrganizationType = (typeof OrganizationType)[keyof typeof OrganizationType];

export const Role = { OWNER: 'OWNER', MANAGER: 'MANAGER', STAFF: 'STAFF' } as const;
export type Role = (typeof Role)[keyof typeof Role];

export const Permission = {
  ORG_READ: 'org.read',
  ORG_MANAGE: 'org.manage',
  ORG_TRANSFER: 'org.transfer',
  MEMBERS_READ: 'members.read',
  MEMBERS_MANAGE: 'members.manage',
  LOCATIONS_READ: 'locations.read',
  LOCATIONS_MANAGE: 'locations.manage',
  DEVICES_READ: 'devices.read',
  DEVICES_MANAGE: 'devices.manage',
  DEVICES_CONTROL: 'devices.control',
  DEVICES_CONFIGURE: 'devices.configure',
  GROUPS_READ: 'groups.read',
  GROUPS_MANAGE: 'groups.manage',
  SCHEDULES_READ: 'schedules.read',
  SCHEDULES_MANAGE: 'schedules.manage',
  FRAGRANCE_READ: 'fragrance.read',
  FRAGRANCE_MANAGE: 'fragrance.manage',
  REFILLS_RECORD: 'refills.record',
  MAINTENANCE_READ: 'maintenance.read',
  MAINTENANCE_RECORD: 'maintenance.record',
  SUPPORT_REPORT: 'support.report',
  REPORTS_READ: 'reports.read',
  AUDIT_READ: 'audit.read',
} as const;
export type Permission = (typeof Permission)[keyof typeof Permission];

const P = Permission;

/** Role → permission ceiling. Enforced by the API's PermissionGuard. */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  OWNER: Object.values(P),
  MANAGER: [
    P.ORG_READ,
    P.MEMBERS_READ,
    P.MEMBERS_MANAGE,
    P.LOCATIONS_READ,
    P.LOCATIONS_MANAGE,
    P.DEVICES_READ,
    P.DEVICES_MANAGE,
    P.DEVICES_CONTROL,
    P.DEVICES_CONFIGURE,
    P.GROUPS_READ,
    P.GROUPS_MANAGE,
    P.SCHEDULES_READ,
    P.SCHEDULES_MANAGE,
    P.FRAGRANCE_READ,
    P.FRAGRANCE_MANAGE,
    P.REFILLS_RECORD,
    P.MAINTENANCE_READ,
    P.MAINTENANCE_RECORD,
    P.SUPPORT_REPORT,
    P.REPORTS_READ,
    P.AUDIT_READ,
  ],
  STAFF: [
    P.ORG_READ,
    P.LOCATIONS_READ,
    P.DEVICES_READ,
    P.DEVICES_CONTROL,
    P.GROUPS_READ,
    P.SCHEDULES_READ,
    P.FRAGRANCE_READ,
    P.REFILLS_RECORD,
    P.MAINTENANCE_READ,
    P.MAINTENANCE_RECORD,
    P.SUPPORT_REPORT,
  ],
};

/** Permissions that an owner/manager may additionally grant to an individual STAFF member. */
export const STAFF_GRANTABLE_PERMISSIONS: readonly Permission[] = [
  P.DEVICES_CONFIGURE,
  P.SCHEDULES_MANAGE,
  P.REPORTS_READ,
  P.GROUPS_MANAGE,
];

/** Roles whose device/location visibility is limited to assigned locations. */
export const LOCATION_SCOPED_ROLES: readonly Role[] = [Role.MANAGER, Role.STAFF];

export function effectivePermissions(
  role: Role,
  granted: readonly string[] = [],
  revoked: readonly string[] = [],
): Permission[] {
  const base = new Set<Permission>(ROLE_PERMISSIONS[role]);
  if (role === Role.STAFF) {
    for (const g of granted) {
      if ((STAFF_GRANTABLE_PERMISSIONS as readonly string[]).includes(g)) base.add(g as Permission);
    }
  }
  if (role !== Role.OWNER) for (const r of revoked) base.delete(r as Permission);
  return [...base];
}

/** Roles a member with the given role may assign to others. */
export function assignableRoles(role: Role): Role[] {
  if (role === Role.OWNER) return [Role.MANAGER, Role.STAFF];
  if (role === Role.MANAGER) return [Role.STAFF];
  return [];
}

// ---------------------------------------------------------------------------
// Locations
// ---------------------------------------------------------------------------

export const LocationType = {
  BRANCH: 'BRANCH',
  BUILDING: 'BUILDING',
  FLOOR: 'FLOOR',
  ROOM: 'ROOM',
  AREA: 'AREA',
} as const;
export type LocationType = (typeof LocationType)[keyof typeof LocationType];

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

export const CommandStatus = {
  PENDING: 'PENDING',
  QUEUED: 'QUEUED',
  SENT: 'SENT',
  ACKNOWLEDGED: 'ACKNOWLEDGED',
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
  TIMED_OUT: 'TIMED_OUT',
  CANCELLED: 'CANCELLED',
} as const;
export type CommandStatus = (typeof CommandStatus)[keyof typeof CommandStatus];

export const TERMINAL_COMMAND_STATUSES: readonly CommandStatus[] = [
  CommandStatus.SUCCEEDED,
  CommandStatus.FAILED,
  CommandStatus.TIMED_OUT,
  CommandStatus.CANCELLED,
];

export const CommandSource = { USER: 'USER', SCHEDULE: 'SCHEDULE', GROUP: 'GROUP', SYSTEM: 'SYSTEM' } as const;
export type CommandSource = (typeof CommandSource)[keyof typeof CommandSource];

// ---------------------------------------------------------------------------
// Integration registry
// ---------------------------------------------------------------------------

export const VerificationStatus = {
  DOCUMENTED: 'DOCUMENTED',
  IMPLEMENTED: 'IMPLEMENTED',
  SIMULATOR_TESTED: 'SIMULATOR_TESTED',
  HARDWARE_TESTED: 'HARDWARE_TESTED',
  VERIFIED: 'VERIFIED',
  BLOCKED: 'BLOCKED',
} as const;
export type VerificationStatus = (typeof VerificationStatus)[keyof typeof VerificationStatus];

export const ConnectionType = {
  BLE: 'BLE',
  WIFI_LAN_HTTP: 'WIFI_LAN_HTTP',
  MQTT: 'MQTT',
  CLOUD_API: 'CLOUD_API',
  GATEWAY: 'GATEWAY',
  SIMULATED: 'SIMULATED',
} as const;
export type ConnectionType = (typeof ConnectionType)[keyof typeof ConnectionType];

export const ConnectionState = {
  ONLINE: 'ONLINE',
  OFFLINE: 'OFFLINE',
  UNKNOWN: 'UNKNOWN',
} as const;
export type ConnectionState = (typeof ConnectionState)[keyof typeof ConnectionState];

/** Measured = from a real sensor; ESTIMATED = derived; SIMULATED = from the simulator. */
export const DataSource = { MEASURED: 'MEASURED', ESTIMATED: 'ESTIMATED', SIMULATED: 'SIMULATED' } as const;
export type DataSource = (typeof DataSource)[keyof typeof DataSource];

// ---------------------------------------------------------------------------
// Schedules
// ---------------------------------------------------------------------------

export const ScheduleType = { ONE_TIME: 'ONE_TIME', DAILY: 'DAILY', WEEKLY: 'WEEKLY' } as const;
export type ScheduleType = (typeof ScheduleType)[keyof typeof ScheduleType];

export const ScheduleKind = { NORMAL: 'NORMAL', HOLIDAY: 'HOLIDAY', OVERRIDE: 'OVERRIDE' } as const;
export type ScheduleKind = (typeof ScheduleKind)[keyof typeof ScheduleKind];

export const ScheduleExecutionMode = { CLOUD: 'CLOUD', DEVICE: 'DEVICE' } as const;
export type ScheduleExecutionMode = (typeof ScheduleExecutionMode)[keyof typeof ScheduleExecutionMode];

export const ScheduleTargetType = { DEVICE: 'DEVICE', GROUP: 'GROUP', LOCATION: 'LOCATION' } as const;
export type ScheduleTargetType = (typeof ScheduleTargetType)[keyof typeof ScheduleTargetType];

// ---------------------------------------------------------------------------
// Notifications & maintenance
// ---------------------------------------------------------------------------

export const Severity = { INFO: 'INFO', WARNING: 'WARNING', CRITICAL: 'CRITICAL' } as const;
export type Severity = (typeof Severity)[keyof typeof Severity];

export const NotificationType = {
  DEVICE_OFFLINE: 'DEVICE_OFFLINE',
  DEVICE_ONLINE: 'DEVICE_ONLINE',
  DEVICE_ERROR: 'DEVICE_ERROR',
  LOW_LIQUID: 'LOW_LIQUID',
  MAINTENANCE_DUE: 'MAINTENANCE_DUE',
  SCHEDULE_FAILURE: 'SCHEDULE_FAILURE',
  INVITATION: 'INVITATION',
  CONFIG_CHANGE: 'CONFIG_CHANGE',
  COMMAND_FAILED: 'COMMAND_FAILED',
  SUPPORT_REQUEST: 'SUPPORT_REQUEST',
} as const;
export type NotificationType = (typeof NotificationType)[keyof typeof NotificationType];

export const MaintenanceType = {
  CLEANING: 'CLEANING',
  REFILL: 'REFILL',
  CARTRIDGE_REPLACEMENT: 'CARTRIDGE_REPLACEMENT',
  SERVICE: 'SERVICE',
  REPAIR: 'REPAIR',
  INSPECTION: 'INSPECTION',
} as const;
export type MaintenanceType = (typeof MaintenanceType)[keyof typeof MaintenanceType];

// ---------------------------------------------------------------------------
// API envelopes
// ---------------------------------------------------------------------------

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ApiErrorBody {
  statusCode: number;
  error: string;
  message: string;
  code?: string;
  details?: unknown;
}

/** Realtime events pushed over the WebSocket (socket.io) connection. */
export const RealtimeEvent = {
  DEVICE_STATUS: 'device.status',
  DEVICE_TELEMETRY: 'device.telemetry',
  COMMAND_UPDATE: 'command.update',
  NOTIFICATION: 'notification.new',
} as const;
export type RealtimeEvent = (typeof RealtimeEvent)[keyof typeof RealtimeEvent];
