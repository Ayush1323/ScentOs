import type {
  CommandStatus,
  ConnectionState,
  ConnectionType,
  DataSource,
  VerificationStatus,
} from '@scent/shared-types';

/**
 * Normalized device contracts. Every adapter maps its manufacturer-specific protocol
 * onto these shapes. Nothing here may imply a capability that a device does not declare.
 */

export interface DeviceIdentity {
  /** Platform device id (database id), if registered. */
  deviceId?: string;
  serialNumber: string;
  manufacturerCode: string;
  modelCode: string;
  /** true only for devices produced by the simulator. */
  simulated: boolean;
}

export interface IntensityCapability {
  min: number;
  max: number;
  step: number;
  unit: 'level' | 'percent';
}

export interface RangeCapability {
  minSeconds: number;
  maxSeconds: number;
}

export interface DeviceScheduleCapability {
  /** Maximum number of time slots the device firmware can store. */
  maxSlots: number;
  supportsOvernight: boolean;
  supportsDaysOfWeek: boolean;
  supportsIntensityPerSlot: boolean;
}

export interface LiquidLevelCapability {
  /** MEASURED only when the hardware has a real sensor. SIMULATED for the simulator. */
  source: Extract<DataSource, 'MEASURED' | 'SIMULATED'>;
  lowThresholdPercent: number;
}

export interface ConsumptionSpec {
  /** Liquid consumption at maximum intensity, ml/hour, from manufacturer spec (or simulator config). */
  mlPerHourAtMax: number;
  source: 'MANUFACTURER_SPEC' | 'SIMULATED';
}

/** Capability declaration. Absent key = capability NOT supported. */
export interface DeviceCapabilities {
  power?: boolean;
  intensity?: IntensityCapability;
  modes?: string[];
  pauseResume?: boolean;
  workDuration?: RangeCapability;
  interval?: RangeCapability;
  fan?: boolean;
  deviceSchedules?: DeviceScheduleCapability;
  liquidLevel?: LiquidLevelCapability;
  consumption?: ConsumptionSpec;
  restart?: boolean;
  resetConfig?: boolean;
  diagnostics?: boolean;
  firmwareInfo?: boolean;
  /** Telemetry metric keys this device reports. */
  telemetry?: string[];
}

export interface MeasuredValue<T = number> {
  value: T;
  source: DataSource;
  at: string;
}

export interface DeviceStatus {
  connection: ConnectionState;
  power?: boolean;
  intensity?: number;
  mode?: string;
  paused?: boolean;
  fan?: boolean;
  workDurationSeconds?: number;
  intervalSeconds?: number;
  errorCode?: string | null;
  liquidLevelPercent?: MeasuredValue;
  firmwareVersion?: string;
  lastSeenAt?: string;
  simulated: boolean;
}

export interface DeviceTelemetry {
  serialNumber: string;
  at: string;
  metrics: Record<string, number | string | boolean>;
  source: DataSource;
}

export const CommandAction = {
  POWER_SET: 'power.set',
  INTENSITY_SET: 'intensity.set',
  MODE_SET: 'mode.set',
  PAUSE: 'pause',
  RESUME: 'resume',
  WORK_DURATION_SET: 'workDuration.set',
  INTERVAL_SET: 'interval.set',
  FAN_SET: 'fan.set',
  SCHEDULE_SET: 'schedule.set',
  SCHEDULE_CLEAR: 'schedule.clear',
  CONFIG_RESET: 'config.reset',
  RESTART: 'device.restart',
  DIAGNOSTICS_RUN: 'diagnostics.run',
} as const;
export type CommandAction = (typeof CommandAction)[keyof typeof CommandAction];

export interface DeviceCommand {
  /** Globally unique command id (UUID). Devices must de-duplicate on this id. */
  id: string;
  action: CommandAction;
  params: Record<string, unknown>;
  issuedAt: string;
  expiresAt: string;
}

export interface CommandError {
  code: string;
  message: string;
}

export interface CommandResult {
  commandId: string;
  status: CommandStatus;
  error?: CommandError;
  /** Device state reported with the result, if any. */
  state?: Partial<DeviceStatus>;
  at: string;
}

