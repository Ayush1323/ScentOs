import { vendorFromManufacturerData } from '../src/services/ble/BleService';

describe('BLE advertisement labelling', () => {
  it('reads the Bluetooth SIG company id (little-endian) from manufacturer data', () => {
    expect(vendorFromManufacturerData(Buffer.from([0x4c, 0x00, 0x02, 0x15]).toString('base64'))).toBe('Apple');
    expect(vendorFromManufacturerData(Buffer.from([0x75, 0x00, 0x01]).toString('base64'))).toBe('Samsung');
    expect(vendorFromManufacturerData(Buffer.from([0x34, 0x12]).toString('base64'))).toBe('Company 0x1234');
  });
  it('returns null when nothing usable is advertised', () => {
    expect(vendorFromManufacturerData(null)).toBeNull();
    expect(vendorFromManufacturerData(Buffer.from([0x01]).toString('base64'))).toBeNull();
  });
});
