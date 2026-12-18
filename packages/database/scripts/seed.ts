/**
 * Development seed. Creates DEMO accounts and SIMULATED devices only — never fake telemetry,
 * history or statistics. Dashboard numbers come from the running simulator.
 *
 * Writes .data/simulator/fleet.json (gitignored) with the simulated devices' MQTT credentials
 * and claim codes so the local simulator can connect. Dev only.
 */
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { PrismaClient, type Prisma } from '@prisma/client';
import { loadDotEnv } from '@scent/config';
import { hashSecret, randomClaimCode, randomToken } from '../src/crypto';
import { syncRegistry } from '../src/registry-sync';

const ROOT = resolve(__dirname, '../../..');
loadDotEnv(join(ROOT, '.env'));
const FLEET_FILE = process.env.SIM_FLEET_FILE ?? join(ROOT, '.data/simulator/fleet.json');
export const DEMO_PASSWORD = 'DemoPass123!';

interface FleetEntry {
  serialNumber: string;
  modelCode: string;
  claimCode: string;
  mqttUsername: string;
  mqttPassword: string;
  gatewaySerial?: string;
  claimed: boolean;
  owner?: string;
}

const prisma = new PrismaClient();

const FLEET_PLAN: Array<{ serial: string; model: string; org?: string; name?: string; location?: string; gateway?: string }> = [
  { serial: 'SIM-AP-0001', model: 'SIM-AURA-PRO', org: 'aurelia', name: 'Reception Diffuser', location: 'Reception' },
  { serial: 'SIM-AP-0002', model: 'SIM-AURA-PRO', org: 'aurelia', name: 'Spa Diffuser', location: 'Spa' },
  { serial: 'SIM-BA-0003', model: 'SIM-BASIC', org: 'aurelia', name: 'Lobby Corner Unit', location: 'Lobby' },
  { serial: 'SIM-MI-0004', model: 'SIM-MINI', org: 'aurelia', name: 'Airport Lounge Mini', location: 'Airport Lounge' },
  { serial: 'SIM-GW-0005', model: 'SIM-GATEWAY', org: 'aurelia', name: 'Airport BLE Gateway', location: 'Airport Lounge' },
  { serial: 'SIM-MI-0006', model: 'SIM-MINI', org: 'aurelia', name: 'Airport Washroom Mini', location: 'Airport Lounge', gateway: 'SIM-GW-0005' },
  { serial: 'SIM-AP-0101', model: 'SIM-AURA-PRO', org: 'home', name: 'Living Room Diffuser' },
  { serial: 'SIM-BA-0201', model: 'SIM-BASIC', org: 'northwind', name: 'Store Entrance' },
  { serial: 'SIM-AP-0901', model: 'SIM-AURA-PRO' },
  { serial: 'SIM-BA-0902', model: 'SIM-BASIC' },
  { serial: 'SIM-MI-0903', model: 'SIM-MINI' },
];

async function ensureFleetFile(): Promise<void> {
  if (existsSync(FLEET_FILE)) {
    const fleet = JSON.parse(readFileSync(FLEET_FILE, 'utf8')) as FleetEntry[];
    const known = await prisma.provisionedDevice.count({ where: { serialNumber: { in: fleet.map((f) => f.serialNumber) } } });
    if (known === fleet.length) return;
  }
  // Re-issue credentials for every simulated provisioned device (the DB only stores hashes).
  const provisioned = await prisma.provisionedDevice.findMany({ where: { simulated: true }, include: { model: true } });
  const fleet: FleetEntry[] = [];
  for (const p of provisioned) {
    const mqttPassword = randomToken(18);
    const claimCode = randomClaimCode();
    await prisma.provisionedDevice.update({
      where: { id: p.id },
      data: { mqttPasswordHash: await hashSecret(mqttPassword), ...(p.claimedAt ? {} : { claimCodeHash: await hashSecret(claimCode) }) },
    });
    const plan = FLEET_PLAN.find((f) => f.serial === p.serialNumber);
    fleet.push({
      serialNumber: p.serialNumber,
      modelCode: p.model.code,
      claimCode: p.claimedAt ? '(claimed)' : claimCode,
      mqttUsername: p.mqttUsername,
      mqttPassword,
      gatewaySerial: plan?.gateway,
      claimed: !!p.claimedAt,
    });
  }
  mkdirSync(join(FLEET_FILE, '..'), { recursive: true });
  writeFileSync(FLEET_FILE, JSON.stringify(fleet, null, 2));
  console.log(`  wrote ${FLEET_FILE} (${fleet.length} simulated devices)`);
}