export interface DeviceScheduleSlot {
  daysOfWeek: number[]; // 1=Mon .. 7=Sun (ISO)
  start: string; // HH:mm
  end: string; // HH:mm
  intensity?: number;
}

export interface DeviceSchedule {
  timezone: string;
  slots: DeviceScheduleSlot[];
}

export interface DeviceConnection {
  type: ConnectionType;
  /** e.g. MQTT username, BLE peripheral id, host:port. Never secrets. */
  address?: string;
  gatewaySerial?: string;
  state: ConnectionState;
  lastSeenAt?: string;
}

export interface DeviceDiagnostics {
  collectedAt: string;
  connection: DeviceConnection;
  checks: Array<{ name: string; ok: boolean; detail?: string }>;
  raw?: Record<string, unknown>;
  simulated: boolean;
}

export interface ManufacturerProfile {
  manufacturerCode: string;
  manufacturerName: string;
  modelCode: string;
  modelName: string;
  protocol: string;
  connectionTypes: ConnectionType[];
  pairing: { method: 'CLAIM_CODE' | 'QR' | 'BLE_PROXIMITY' | 'MANUFACTURER_ACCOUNT' | 'NONE'; notes?: string };
  authentication: { method: 'MQTT_PASSWORD' | 'API_KEY' | 'OAUTH' | 'BLE_BOND' | 'NONE'; notes?: string };
  capabilities: DeviceCapabilities;
  firmware: { compatibleVersions?: string; updateMethod: 'NONE' | 'MANUFACTURER_APP' | 'OFFICIAL_OTA' };
  adapterId: string;
  adapterVersion: string;
  verificationStatus: VerificationStatus;
  simulated: boolean;
  /** Where the protocol information came from (doc URL, file in hardware/protocol-notes, ...). */
  evidence: string[];
}

export interface DiscoveredDevice {
  transport: ConnectionType;
  /** Transport-specific id (BLE peripheral id, mDNS name, host). */
  id: string;
  name?: string;
  rssi?: number;
  serviceUuids?: string[];
  manufacturerData?: string;
  /** Matching registry profile, if identified. */
  profile?: Pick<ManufacturerProfile, 'manufacturerCode' | 'modelCode' | 'verificationStatus'>;
}

export type AdapterEvent =
  | { type: 'ack'; serialNumber: string; commandId: string; at: string }
  | { type: 'result'; serialNumber: string; result: CommandResult }
  | { type: 'status'; serialNumber: string; status: Partial<DeviceStatus> }
  | { type: 'availability'; serialNumber: string; online: boolean; at: string }
  | { type: 'telemetry'; telemetry: DeviceTelemetry }
  | { type: 'event'; serialNumber: string; kind: string; code?: string; message?: string; at: string }
  | { type: 'invalid'; serialNumber?: string; topic: string; reason: string };

export interface CommandDispatch {
  /** SENT when handed to the transport; FAILED if the transport rejected it. Never SUCCEEDED. */
  status: Extract<CommandStatus, 'SENT' | 'FAILED'>;
  error?: CommandError;
}

/**
 * The standard adapter contract. Adapters only report SENT on dispatch: success is only
 * established by a device acknowledgement + result (or verified state), delivered via events.
 */
export interface DeviceAdapter {
  readonly adapterId: string;
  readonly adapterVersion: string;
  readonly transport: ConnectionType;
  readonly simulated: boolean;

  discover(options?: { timeoutMs?: number }): Promise<DiscoveredDevice[]>;
  connect(identity: DeviceIdentity): Promise<DeviceConnection>;
  disconnect(identity: DeviceIdentity): Promise<void>;
  getCapabilities(identity: DeviceIdentity): Promise<DeviceCapabilities>;
  getStatus(identity: DeviceIdentity): Promise<DeviceStatus>;
  executeCommand(identity: DeviceIdentity, command: DeviceCommand): Promise<CommandDispatch>;
  configureSchedule(identity: DeviceIdentity, schedule: DeviceSchedule, commandId: string): Promise<CommandDispatch>;
  getDiagnostics(identity: DeviceIdentity): Promise<DeviceDiagnostics>;
  onEvent(listener: (event: AdapterEvent) => void): () => void;
}

export class UnsupportedOperationError extends Error {
  readonly code = 'UNSUPPORTED_OPERATION';
  constructor(message: string) {
    super(message);
  }
}
