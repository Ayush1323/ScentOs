import { PermissionsAndroid, Platform } from 'react-native';
import { identifyBlePeripheral } from '@scent/device-core';
import { log } from '../logger';

/**
 * Bluetooth Low Energy discovery & inspection (react-native-ble-plx, development build only).
 *
 * Scope is deliberately limited to what is VERIFIED: scanning, identification against the
 * registry's BLE rules, connection and read-only GATT inspection for hardware discovery.
 * No write/command operations are implemented because no scent machine's BLE protocol has been
 * verified (see docs/HARDWARE_COMPATIBILITY.md). Nothing here invents UUIDs or opcodes.
 */
export type BleIssue = 'UNSUPPORTED' | 'POWERED_OFF' | 'UNAUTHORIZED' | 'PERMISSION_DENIED' | 'UNKNOWN';

export class BleError extends Error {
  constructor(
    readonly issue: BleIssue,
    message: string,
  ) {
    super(message);
  }
}

export interface ScannedPeripheral {
  id: string;
  name: string | null;
  /** Company from the Bluetooth SIG company identifier in the advertisement (not the device's own name). */
  vendor: string | null;
  rssi: number | null;
  serviceUuids: string[];
  manufacturerData: string | null;
  identified: { manufacturerCode: string; modelCode: string } | null;
}

export interface GattInspection {
  /** Standard GAP Device Name (service 0x1800, characteristic 0x2A00), if readable. */
  deviceName: string | null;
  services: Array<{ uuid: string; characteristics: Array<{ uuid: string; properties: string[] }> }>;
}

/**
 * A small subset of Bluetooth SIG "Assigned Numbers" company identifiers (public registry).
 * Only used to label unnamed advertisements; never used to identify a scent machine model.
 */
const COMPANY_IDS: Record<number, string> = {
  0x0002: 'Intel', 0x0006: 'Microsoft', 0x000a: 'Qualcomm', 0x000d: 'Texas Instruments', 0x000f: 'Broadcom',
  0x004c: 'Apple', 0x0059: 'Nordic Semiconductor', 0x005d: 'Realtek', 0x0075: 'Samsung', 0x0087: 'Garmin',
  0x009e: 'Bose', 0x00c4: 'LG Electronics', 0x00e0: 'Google', 0x012d: 'Sony', 0x0171: 'Amazon',
  0x0211: 'Telink', 0x027d: 'Huawei', 0x02e5: 'Espressif', 0x038f: 'Xiaomi',
};

function base64ToBytes(b64: string): number[] {
  try {
    const bin = globalThis.atob(b64);
    return Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return [];
  }
}

/** Company identifier = first two bytes (little-endian) of the manufacturer-specific data. */
export function vendorFromManufacturerData(b64: string | null | undefined): string | null {
  if (!b64) return null;
  const bytes = base64ToBytes(b64);
  if (bytes.length < 2) return null;
  const id = bytes[0] | (bytes[1] << 8);
  return COMPANY_IDS[id] ?? `Company 0x${id.toString(16).padStart(4, '0').toUpperCase()}`;
}

type BleModule = typeof import('react-native-ble-plx');
type Manager = InstanceType<BleModule['BleManager']>;
let manager: Manager | null = null;

function getManager(): Manager {
  if (manager) return manager;
  let mod: BleModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('react-native-ble-plx');
    manager = new mod.BleManager();
  } catch {
    throw new BleError('UNSUPPORTED', 'Bluetooth needs the ScentOS development build. It is not available in Expo Go or on this platform.');
  }
  return manager;
}

export async function requestBlePermissions(): Promise<void> {
  if (Platform.OS !== 'android') return; // iOS prompts on first use (NSBluetoothAlwaysUsageDescription)
  const api = Number(Platform.Version);
  const perms =
    api >= 31
      ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
      : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const result = await PermissionsAndroid.requestMultiple(perms);
  const denied = Object.entries(result).filter(([, v]) => v !== PermissionsAndroid.RESULTS.GRANTED);
  if (denied.length) {
    throw new BleError('PERMISSION_DENIED', 'Bluetooth permission was denied. Allow “Nearby devices” for ScentOS in system settings to scan.');
  }
}

