import { Body, Controller, Delete, Get, Injectable, Logger, OnModuleDestroy, OnModuleInit, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { MaintenanceType, Prisma } from '@scent/database';
import { Permission } from '@scent/shared-types';
import { maintenancePlanSchema, maintenanceSchema, supportRequestSchema, z } from '@scent/validation';
import { ApiZodBody, PrismaService, UuidPipe, ZBody, ZodValidationPipe, badRequest, notFound } from '../common/core';
import { AccessService, Member, RequirePermissions, type MemberContext } from '../common/access';
import { AuditService } from '../audit/audit';
import { NotificationsService } from '../notifications/notifications';

@Injectable()
export class MaintenanceReminderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Maintenance');
  private timer?: NodeJS.Timeout;
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}
  onModuleInit() {
    this.timer = setInterval(() => void this.run().catch((e) => this.logger.error(e.message)), 15 * 60_000);
    setTimeout(() => void this.run().catch((e) => this.logger.error(e.message)), 5000);
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  /** Sends one reminder per due window (due within 24h or overdue). */
  async run(now = new Date()) {
    const due = await this.prisma.maintenancePlan.findMany({
      where: { nextDueAt: { lte: new Date(now.getTime() + 86_400_000) }, OR: [{ lastRemindedAt: null }, { lastRemindedAt: { lt: new Date(now.getTime() - 7 * 86_400_000) } }] },
      include: { device: true },
    });
    for (const p of due) {
      const overdue = p.nextDueAt < now;
      await this.notifications.notify({
        organizationId: p.organizationId,
        type: 'MAINTENANCE_DUE',
        severity: overdue ? 'WARNING' : 'INFO',
        title: `${p.device.name}: ${p.type.toLowerCase().replace('_', ' ')} ${overdue ? 'overdue' : 'due soon'}`,
        body: `Scheduled every ${p.intervalDays} days. Due ${p.nextDueAt.toISOString().slice(0, 10)}.`,
        data: { deviceId: p.deviceId, planId: p.id },
        locationId: p.device.locationId,
      });
      await this.prisma.maintenancePlan.update({ where: { id: p.id }, data: { lastRemindedAt: now } });
    }
    return due.length;
  }
}

