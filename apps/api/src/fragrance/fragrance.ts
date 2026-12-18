import { Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { DeviceCapabilities } from '@scent/device-core';
import { Permission } from '@scent/shared-types';
import { fragranceTypeSchema, refillSchema, z } from '@scent/validation';
import { ApiZodBody, PrismaService, UuidPipe, ZBody, badRequest, notFound } from '../common/core';
import { AccessService, Member, RequirePermissions, type MemberContext } from '../common/access';
import { AuditService } from '../audit/audit';
import { estimateConsumptionMl, summarizeDurations, type StatusPoint } from '../analytics/intervals';

@ApiTags('fragrance')
@ApiBearerAuth()
@Controller()
export class FragranceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  @Get('fragrance-types')
  @RequirePermissions(Permission.FRAGRANCE_READ)
  async types(@Member() m: MemberContext) {
    const rows = await this.prisma.fragranceType.findMany({
      where: { organizationId: m.organizationId },
      include: { _count: { select: { devices: true, refills: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => ({ ...r, deviceCount: r._count.devices, refillCount: r._count.refills }));
  }

  @Post('fragrance-types')
  @RequirePermissions(Permission.FRAGRANCE_MANAGE)
  @ApiZodBody(fragranceTypeSchema)
  async createType(@Member() m: MemberContext, @ZBody(fragranceTypeSchema) body: z.infer<typeof fragranceTypeSchema>) {
    const f = await this.prisma.fragranceType.create({ data: { ...body, organizationId: m.organizationId } });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'fragrance.created', entityType: 'FragranceType', entityId: f.id, metadata: body });
    return f;
  }

  @Patch('fragrance-types/:id')
  @RequirePermissions(Permission.FRAGRANCE_MANAGE)
  @ApiZodBody(fragranceTypeSchema.partial())
  async updateType(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @ZBody(fragranceTypeSchema.partial()) body: Record<string, string>) {
    if (!(await this.prisma.fragranceType.findFirst({ where: { id, organizationId: m.organizationId } }))) throw notFound('Fragrance');
    return this.prisma.fragranceType.update({ where: { id }, data: body });
  }

  @Delete('fragrance-types/:id')
  @RequirePermissions(Permission.FRAGRANCE_MANAGE)
  async deleteType(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    if (!(await this.prisma.fragranceType.findFirst({ where: { id, organizationId: m.organizationId } }))) throw notFound('Fragrance');
    await this.prisma.fragranceType.delete({ where: { id } });
    return { ok: true };
  }

  /** Fragrance info for a device. Measured/simulated readings and estimates are kept separate. */
  @Get('devices/:id/fragrance')
  @RequirePermissions(Permission.FRAGRANCE_READ)
  async deviceFragrance(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    await this.access.assertDevice(m, id);
    const d = await this.prisma.device.findUniqueOrThrow({ where: { id }, include: { capability: true, model: true, fragrance: true } });
    const caps = (d.capability?.capabilities ?? d.model.capabilities) as DeviceCapabilities;
    const [cartridge, lastRefill, refills] = await Promise.all([
      this.prisma.cartridge.findFirst({ where: { deviceId: id, removedAt: null }, orderBy: { installedAt: 'desc' }, include: { fragrance: true } }),
      this.prisma.refillRecord.findFirst({ where: { deviceId: id }, orderBy: { performedAt: 'desc' } }),
      this.prisma.refillRecord.findMany({ where: { deviceId: id }, orderBy: { performedAt: 'desc' }, take: 20, include: { fragrance: true, performedBy: { select: { fullName: true } } } }),
    ]);
    let estimate = null;
    if (lastRefill) {
      const since = lastRefill.performedAt;
      const [before, points] = await Promise.all([
        this.prisma.deviceStatusHistory.findFirst({ where: { deviceId: id, at: { lt: since } }, orderBy: { at: 'desc' } }),
        this.prisma.deviceStatusHistory.findMany({ where: { deviceId: id, at: { gte: since } } }),
      ]);
      const dur = summarizeDurations(before as StatusPoint | null, points as StatusPoint[], since, new Date());
      const intensity = (d.state as Record<string, unknown>)?.intensity;
      const factor = caps.intensity && typeof intensity === 'number' ? intensity / caps.intensity.max : 1;
      const usedMl = estimateConsumptionMl(dur.operatingMs, caps.consumption?.mlPerHourAtMax, factor);
      estimate = {
        source: 'ESTIMATED' as const,
        method: caps.consumption ? `operating time × ${caps.consumption.mlPerHourAtMax} ml/h at max (${caps.consumption.source === 'SIMULATED' ? 'simulator spec' : 'manufacturer spec'}) × intensity` : null,
        sinceRefillAt: since,
        operatingHours: Math.round((dur.operatingMs / 3_600_000) * 10) / 10,
        consumedMl: usedMl,
        remainingMl: usedMl !== null ? Math.max(0, Math.round((lastRefill.volumeMl - usedMl) * 10) / 10) : null,
      };
    }
    return {
      deviceId: id,
      simulated: d.simulated,
      fragrance: d.fragrance,
      liquidSensor: caps.liquidLevel
        ? { available: true, source: caps.liquidLevel.source, percent: d.liquidLevelPercent, readingSource: d.liquidLevelSource, at: d.liquidLevelAt, lowThresholdPercent: caps.liquidLevel.lowThresholdPercent }
        : { available: false, message: 'This model has no liquid-level sensor. Levels are not measured; use refill records and estimates.' },
      cartridge,
      estimate,
      refills,
    };
  }

  @Post('refill-records')
  @RequirePermissions(Permission.REFILLS_RECORD)
  @ApiZodBody(refillSchema)
  async refill(@Member() m: MemberContext, @ZBody(refillSchema) body: z.infer<typeof refillSchema>) {
    const device = await this.access.assertDevice(m, body.deviceId);
    if (body.fragranceTypeId && !(await this.prisma.fragranceType.findFirst({ where: { id: body.fragranceTypeId, organizationId: m.organizationId } }))) {
      throw badRequest('INVALID_FRAGRANCE', 'Fragrance not found');
    }
    const performedAt = body.performedAt ? new Date(body.performedAt) : new Date();
    if (performedAt > new Date(Date.now() + 60_000)) throw badRequest('FUTURE_DATE', 'Refill time cannot be in the future');
    const fragranceTypeId = body.fragranceTypeId ?? device.fragranceTypeId;
    const rec = await this.prisma.$transaction(async (tx) => {
      const r = await tx.refillRecord.create({
        data: { organizationId: m.organizationId, deviceId: device.id, fragranceTypeId, volumeMl: body.volumeMl, cartridgeReplaced: body.cartridgeReplaced, notes: body.notes, performedById: m.userId, performedAt },
      });
      await tx.maintenanceRecord.create({
        data: { organizationId: m.organizationId, deviceId: device.id, type: body.cartridgeReplaced ? 'CARTRIDGE_REPLACEMENT' : 'REFILL', notes: `${body.volumeMl} ml${body.notes ? ` — ${body.notes}` : ''}`, performedById: m.userId, performedAt },
      });
      if (body.cartridgeReplaced) {
        await tx.cartridge.updateMany({ where: { deviceId: device.id, removedAt: null }, data: { removedAt: performedAt } });
        await tx.cartridge.create({ data: { deviceId: device.id, fragranceTypeId, capacityMl: body.cartridgeCapacityMl ?? body.volumeMl, installedAt: performedAt } });
      }
      if (fragranceTypeId && fragranceTypeId !== device.fragranceTypeId) await tx.device.update({ where: { id: device.id }, data: { fragranceTypeId } });
      for (const type of body.cartridgeReplaced ? ['REFILL', 'CARTRIDGE_REPLACEMENT'] : ['REFILL']) {
        const plan = await tx.maintenancePlan.findUnique({ where: { deviceId_type: { deviceId: device.id, type: type as 'REFILL' } } });
        if (plan) await tx.maintenancePlan.update({ where: { id: plan.id }, data: { lastDoneAt: performedAt, nextDueAt: new Date(performedAt.getTime() + plan.intervalDays * 86_400_000), lastRemindedAt: null } });
      }
      return r;
    });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'refill.recorded', entityType: 'Device', entityId: device.id, metadata: { volumeMl: body.volumeMl, cartridgeReplaced: body.cartridgeReplaced } });
    return rec;
  }

  @Get('refill-records')
  @RequirePermissions(Permission.FRAGRANCE_READ)
  async refills(@Member() m: MemberContext, @Query('deviceId') deviceId?: string) {
    if (deviceId) await this.access.assertDevice(m, deviceId);
    return this.prisma.refillRecord.findMany({
      where: { organizationId: m.organizationId, ...(deviceId ? { deviceId } : { device: this.access.deviceWhere(m) }) },
      orderBy: { performedAt: 'desc' },
      take: 100,
      include: { device: { select: { id: true, name: true } }, fragrance: { select: { id: true, name: true } }, performedBy: { select: { fullName: true } } },
    });
  }
}
