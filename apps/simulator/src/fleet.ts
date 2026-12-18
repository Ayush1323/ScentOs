import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { dirname } from 'path';
import { SimulatedDevice, type SimDeviceConfig, type SimKnobs } from './device';

/** Manages the set of simulated devices loaded from the fleet file written by the seed. */
export class Fleet {
  readonly devices = new Map<string, SimulatedDevice>();

  constructor(
    private readonly brokerUrl: string,
    private readonly fleetFile?: string,
    private readonly knobs: Partial<SimKnobs> = {},
  ) {}

  load(configs?: SimDeviceConfig[]): void {
    const list = configs ?? (this.fleetFile && existsSync(this.fleetFile) ? (JSON.parse(readFileSync(this.fleetFile, 'utf8')) as SimDeviceConfig[]) : []);
    for (const cfg of list) this.add(cfg);
  }

  add(cfg: SimDeviceConfig): SimulatedDevice {
    const d = new SimulatedDevice(cfg, this.brokerUrl, this.knobs);
    this.devices.set(cfg.serialNumber, d);
    // Link gateway topology in either order.
    if (cfg.gatewaySerial) {
      const gw = this.devices.get(cfg.gatewaySerial);
      if (gw) {
        d.gateway = gw;
        gw.children.push(d);
      }
    }
    for (const other of this.devices.values()) {
      if (other.config.gatewaySerial === cfg.serialNumber && !other.gateway) {
        other.gateway = d;
        d.children.push(other);
      }
    }
    return d;
  }

  persist(): void {
    if (!this.fleetFile) return;
    mkdirSync(dirname(this.fleetFile), { recursive: true });
    writeFileSync(this.fleetFile, JSON.stringify([...this.devices.values()].map((d) => d.config), null, 2));
  }

  async connectAll(): Promise<void> {
    // Gateways and standalone devices first; children connect when their gateway does.
    const roots = [...this.devices.values()].filter((d) => !d.gateway);
    await Promise.all(roots.map((d) => d.connect().catch((e) => console.error(`[sim] ${d.serial} connect failed: ${e.message}`))));
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.devices.values()].filter((d) => !d.gateway).map((d) => d.disconnect(true)));
  }

  get(serial: string): SimulatedDevice | undefined {
    return this.devices.get(serial);
  }
}
