import { Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@scent/database';
import { encryptSecret } from '@scent/database';
import { BLE_IDENTIFICATION_RULES, controlsFor, type DeviceCapabilities } from '@scent/device-core';
import { Permission } from '@scent/shared-types';
import { z } from '@scent/validation';
import { ApiZodBody, ConfigService, PrismaService, UuidPipe, ZBody, notFound } from '../common/core';
import { Member, NoOrg, RequirePermissions, type MemberContext } from '../common/access';
import { AuditService } from '../audit/audit';

const discoverySchema = z.object({
  transport: z.enum(['BLE', 'WIFI_LAN_HTTP', 'MQTT']),
  name: z.string().max(100).nullable().optional(),
  rssi: z.number().int().min(-127).max(20).nullable().optional(),
  serviceUuids: z.array(z.string().max(64)).max(50).default([]),
  characteristics: z.array(z.object({ service: z.string().max(64), uuid: z.string().max(64), properties: z.array(z.string().max(32)).max(10) })).max(200).default([]),
  manufacturerData: z.string().max(512).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

const credentialSchema = z.object({ provider: z.string().min(2).max(64), label: z.string().min(1).max(64), secret: z.string().min(1).max(4096) });

@ApiTags('integrations')
@ApiBearerAuth()
@Controller('integrations')
export class IntegrationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  @NoOrg()
  @Get('manufacturers')
  async manufacturers() {
    const rows = await this.prisma.manufacturer.findMany({ include: { models: { select: { id: true, code: true, name: true, verificationStatus: true, simulated: true } } }, orderBy: { name: 'asc' } });
    return rows;
  }

  @NoOrg()
  @Get('models')
  async models(@Query('manufacturerCode') manufacturerCode?: string) {
    const rows = await this.prisma.deviceModel.findMany({ where: manufacturerCode ? { manufacturer: { code: manufacturerCode } } : {}, include: { manufacturer: true }, orderBy: { name: 'asc' } });
    return rows.map((m) => ({
      id: m.id, code: m.code, name: m.name, manufacturer: { code: m.manufacturer.code, name: m.manufacturer.name },
      protocol: m.protocol, connectionTypes: m.connectionTypes, pairingMethod: m.pairingMethod, pairingNotes: m.pairingNotes,
      authMethod: m.authMethod, firmwareCompat: m.firmwareCompat, firmwareUpdateMethod: m.firmwareUpdateMethod,
      adapterId: m.adapterId, adapterVersion: m.adapterVersion, verificationStatus: m.verificationStatus, simulated: m.simulated, evidence: m.evidence,
      capabilities: m.capabilities, controls: controlsFor(m.capabilities as DeviceCapabilities),
    }));
  }

  @NoOrg()
  @Get('capabilities')
  async capabilities(@Query('modelId') modelId?: string) {
    if (modelId) {
      const m = await this.prisma.deviceModel.findUnique({ where: { id: modelId } });
      if (!m) throw notFound('Model');
      return { modelId, capabilities: m.capabilities, controls: controlsFor(m.capabilities as DeviceCapabilities), verificationStatus: m.verificationStatus };
    }
    return {
      capabilityKeys: ['power', 'intensity', 'modes', 'pauseResume', 'workDuration', 'interval', 'fan', 'deviceSchedules', 'liquidLevel', 'consumption', 'restart', 'resetConfig', 'diagnostics', 'firmwareInfo', 'telemetry'],
      verificationStatuses: ['DOCUMENTED', 'IMPLEMENTED', 'SIMULATOR_TESTED', 'HARDWARE_TESTED', 'VERIFIED', 'BLOCKED'],
      bleIdentificationRules: BLE_IDENTIFICATION_RULES.length,
    };
  }

  /** Hardware discovery: the app uploads what it observed from an unidentified device (never commands). */
  @Post('discovery-reports')
  @RequirePermissions(Permission.DEVICES_MANAGE)
  @ApiZodBody(discoverySchema)
  async report(@Member() m: MemberContext, @ZBody(discoverySchema) body: z.infer<typeof discoverySchema>) {
    const r = await this.prisma.hardwareDiscoveryReport.create({
      data: { ...body, characteristics: body.characteristics as Prisma.InputJsonValue, organizationId: m.organizationId, userId: m.userId },
    });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'hardware.discovery_report', entityType: 'HardwareDiscoveryReport', entityId: r.id });
    return r;
  }

  @Get('discovery-reports')
  @RequirePermissions(Permission.DEVICES_MANAGE)
  reports(@Member() m: MemberContext) {
    return this.prisma.hardwareDiscoveryReport.findMany({ where: { organizationId: m.organizationId }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  /** Integration credentials (e.g. a manufacturer cloud API key) — stored AES-256-GCM encrypted, never returned. */
  @Get('credentials')
  @RequirePermissions(Permission.ORG_MANAGE)
  credentials(@Member() m: MemberContext) {
    return this.prisma.integrationCredential.findMany({ where: { organizationId: m.organizationId }, select: { id: true, provider: true, label: true, createdAt: true, updatedAt: true } });
  }

  @Post('credentials')
  @RequirePermissions(Permission.ORG_MANAGE)
  @ApiZodBody(credentialSchema)
  async storeCredential(@Member() m: MemberContext, @ZBody(credentialSchema) body: z.infer<typeof credentialSchema>) {
    const enc = encryptSecret(body.secret, this.config.get('CREDENTIAL_ENCRYPTION_KEY'));
    const row = await this.prisma.integrationCredential.upsert({
      where: { organizationId_provider_label: { organizationId: m.organizationId, provider: body.provider, label: body.label } },
      update: enc,
      create: { ...enc, organizationId: m.organizationId, provider: body.provider, label: body.label },
      select: { id: true, provider: true, label: true, createdAt: true, updatedAt: true },
    });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'credential.stored', entityType: 'IntegrationCredential', entityId: row.id, metadata: { provider: body.provider, label: body.label } });
    return row;
  }

  @Delete('credentials/:id')
  @RequirePermissions(Permission.ORG_MANAGE)
  async deleteCredential(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const r = await this.prisma.integrationCredential.deleteMany({ where: { id, organizationId: m.organizationId } });
    if (!r.count) throw notFound('Credential');
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'credential.deleted', entityType: 'IntegrationCredential', entityId: id });
    return { ok: true };
  }
}

