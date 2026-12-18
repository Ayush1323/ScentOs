import { Controller, Delete, Get, Injectable, Logger, OnModuleInit, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@scent/database';
import { Permission, type Role } from '@scent/shared-types';
import { z } from '@scent/validation';
import { ApiZodBody, PrismaService, UuidPipe, ZBody, notFound } from '../common/core';
import { AccessService, Member, RequirePermissions, type MemberContext } from '../common/access';
import { AuditService } from '../audit/audit';
import { CommandEngine } from '../device-commands/command-engine';
import { IotService, type DomainEvent } from '../iot/iot.service';
import { NotificationsService } from '../notifications/notifications';

const ruleSchema = z.object({
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean().default(true),
  trigger: z.object({ type: z.enum(['DEVICE_OFFLINE', 'DEVICE_ONLINE', 'DEVICE_ERROR', 'LOW_LIQUID']) }),
  action: z.discriminatedUnion('type', [
    z.object({ type: z.literal('NOTIFY'), roles: z.array(z.enum(['OWNER', 'MANAGER', 'STAFF'])).min(1), message: z.string().max(200).optional() }),
    z.object({ type: z.literal('COMMAND'), action: z.enum(['power.set', 'intensity.set', 'pause', 'resume']), params: z.record(z.unknown()).default({}) }),
  ]),
  groupId: z.string().uuid().nullable().optional(),
  locationId: z.string().uuid().nullable().optional(),
});
type RuleInput = z.infer<typeof ruleSchema>;
const COOLDOWN_MS = 5 * 60_000;

@Injectable()
export class AutomationService implements OnModuleInit {
  private readonly logger = new Logger('Automation');
  constructor(
    private readonly prisma: PrismaService,
    private readonly iot: IotService,
    private readonly access: AccessService,
    private readonly commands: CommandEngine,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.iot.domainEvents.on('event', (e: DomainEvent) => void this.evaluate(e).catch((err) => this.logger.error(err.message)));
  }

  async evaluate(e: DomainEvent) {
    const rules = await this.prisma.automationRule.findMany({ where: { organizationId: e.organizationId, enabled: true } });
    for (const r of rules) {
      if ((r.trigger as { type: string }).type !== e.type) continue;
      if (r.lastFiredAt && Date.now() - r.lastFiredAt.getTime() < COOLDOWN_MS) continue;
      if (r.groupId && !(await this.prisma.deviceGroupMember.findUnique({ where: { groupId_deviceId: { groupId: r.groupId, deviceId: e.deviceId } } }))) continue;
      if (r.locationId) {
        const scope = await this.access.expandLocations(e.organizationId, [r.locationId]);
        if (!e.locationId || !scope.has(e.locationId)) continue;
      }
      const action = r.action as { type: 'NOTIFY'; roles: Role[]; message?: string } | { type: 'COMMAND'; action: string; params: Record<string, unknown> };
      const device = await this.prisma.device.findUnique({ where: { id: e.deviceId } });
      if (action.type === 'NOTIFY') {
        await this.notifications.notify({
          organizationId: e.organizationId, type: e.type === 'LOW_LIQUID' ? 'LOW_LIQUID' : e.type === 'DEVICE_ERROR' ? 'DEVICE_ERROR' : e.type,
          severity: e.type === 'DEVICE_ONLINE' ? 'INFO' : 'WARNING', title: `Automation "${r.name}": ${device?.name ?? 'device'}`,
          body: action.message ?? `${e.type.replace('_', ' ').toLowerCase()}${e.code ? ` (${e.code})` : ''}`, roles: action.roles,
          data: { deviceId: e.deviceId, ruleId: r.id }, locationId: e.locationId,
        });
      } else {
        await this.commands
          .request({ organizationId: e.organizationId, deviceId: e.deviceId, action: action.action, params: action.params, source: 'SYSTEM' })
          .catch((err) => this.logger.warn(`Rule ${r.id} command rejected: ${err.message}`));
      }
      await this.prisma.automationRule.update({ where: { id: r.id }, data: { lastFiredAt: new Date() } });
    }
  }
}

@ApiTags('automation')
@ApiBearerAuth()
@Controller('automation-rules')
export class AutomationController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions(Permission.SCHEDULES_READ)
  list(@Member() m: MemberContext) {
    return this.prisma.automationRule.findMany({ where: { organizationId: m.organizationId }, orderBy: { createdAt: 'desc' } });
  }

  private async checkScope(m: MemberContext, body: Partial<RuleInput>) {
    if (body.groupId) {
      const g = await this.prisma.deviceGroup.findFirst({ where: { id: body.groupId, organizationId: m.organizationId } });
      if (!g || !this.access.canSeeLocation(m, g.locationId)) throw notFound('Group');
    }
    if (body.locationId) this.access.assertLocationAssignable(m, body.locationId);
    else if (m.locationScope && !body.groupId) this.access.assertLocationAssignable(m, null);
  }

  @Post()
  @RequirePermissions(Permission.SCHEDULES_MANAGE)
  @ApiZodBody(ruleSchema)
  async create(@Member() m: MemberContext, @ZBody(ruleSchema) body: RuleInput) {
    await this.checkScope(m, body);
    const r = await this.prisma.automationRule.create({
      data: { ...body, trigger: body.trigger as Prisma.InputJsonValue, action: body.action as Prisma.InputJsonValue, organizationId: m.organizationId },
    });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'automation.created', entityType: 'AutomationRule', entityId: r.id, metadata: { name: r.name } });
    return r;
  }

  @Patch(':id')
  @RequirePermissions(Permission.SCHEDULES_MANAGE)
  @ApiZodBody(ruleSchema.partial())
  async update(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @ZBody(ruleSchema.partial()) body: Partial<RuleInput>) {
    if (!(await this.prisma.automationRule.findFirst({ where: { id, organizationId: m.organizationId } }))) throw notFound('Rule');
    await this.checkScope(m, body);
    return this.prisma.automationRule.update({
      where: { id },
      data: { ...body, trigger: body.trigger as Prisma.InputJsonValue | undefined, action: body.action as Prisma.InputJsonValue | undefined },
    });
  }

  @Delete(':id')
  @RequirePermissions(Permission.SCHEDULES_MANAGE)
  async remove(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const r = await this.prisma.automationRule.deleteMany({ where: { id, organizationId: m.organizationId } });
    if (!r.count) throw notFound('Rule');
    return { ok: true };
  }
}