async function main() {
  console.log('Syncing manufacturer/model registry…');
  await syncRegistry(prisma);

  if (await prisma.user.findUnique({ where: { email: 'owner@demo.scentos.local' } })) {
    console.log('Demo data already present — skipping demo creation.');
    await ensureFleetFile();
    return;
  }

  console.log('Creating demo accounts (DEMO DATA — development only)…');
  const passwordHash = await hashSecret(DEMO_PASSWORD);
  const now = new Date();
  const mk = (email: string, fullName: string, timezone = 'Asia/Kolkata') =>
    prisma.user.create({ data: { email, fullName, passwordHash, emailVerifiedAt: now, timezone } });
  const owner = await mk('owner@demo.scentos.local', 'Demo Owner');
  const manager = await mk('manager@demo.scentos.local', 'Demo Manager');
  const staff = await mk('staff@demo.scentos.local', 'Demo Staff');
  const individual = await mk('individual@demo.scentos.local', 'Demo Individual');
  const other = await mk('other@demo.scentos.local', 'Other Company Owner', 'Europe/London');

  const aurelia = await prisma.organization.create({
    data: { name: 'Aurelia Hotels (demo)', type: 'BUSINESS', timezone: 'Asia/Kolkata', industry: 'Hospitality' },
  });
  const home = await prisma.organization.create({ data: { name: 'My Home (demo)', type: 'PERSONAL', timezone: 'Asia/Kolkata' } });
  const northwind = await prisma.organization.create({
    data: { name: 'Northwind Retail (demo)', type: 'BUSINESS', timezone: 'Europe/London', industry: 'Retail' },
  });
  const orgs: Record<string, string> = { aurelia: aurelia.id, home: home.id, northwind: northwind.id };

  // Locations: Downtown branch → Main Tower → Lobby (→ Reception) / Spa ; Airport branch → Airport Lounge
  const loc = (name: string, type: Prisma.LocationCreateInput['type'], parentId: string | null, organizationId = aurelia.id) =>
    prisma.location.create({ data: { name, type, parentId, organizationId } });
  const downtown = await loc('Downtown Hotel', 'BRANCH', null);
  const tower = await loc('Main Tower', 'BUILDING', downtown.id);
  const lobby = await loc('Lobby', 'FLOOR', tower.id);
  const reception = await loc('Reception', 'ROOM', lobby.id);
  const spa = await loc('Spa', 'FLOOR', tower.id);
  const airport = await loc('Airport Hotel', 'BRANCH', null);
  const lounge = await loc('Airport Lounge', 'ROOM', airport.id);
  const locations: Record<string, string> = { Reception: reception.id, Spa: spa.id, Lobby: lobby.id, 'Airport Lounge': lounge.id };

  await prisma.organizationMember.create({ data: { organizationId: aurelia.id, userId: owner.id, role: 'OWNER' } });
  await prisma.organizationMember.create({
    data: { organizationId: aurelia.id, userId: manager.id, role: 'MANAGER', locations: { create: [{ locationId: downtown.id }] } },
  });
  await prisma.organizationMember.create({
    data: { organizationId: aurelia.id, userId: staff.id, role: 'STAFF', locations: { create: [{ locationId: lobby.id }] } },
  });
  await prisma.organizationMember.create({ data: { organizationId: home.id, userId: individual.id, role: 'OWNER' } });
  await prisma.organizationMember.create({ data: { organizationId: northwind.id, userId: other.id, role: 'OWNER' } });

  const fragrances = await Promise.all(
    [
      { name: 'White Tea', family: 'Fresh', supplier: 'Demo Supplier' },
      { name: 'Oud Wood', family: 'Woody', supplier: 'Demo Supplier' },
      { name: 'Citrus Breeze', family: 'Citrus', supplier: 'Demo Supplier' },
    ].map((f) => prisma.fragranceType.create({ data: { ...f, organizationId: aurelia.id } })),
  );

  console.log('Provisioning SIMULATED devices…');
  const models = await prisma.deviceModel.findMany({ where: { simulated: true } });
  const modelByCode = Object.fromEntries(models.map((m) => [m.code, m]));
  const fleet: FleetEntry[] = [];
  const deviceIds: Record<string, string> = {};
  const gatewayIds: Record<string, string> = {};
  for (const plan of FLEET_PLAN) {
    const model = modelByCode[plan.model];
    const claimCode = randomClaimCode();
    const mqttPassword = randomToken(18);
    const children = FLEET_PLAN.filter((f) => f.gateway === plan.serial).map((f) => f.serial);
    await prisma.provisionedDevice.create({
      data: {
        serialNumber: plan.serial,
        modelId: model.id,
        claimCodeHash: await hashSecret(claimCode),
        mqttUsername: `dev-${plan.serial.toLowerCase()}`,
        mqttPasswordHash: await hashSecret(mqttPassword),
        aclSerials: [plan.serial, ...children],
        simulated: true,
        claimedAt: plan.org ? now : null,
      },
    });
    fleet.push({
      serialNumber: plan.serial,
      modelCode: plan.model,
      claimCode: plan.org ? '(claimed)' : claimCode,
      mqttUsername: `dev-${plan.serial.toLowerCase()}`,
      mqttPassword,
      gatewaySerial: plan.gateway,
      claimed: !!plan.org,
      owner: plan.org,
    });
    if (plan.org) {
      const isGateway = plan.model === 'SIM-GATEWAY';
      const device = await prisma.device.create({
        data: {
          organizationId: orgs[plan.org],
          modelId: model.id,
          serialNumber: plan.serial,
          name: plan.name!,
          simulated: true,
          locationId: plan.location ? locations[plan.location] : null,
          connectionType: plan.gateway ? 'GATEWAY' : 'SIMULATED',
          gatewayId: plan.gateway ? gatewayIds[plan.gateway] : null,
          fragranceTypeId: plan.model === 'SIM-AURA-PRO' && plan.org === 'aurelia' ? fragrances[0].id : null,
          registeredById: plan.org === 'aurelia' ? owner.id : plan.org === 'home' ? individual.id : other.id,
          capability: { create: { capabilities: model.capabilities as Prisma.InputJsonValue } },
          connections: { create: { type: plan.gateway ? 'GATEWAY' : 'MQTT', address: `dev-${plan.serial.toLowerCase()}` } },
          ...(isGateway ? { asGateway: { create: { maxChildren: 8 } } } : {}),
        },
        include: { asGateway: true },
      });
      deviceIds[plan.serial] = device.id;
      if (device.asGateway) gatewayIds[plan.serial] = device.asGateway.id;
    }
  }

  const group = await prisma.deviceGroup.create({
    data: {
      organizationId: aurelia.id,
      name: 'Lobby Scenting',
      description: 'Front-of-house units',
      locationId: lobby.id,
      members: { create: [{ deviceId: deviceIds['SIM-AP-0001'] }, { deviceId: deviceIds['SIM-BA-0003'] }] },
    },
  });

  await prisma.schedule.create({
    data: {
      organizationId: aurelia.id,
      name: 'Lobby operating hours',
      type: 'DAILY',
      kind: 'NORMAL',
      executionMode: 'CLOUD',
      targetType: 'GROUP',
      targetId: group.id,
      timezone: 'Asia/Kolkata',
      enabled: true,
      createdById: owner.id,
      rules: { create: [{ position: 0, daysOfWeek: [], start: '07:00', end: '23:00', intensity: 6 }] },
    },
  });

  const in30 = new Date(now.getTime() + 30 * 86_400_000);
  await prisma.maintenancePlan.create({
    data: { organizationId: aurelia.id, deviceId: deviceIds['SIM-AP-0001'], type: 'CLEANING', intervalDays: 30, nextDueAt: in30 },
  });
  await prisma.maintenancePlan.create({
    data: { organizationId: aurelia.id, deviceId: deviceIds['SIM-AP-0002'], type: 'SERVICE', intervalDays: 90, nextDueAt: in30 },
  });

  mkdirSync(join(FLEET_FILE, '..'), { recursive: true });
  writeFileSync(FLEET_FILE, JSON.stringify(fleet, null, 2));
  console.log(`  wrote ${FLEET_FILE}`);
  console.log('\nDemo accounts (password: %s):', DEMO_PASSWORD);
  for (const u of [owner, manager, staff, individual, other]) console.log('  -', u.email);
  console.log('\nUnclaimed simulated devices for pairing tests:');
  for (const f of fleet.filter((x) => !x.claimed)) console.log(`  - ${f.serialNumber} (${f.modelCode}) claim code ${f.claimCode}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
