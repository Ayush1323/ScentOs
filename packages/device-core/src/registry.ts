import type { ManufacturerProfile } from './contracts';

/**
 * Built-in manufacturer/model registry.
 *
 * RULE: a profile may only be added for a real machine when its protocol is documented in
 * hardware/protocol-notes/ with evidence. Real-hardware profiles start at DOCUMENTED and only
 * reach HARDWARE_TESTED / VERIFIED after a physical device test recorded in
 * docs/HARDWARE_COMPATIBILITY.md. No real manufacturer has been verified yet — see that file.
 *
 * The profiles below are SIMULATED machines that speak the platform's own protocol (SPP/1).
 */
export const SIMULATOR_MANUFACTURER = { code: 'SCENTOS-SIM', name: 'ScentOS Simulator (simulated)' } as const;

export const BUILTIN_PROFILES: ManufacturerProfile[] = [
  {
    manufacturerCode: SIMULATOR_MANUFACTURER.code,
    manufacturerName: SIMULATOR_MANUFACTURER.name,
    modelCode: 'SIM-AURA-PRO',
    modelName: 'Aura Pro (simulated, full feature set)',
    protocol: 'SPP/1 over MQTT',
    connectionTypes: ['SIMULATED', 'MQTT'],
    pairing: { method: 'CLAIM_CODE', notes: 'Serial number + 8-character claim code (QR on the simulator panel).' },
    authentication: { method: 'MQTT_PASSWORD', notes: 'Per-device MQTT credentials issued at provisioning.' },
    capabilities: {
      power: true,
      intensity: { min: 1, max: 10, step: 1, unit: 'level' },
      modes: ['MANUAL', 'AUTO'],
      pauseResume: true,
      workDuration: { minSeconds: 5, maxSeconds: 300 },
      interval: { minSeconds: 10, maxSeconds: 3600 },
      fan: true,
      deviceSchedules: { maxSlots: 4, supportsOvernight: true, supportsDaysOfWeek: true, supportsIntensityPerSlot: true },
      liquidLevel: { source: 'SIMULATED', lowThresholdPercent: 20 },
      consumption: { mlPerHourAtMax: 6, source: 'SIMULATED' },
      restart: true,
      resetConfig: true,
      diagnostics: true,
      firmwareInfo: true,
      telemetry: ['liquidLevelPercent', 'temperatureC', 'rssi', 'uptimeSeconds'],
    },
    firmware: { compatibleVersions: 'sim-1.x', updateMethod: 'NONE' },
    adapterId: 'simulator-mqtt',
    adapterVersion: '1.0.0',
    verificationStatus: 'SIMULATOR_TESTED',
    simulated: true,
    evidence: ['docs/hardware/platform-protocol-v1.md'],
  },
  {
    manufacturerCode: SIMULATOR_MANUFACTURER.code,
    manufacturerName: SIMULATOR_MANUFACTURER.name,
    modelCode: 'SIM-BASIC',
    modelName: 'Basic (simulated, power only, no liquid sensor)',
    protocol: 'SPP/1 over MQTT',
    connectionTypes: ['SIMULATED', 'MQTT'],
    pairing: { method: 'CLAIM_CODE' },
    authentication: { method: 'MQTT_PASSWORD' },
    capabilities: {
      power: true,
      consumption: { mlPerHourAtMax: 3, source: 'SIMULATED' },
      diagnostics: true,
      firmwareInfo: true,
      telemetry: ['rssi', 'uptimeSeconds'],
    },
    firmware: { compatibleVersions: 'sim-1.x', updateMethod: 'NONE' },
    adapterId: 'simulator-mqtt',
    adapterVersion: '1.0.0',
    verificationStatus: 'SIMULATOR_TESTED',
    simulated: true,
    evidence: ['docs/hardware/platform-protocol-v1.md'],
  },
  {
    manufacturerCode: SIMULATOR_MANUFACTURER.code,
    manufacturerName: SIMULATOR_MANUFACTURER.name,
    modelCode: 'SIM-MINI',
    modelName: 'Mini (simulated, 3 levels, 2 daytime schedule slots)',
    protocol: 'SPP/1 over MQTT',
    connectionTypes: ['SIMULATED', 'MQTT'],
    pairing: { method: 'CLAIM_CODE' },
    authentication: { method: 'MQTT_PASSWORD' },
    capabilities: {
      power: true,
      intensity: { min: 1, max: 3, step: 1, unit: 'level' },
      deviceSchedules: { maxSlots: 2, supportsOvernight: false, supportsDaysOfWeek: false, supportsIntensityPerSlot: false },
      diagnostics: true,
      firmwareInfo: true,
      telemetry: ['rssi'],
    },
    firmware: { compatibleVersions: 'sim-1.x', updateMethod: 'NONE' },
    adapterId: 'simulator-mqtt',
    adapterVersion: '1.0.0',
    verificationStatus: 'SIMULATOR_TESTED',
    simulated: true,
    evidence: ['docs/hardware/platform-protocol-v1.md'],
  },
  {
    manufacturerCode: SIMULATOR_MANUFACTURER.code,
    manufacturerName: SIMULATOR_MANUFACTURER.name,
    modelCode: 'SIM-GATEWAY',
    modelName: 'BLE→MQTT Gateway (simulated)',
    protocol: 'SPP/1 over MQTT (gateway)',
    connectionTypes: ['SIMULATED', 'GATEWAY'],
    pairing: { method: 'CLAIM_CODE' },
    authentication: { method: 'MQTT_PASSWORD' },
    capabilities: { diagnostics: true, firmwareInfo: true, restart: true, telemetry: ['childCount', 'uptimeSeconds'] },
    firmware: { compatibleVersions: 'sim-1.x', updateMethod: 'NONE' },
    adapterId: 'gateway-mqtt',
    adapterVersion: '1.0.0',
    verificationStatus: 'SIMULATOR_TESTED',
    simulated: true,
    evidence: ['docs/hardware/platform-protocol-v1.md', 'docs/hardware/gateway-architecture.md'],
  },
];

export function findProfile(manufacturerCode: string, modelCode: string): ManufacturerProfile | undefined {
  return BUILTIN_PROFILES.find((p) => p.manufacturerCode === manufacturerCode && p.modelCode === modelCode);
}

/**
 * BLE identification rules for verified real-hardware profiles (name prefix / service UUID).
 * EMPTY on purpose: no scent machine's BLE protocol has been verified on this project yet.
 * Add an entry only together with protocol notes and a hardware test record.
 */
export interface BleIdentificationRule {
  manufacturerCode: string;
  modelCode: string;
  namePrefix?: string;
  serviceUuid?: string;
}
export const BLE_IDENTIFICATION_RULES: BleIdentificationRule[] = [];

export function identifyBlePeripheral(p: { name?: string | null; serviceUuids?: string[] | null }): BleIdentificationRule | undefined {
  return BLE_IDENTIFICATION_RULES.find(
    (r) =>
      (r.namePrefix && p.name?.startsWith(r.namePrefix)) ||
      (r.serviceUuid && p.serviceUuids?.map((u) => u.toLowerCase()).includes(r.serviceUuid.toLowerCase())),
  );
}