const supportUpdateSchema = z.object({ status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED']) });

@ApiTags('maintenance')
@ApiBearerAuth()
@Controller()
export class MaintenanceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get('maintenance-records')
  @RequirePermissions(Permission.MAINTENANCE_READ)
  async records(@Member() m: MemberContext, @Query('deviceId') deviceId?: string, @Query('type') type?: string) {
    if (deviceId) await this.access.assertDevice(m, deviceId);
    return this.prisma.maintenanceRecord.findMany({
      where: {
        organizationId: m.organizationId,
        ...(deviceId ? { deviceId } : { device: this.access.deviceWhere(m) }),
        ...(type ? { type: type as MaintenanceType } : {}),
      },
      orderBy: { performedAt: 'desc' },
      take: 100,
      include: { device: { select: { id: true, name: true } }, performedBy: { select: { fullName: true } } },
    });
  }

  @Post('maintenance-records')
  @RequirePermissions(Permission.MAINTENANCE_RECORD)
  @ApiZodBody(maintenanceSchema)
  async record(@Member() m: MemberContext, @ZBody(maintenanceSchema) body: z.infer<typeof maintenanceSchema>) {
    const device = await this.access.assertDevice(m, body.deviceId);
    const performedAt = body.performedAt ? new Date(body.performedAt) : new Date();
    if (performedAt > new Date(Date.now() + 60_000)) throw badRequest('FUTURE_DATE', 'Maintenance time cannot be in the future');
    const rec = await this.prisma.maintenanceRecord.create({
      data: { organizationId: m.organizationId, deviceId: device.id, type: body.type, notes: body.notes, performedById: m.userId, performedAt },
    });
    const plan = await this.prisma.maintenancePlan.findUnique({ where: { deviceId_type: { deviceId: device.id, type: body.type } } });
    if (plan) {
      await this.prisma.maintenancePlan.update({
        where: { id: plan.id },
        data: { lastDoneAt: performedAt, nextDueAt: new Date(performedAt.getTime() + plan.intervalDays * 86_400_000), lastRemindedAt: null },
      });
    }
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'maintenance.recorded', entityType: 'Device', entityId: device.id, metadata: { type: body.type } });
    return rec;
  }

  @Get('maintenance-plans')
  @RequirePermissions(Permission.MAINTENANCE_READ)
  plans(@Member() m: MemberContext, @Query('deviceId') deviceId?: string) {
    return this.prisma.maintenancePlan.findMany({
      where: { organizationId: m.organizationId, device: this.access.deviceWhere(m), ...(deviceId ? { deviceId } : {}) },
      orderBy: { nextDueAt: 'asc' },
      include: { device: { select: { id: true, name: true, simulated: true } } },
    });
  }

  @Post('maintenance-plans')
  @RequirePermissions(Permission.DEVICES_CONFIGURE)
  @ApiZodBody(maintenancePlanSchema)
  async createPlan(@Member() m: MemberContext, @ZBody(maintenancePlanSchema) body: z.infer<typeof maintenancePlanSchema>) {
    const device = await this.access.assertDevice(m, body.deviceId);
    const last = await this.prisma.maintenanceRecord.findFirst({ where: { deviceId: device.id, type: body.type }, orderBy: { performedAt: 'desc' } });
    const base = last?.performedAt ?? new Date();
    return this.prisma.maintenancePlan.upsert({
      where: { deviceId_type: { deviceId: device.id, type: body.type } },
      update: { intervalDays: body.intervalDays, nextDueAt: new Date(base.getTime() + body.intervalDays * 86_400_000), lastRemindedAt: null },
      create: { organizationId: m.organizationId, deviceId: device.id, type: body.type, intervalDays: body.intervalDays, lastDoneAt: last?.performedAt, nextDueAt: new Date(base.getTime() + body.intervalDays * 86_400_000) },
    });
  }

  @Delete('maintenance-plans/:id')
  @RequirePermissions(Permission.DEVICES_CONFIGURE)
  async deletePlan(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const p = await this.prisma.maintenancePlan.findFirst({ where: { id, organizationId: m.organizationId } });
    if (!p) throw notFound('Plan');
    await this.access.assertDevice(m, p.deviceId);
    await this.prisma.maintenancePlan.delete({ where: { id } });
    return { ok: true };
  }

  @Get('fault-codes')
  @RequirePermissions(Permission.MAINTENANCE_READ)
  faultCodes(@Query('modelId') modelId?: string) {
    return this.prisma.faultCode.findMany({ where: modelId ? { modelId } : {}, include: { model: { select: { name: true, code: true } } }, orderBy: [{ modelId: 'asc' }, { code: 'asc' }] });
  }

  /** Troubleshooting guide for a device: active fault, model fault table, warranty, last service. */
  @Get('devices/:id/troubleshooting')
  @RequirePermissions(Permission.MAINTENANCE_READ)
  async troubleshooting(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const d = await this.access.assertDevice(m, id);
    const [faults, lastService, openRequests] = await Promise.all([
      this.prisma.faultCode.findMany({ where: { modelId: d.modelId }, orderBy: { code: 'asc' } }),
      this.prisma.maintenanceRecord.findFirst({ where: { deviceId: id, type: { in: ['SERVICE', 'REPAIR'] } }, orderBy: { performedAt: 'desc' } }),
      this.prisma.supportRequest.findMany({ where: { deviceId: id, status: { not: 'RESOLVED' } } }),
    ]);
    const generalSteps = [
      'Confirm the device is powered and its status light is on.',
      d.connectionState === 'ONLINE' ? 'The device is online.' : 'The device is offline: check power and network, then use Reconnect.',
      'Run diagnostics from the device page to check connectivity and recent failures.',
    ];
    return {
      simulated: d.simulated,
      activeFault: d.errorCode ? faults.find((f) => f.code === d.errorCode) ?? { code: d.errorCode, title: 'Unknown fault code', troubleshooting: ['Contact the manufacturer with this code.'] } : null,
      faultTable: faults,
      generalSteps,
      warranty: { purchaseDate: d.purchaseDate, warrantyUntil: d.warrantyUntil, inWarranty: d.warrantyUntil ? d.warrantyUntil >= new Date() : null },
      lastService,
      openRequests,
      firmware: { version: d.firmwareVersion, updateMethod: d.model.firmwareUpdateMethod, note: 'Firmware updates are only performed through manufacturer-approved processes.' },
    };
  }

  @Get('support-requests')
  @RequirePermissions(Permission.MAINTENANCE_READ)
  support(@Member() m: MemberContext, @Query('status') status?: string) {
    return this.prisma.supportRequest.findMany({
      where: {
        organizationId: m.organizationId,
        ...(status ? { status: status as 'OPEN' } : {}),
        OR: [{ deviceId: null }, { device: this.access.deviceWhere(m) }],
      },
      orderBy: { createdAt: 'desc' },
      include: { device: { select: { id: true, name: true } }, reportedBy: { select: { fullName: true } } },
    });
  }

  @Post('support-requests')
  @RequirePermissions(Permission.SUPPORT_REPORT)
  @ApiZodBody(supportRequestSchema)
  async report(@Member() m: MemberContext, @ZBody(supportRequestSchema) body: z.infer<typeof supportRequestSchema>) {
    let locationId: string | null = null;
    if (body.deviceId) locationId = (await this.access.assertDevice(m, body.deviceId)).locationId;
    const r = await this.prisma.supportRequest.create({ data: { ...body, organizationId: m.organizationId, reportedById: m.userId } });
    await this.notifications.notify({
      organizationId: m.organizationId, type: 'SUPPORT_REQUEST', severity: body.severity, title: `Problem reported: ${body.subject}`,
      body: body.description.slice(0, 200), data: { supportRequestId: r.id, deviceId: body.deviceId }, roles: ['OWNER', 'MANAGER'], locationId: body.deviceId ? locationId : undefined,
    });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'support.reported', entityType: 'SupportRequest', entityId: r.id });
    return r;
  }

  @Patch('support-requests/:id')
  @RequirePermissions(Permission.DEVICES_MANAGE)
  async updateSupport(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @Body(new ZodValidationPipe(supportUpdateSchema)) body: { status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' }) {
    const r = await this.prisma.supportRequest.findFirst({ where: { id, organizationId: m.organizationId } });
    if (!r) throw notFound('Support request');
    if (r.deviceId) await this.access.assertDevice(m, r.deviceId);
    return this.prisma.supportRequest.update({ where: { id }, data: body as Prisma.SupportRequestUpdateInput });
  }
}