export async function ensureBleReady(): Promise<void> {
  const m = getManager();
  await requestBlePermissions();
  const state = await m.state();
  if (state === 'PoweredOn') return;
  if (state === 'PoweredOff') throw new BleError('POWERED_OFF', 'Bluetooth is turned off. Turn it on to scan for nearby devices.');
  if (state === 'Unauthorized') throw new BleError('UNAUTHORIZED', 'ScentOS is not allowed to use Bluetooth. Enable it in system settings.');
  if (state === 'Unsupported') throw new BleError('UNSUPPORTED', 'This device does not support Bluetooth Low Energy.');
  // Resetting/Unknown: wait briefly for the adapter to settle.
  await new Promise<void>((resolve, reject) => {
    const sub = m.onStateChange((s) => {
      if (s === 'PoweredOn') {
        sub.remove();
        resolve();
      } else if (s === 'PoweredOff') {
        sub.remove();
        reject(new BleError('POWERED_OFF', 'Bluetooth is turned off.'));
      }
    }, true);
    setTimeout(() => {
      sub.remove();
      reject(new BleError('UNKNOWN', 'Bluetooth is not ready. Try again.'));
    }, 4000);
  });
}

/** Scans for nearby peripherals for `durationMs`. Every result is reported; identification is separate. */
export async function scan(durationMs: number, onFound: (p: ScannedPeripheral) => void): Promise<void> {
  await ensureBleReady();
  const m = getManager();
  // Keep every advertisement: names often arrive only in a later scan-response packet.
  const seen = new Map<string, ScannedPeripheral>();
  log('info', 'BLE scan started');
  await new Promise<void>((resolve) => {
    m.startDeviceScan(null, { allowDuplicates: true }, (error, device) => {
      if (error) {
        log('warn', `BLE scan error: ${error.message}`);
        m.stopDeviceScan();
        resolve();
        return;
      }
      if (!device) return;
      const prev = seen.get(device.id);
      const name = device.name ?? device.localName ?? prev?.name ?? null;
      const manufacturerData = device.manufacturerData ?? prev?.manufacturerData ?? null;
      const serviceUuids = [...new Set([...(prev?.serviceUuids ?? []), ...(device.serviceUUIDs ?? [])])];
      const rssi = device.rssi ?? prev?.rssi ?? null;
      const rule = identifyBlePeripheral({ name, serviceUuids });
      const next: ScannedPeripheral = {
        id: device.id,
        name,
        vendor: vendorFromManufacturerData(manufacturerData),
        rssi,
        serviceUuids,
        manufacturerData,
        identified: rule ? { manufacturerCode: rule.manufacturerCode, modelCode: rule.modelCode } : null,
      };
      const changed =
        !prev || prev.name !== next.name || prev.vendor !== next.vendor || prev.serviceUuids.length !== next.serviceUuids.length ||
        Math.abs((prev.rssi ?? -200) - (next.rssi ?? -200)) >= 6;
      seen.set(device.id, next);
      if (changed) onFound(next);
    });
    setTimeout(() => {
      m.stopDeviceScan();
      const named = [...seen.values()].filter((p) => p.name).length;
      log('info', `BLE scan finished (${seen.size} devices, ${named} named)`);
      resolve();
    }, durationMs);
  });
}

/** Read-only GATT inspection for hardware discovery reports. Never writes to the device. */
export async function inspect(peripheralId: string, timeoutMs = 10000): Promise<GattInspection> {
  await ensureBleReady();
  const m = getManager();
  try {
    const d = await m.connectToDevice(peripheralId, { timeout: timeoutMs });
    await d.discoverAllServicesAndCharacteristics();
    const services = await d.services();
    const out: GattInspection = { deviceName: null, services: [] };
    // Standard GAP "Device Name" (Bluetooth SIG 0x1800 / 0x2A00) — a read, never a write.
    try {
      const c = await d.readCharacteristicForService('00001800-0000-1000-8000-00805f9b34fb', '00002a00-0000-1000-8000-00805f9b34fb');
      if (c.value) out.deviceName = String.fromCharCode(...base64ToBytes(c.value)).replace(/\0+$/, '') || null;
    } catch {
      /* not exposed or not readable */
    }
    for (const s of services) {
      const chars = await s.characteristics();
      out.services.push({
        uuid: s.uuid,
        characteristics: chars.map((c) => ({
          uuid: c.uuid,
          properties: [
            c.isReadable && 'read',
            c.isWritableWithResponse && 'write',
            c.isWritableWithoutResponse && 'writeWithoutResponse',
            c.isNotifiable && 'notify',
            c.isIndicatable && 'indicate',
          ].filter(Boolean) as string[],
        })),
      });
    }
    return out;
  } catch (e) {
    const msg = (e as Error).message ?? '';
    throw new BleError('UNKNOWN', /timed? ?out/i.test(msg) ? 'Connection timed out. Move closer to the device and try again.' : `Could not connect: ${msg}`);
  } finally {
    await m.cancelDeviceConnection(peripheralId).catch(() => undefined);
  }
}
