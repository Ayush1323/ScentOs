import type { PrismaClient, Prisma } from '@prisma/client';
import { BUILTIN_PROFILES } from '@scent/device-core';

/** Fault codes for the simulated models (the simulator can raise exactly these). */
export const SIMULATOR_FAULT_CODES = [
  { code: 'E01', severity: 'WARNING', title: 'Low liquid (simulated)', description: 'Simulated liquid level below threshold.',
    troubleshooting: ['Refill or replace the cartridge.', 'Record the refill in the app.'] },
  { code: 'E02', severity: 'CRITICAL', title: 'Pump blocked (simulated)', description: 'Simulated atomizer pump blockage.',
    troubleshooting: ['Power the machine off.', 'Clean the atomizer nozzle.', 'Power on and run diagnostics.'] },
  { code: 'E03', severity: 'WARNING', title: 'Over-temperature (simulated)', description: 'Simulated internal temperature above limit.',
    troubleshooting: ['Ensure ventilation around the unit.', 'Reduce intensity.', 'Restart the device.'] },
] as const;

/** Upserts the built-in manufacturer/model registry into the database. Idempotent. */
export async function syncRegistry(prisma: PrismaClient): Promise<void> {
  for (const p of BUILTIN_PROFILES) {
    const m = await prisma.manufacturer.upsert({
      where: { code: p.manufacturerCode },
      update: { name: p.manufacturerName, simulated: p.simulated },
      create: { code: p.manufacturerCode, name: p.manufacturerName, simulated: p.simulated },
    });
    const data = {
      name: p.modelName,
      protocol: p.protocol,
      connectionTypes: p.connectionTypes,
      pairingMethod: p.pairing.method,
      pairingNotes: p.pairing.notes ?? null,
      authMethod: p.authentication.method,
      authNotes: p.authentication.notes ?? null,
      capabilities: p.capabilities as unknown as Prisma.InputJsonValue,
      firmwareCompat: p.firmware.compatibleVersions ?? null,
      firmwareUpdateMethod: p.firmware.updateMethod,
      adapterId: p.adapterId,
      adapterVersion: p.adapterVersion,
      verificationStatus: p.verificationStatus,
      simulated: p.simulated,
      evidence: p.evidence,
    };
    const model = await prisma.deviceModel.upsert({
      where: { manufacturerId_code: { manufacturerId: m.id, code: p.modelCode } },
      update: data,
      create: { ...data, manufacturerId: m.id, code: p.modelCode },
    });
    if (p.simulated && p.modelCode !== 'SIM-GATEWAY') {
      for (const f of SIMULATOR_FAULT_CODES) {
        await prisma.faultCode.upsert({
          where: { modelId_code: { modelId: model.id, code: f.code } },
          update: { ...f, troubleshooting: [...f.troubleshooting] },
          create: { ...f, troubleshooting: [...f.troubleshooting], modelId: model.id },
        });
      }
    }
  }
}
