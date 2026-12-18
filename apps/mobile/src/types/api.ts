import type { DeviceCapabilities } from '@scent/device-core';
import type { CommandStatus } from '@scent/shared-types';

export interface DeviceSummary {
  id: string;
  name: string;
  serialNumber: string;
  simulated: boolean;
  manufacturer: { code: string; name: string };
  model: { id: string; code: string; name: string; verificationStatus: string; protocol: string };
  connectionType: string;
  connectionState: 'ONLINE' | 'OFFLINE' | 'UNKNOWN';
  operatingState: 'ACTIVE' | 'INACTIVE' | 'PAUSED' | 'ERROR' | 'UNKNOWN' | 'NOT_APPLICABLE';
  state: { power?: boolean; intensity?: number; mode?: string; paused?: boolean; fan?: boolean; workDurationSeconds?: number; intervalSeconds?: number };
  errorCode: string | null;
  lastSeenAt: string | null;
  firmwareVersion: string | null;
  location: { id: string; name: string; type: string } | null;
  groups: Array<{ id: string; name: string }>;
  fragrance: { id: string; name: string; family: string | null } | null;
  gateway: { id: string; name: string; serialNumber: string; connectionState: string } | null;
  capabilities: DeviceCapabilities;
  controls: string[];
  liquidLevel: { percent: number | null; source: string | null; at: string | null; lowThresholdPercent: number } | null;
  notes: string | null;
  purchaseDate: string | null;
  warrantyUntil: string | null;
  createdAt: string;
}

export interface Command {
  id: string;
  deviceId: string;
  action: string;
  params: Record<string, unknown>;
  status: CommandStatus;
  statusText?: string;
  source: string;
  errorCode: string | null;
  errorMessage: string | null;
  attempts: number;
  createdAt: string;
  sentAt: string | null;
  acknowledgedAt: string | null;
  completedAt: string | null;
  requestedBy?: { fullName: string } | null;
  duplicate?: boolean;
}

export interface DeviceDetail extends DeviceSummary {
  maintenancePlans: Array<{ id: string; type: string; intervalDays: number; nextDueAt: string; lastDoneAt: string | null }>;
  lastTelemetry: { at: string; metrics: Record<string, number | string | boolean>; source: string } | null;
  recentCommands: Command[];
  activeFault: { code: string; title: string; severity: string; troubleshooting: string[] } | null;
  firmwareUpdate: { method: string; available: boolean; note: string };
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Overview {
  generatedAt: string;
  totals: { total: number; online: number; offline: number; unknown: number; active: number; inactive: number; errors: number; lowLiquid: number; withLiquidSensor: number; simulated: number };
  connectivity: Array<{ type: string; count: number }>;
  lowLiquidDevices: Array<{ id: string; name: string; percent: number; source: string }>;
  errorDevices: Array<{ id: string; name: string; errorCode: string; simulated: boolean }>;
  recentActivity: Array<{ kind: string; at: string; deviceId: string; deviceName: string; text: string; simulated?: boolean }>;
  recentlyAdded: Array<{ id: string; name: string; simulated: boolean; createdAt: string; connectionState: string }>;
  locations: Array<{ id: string; name: string; total: number; online: number; errors: number }>;
  maintenanceDue: Array<{ id: string; type: string; nextDueAt: string; device: { id: string; name: string } }>;
}

export interface Location {
  id: string;
  name: string;
  type: string;
  parentId: string | null;
  address: string | null;
  timezone: string | null;
  deviceCount: number;
  onlineCount: number;
  childCount: number;
  groupCount: number;
}

export interface Group {
  id: string;
  name: string;
  description: string | null;
  location: { id: string; name: string } | null;
  deviceCount: number;
  online: number;
  active: number;
  errors: number;
}

export interface ScheduleSlot {
  daysOfWeek: number[];
  start: string;
  end: string;
  intensity?: number | null;
  mode?: string | null;
}

export interface Schedule {
  id: string;
  name: string;
  type: 'ONE_TIME' | 'DAILY' | 'WEEKLY';
  kind: 'NORMAL' | 'HOLIDAY' | 'OVERRIDE';
  executionMode: 'CLOUD' | 'DEVICE';
  targetType: 'DEVICE' | 'GROUP' | 'LOCATION';
  targetId: string;
  targetName?: string;
  timezone: string;
  enabled: boolean;
  startDate: string | null;
  endDate: string | null;
  isTemplate: boolean;
  deviceSyncStatus: string | null;
  rules: Array<ScheduleSlot & { id: string; position: number }>;
  next?: { start: string; end: string } | null;
}

export interface Notification {
  id: string;
  type: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  body: string;
  data: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}

export interface Member {
  id: string;
  role: 'OWNER' | 'MANAGER' | 'STAFF';
  status: 'ACTIVE' | 'REVOKED';
  user: { id: string; email: string; fullName: string };
  grantedPermissions: string[];
  revokedPermissions: string[];
  locations: Array<{ id: string; name: string }>;
  editable: boolean;
  createdAt: string;
}

export interface Report {
  title: string;
  columns: string[];
  rows: Array<Array<string | number | null>>;
  notes: string[];
  range: { from: string; to: string };
}
