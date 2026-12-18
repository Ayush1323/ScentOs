import { Body, Controller, Delete, Get, HttpCode, Injectable, Logger, OnModuleDestroy, OnModuleInit, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Schedule, ScheduleRule } from '@scent/database';
import {
  detectConflicts,
  isValidTimezone,
  nextOccurrences,
  resolveDesiredState,
  selfOverlaps,
  validateDeviceScheduleSlots,
  type DeviceCapabilities,
  type ScheduleDef,
} from '@scent/device-core';
import { Permission, type CommandStatus } from '@scent/shared-types';
import { scheduleSchema, z, type ScheduleInput } from '@scent/validation';
import { ApiZodBody, ConfigService, PrismaService, UuidPipe, ZBody, ZodValidationPipe, badRequest, conflict, notFound } from '../common/core';
import { AccessService, Member, RequirePermissions, type MemberContext } from '../common/access';
import { AuditService } from '../audit/audit';
import { CommandEngine } from '../device-commands/command-engine';
import { NotificationsService } from '../notifications/notifications';

type ScheduleWithRules = Schedule & { rules: ScheduleRule[] };

export function toDef(s: ScheduleWithRules): ScheduleDef {
  return {
    id: s.id,
    name: s.name,
    type: s.type,
    kind: s.kind,
    timezone: s.timezone,
    enabled: s.enabled && !s.isTemplate,
    startDate: s.startDate,
    endDate: s.endDate,
    slots: [...s.rules].sort((a, b) => a.position - b.position).map((r) => ({ daysOfWeek: r.daysOfWeek, start: r.start, end: r.end, intensity: r.intensity, mode: r.mode })),
  };
}

@Injectable()
export class ScheduleTargets {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  async deviceIds(organizationId: string, targetType: string, targetId: string): Promise<string[]> {
    if (targetType === 'DEVICE') return (await this.prisma.device.findMany({ where: { id: targetId, organizationId }, select: { id: true } })).map((d) => d.id);
    if (targetType === 'GROUP') return (await this.prisma.deviceGroupMember.findMany({ where: { groupId: targetId, group: { organizationId } }, select: { deviceId: true } })).map((d) => d.deviceId);
    const subtree = await this.access.expandLocations(organizationId, [targetId]);
    return (await this.prisma.device.findMany({ where: { organizationId, locationId: { in: [...subtree] } }, select: { id: true } })).map((d) => d.id);
  }

  /** Verifies the target exists in the organization and is visible to the member. */
  async assertTarget(m: MemberContext, targetType: string, targetId: string) {
    if (targetType === 'DEVICE') return this.access.assertDevice(m, targetId);
    if (targetType === 'GROUP') {
      const g = await this.prisma.deviceGroup.findFirst({ where: { id: targetId, organizationId: m.organizationId } });
      if (!g || !this.access.canSeeLocation(m, g.locationId)) throw notFound('Group');
      return g;
    }
    const l = await this.prisma.location.findFirst({ where: { id: targetId, organizationId: m.organizationId } });
    if (!l || !this.access.canSeeLocation(m, l.id)) throw notFound('Location');
    return l;
  }
}

/** Cloud-side schedule executor. State-based: re-evaluates desired state every tick (DST/timezone safe). */
@Injectable()
export class SchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Scheduler');
  private timer?: NodeJS.Timeout;
  /** Ticks run strictly one after another; a tick requested during another is queued, never dropped. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly targets: ScheduleTargets,
    private readonly commands: CommandEngine,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.commands.events.on('terminal', (cmd) => void this.onCommandTerminal(cmd).catch((e) => this.logger.error(e.message)));
    if (this.config.get('SCHEDULER_ENABLED')) {
      this.timer = setInterval(() => void this.tick().catch((e) => this.logger.error(e.stack)), this.config.get('SCHEDULER_TICK_MS'));
      setTimeout(() => void this.tick().catch((e) => this.logger.error(e.stack)), 3000);
    }
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  tick(now?: Date): Promise<{ evaluated: number; commands: number }> {
    const run = this.queue.then(() => this.runTick(now ?? new Date()));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async runTick(now: Date): Promise<{ evaluated: number; commands: number }> {
    {
      const schedules = await this.prisma.schedule.findMany({ where: { enabled: true, isTemplate: false, executionMode: 'CLOUD' }, include: { rules: true } });
      const byDevice = new Map<string, { orgId: string; defs: ScheduleDef[] }>();
      for (const s of schedules) {
        for (const deviceId of await this.targets.deviceIds(s.organizationId, s.targetType, s.targetId)) {
          const entry = byDevice.get(deviceId) ?? { orgId: s.organizationId, defs: [] };
          entry.defs.push(toDef(s));
          byDevice.set(deviceId, entry);
        }
      }
      let issued = 0;
      for (const [deviceId, { orgId, defs }] of byDevice) issued += await this.applyDevice(orgId, deviceId, defs, now);
      return { evaluated: byDevice.size, commands: issued };
    }
  }

  private async applyDevice(organizationId: string, deviceId: string, defs: ScheduleDef[], now: Date): Promise<number> {
    const desired = resolveDesiredState(defs, now);
    if (!desired) return 0;
    const [current, device] = await Promise.all([
      this.prisma.scheduleDeviceState.findUnique({ where: { deviceId } }),
      this.prisma.device.findUnique({ where: { id: deviceId }, include: { capability: true, model: true } }),
    ]);
    if (!device) return 0;
    const unchanged = current && current.desiredOn === desired.on && (current.intensity ?? null) === (desired.intensity ?? null) && current.scheduleId === desired.scheduleId;
    if (unchanged) {
      // Drift correction: the device may have rebooted, been switched manually or lost state.
      // Re-apply only when its confirmed state differs, it is online, and no schedule command is in flight.
      const st = (device.state ?? {}) as Record<string, unknown>;
      const drifted = device.connectionState === 'ONLINE' && typeof st.power === 'boolean' && st.power !== desired.on;
      if (!drifted) return 0;
      const inFlight = await this.prisma.deviceCommand.count({
        where: { deviceId, source: 'SCHEDULE', status: { in: ['PENDING', 'QUEUED', 'SENT', 'ACKNOWLEDGED'] } },
      });
      if (inFlight) return 0;
      this.logger.log(`Device ${device.name} drifted from schedule (power=${String(st.power)}), re-applying`);
    }
    await this.prisma.scheduleDeviceState.upsert({
      where: { deviceId },
      update: { scheduleId: desired.scheduleId, desiredOn: desired.on, intensity: desired.intensity ?? null, occurrenceKey: desired.occurrenceKey, appliedAt: now },
      create: { deviceId, scheduleId: desired.scheduleId, desiredOn: desired.on, intensity: desired.intensity ?? null, occurrenceKey: desired.occurrenceKey, appliedAt: now },
    });
    const caps = (device.capability?.capabilities ?? device.model.capabilities) as DeviceCapabilities;
    const state = (device.state ?? {}) as Record<string, unknown>;
    const actions: Array<{ action: string; params: Record<string, unknown> }> = [];
    if (caps.power && (state.power !== desired.on || !current)) actions.push({ action: 'power.set', params: { on: desired.on } });
    if (desired.on && desired.intensity != null && caps.intensity) {
      const level = Math.min(caps.intensity.max, Math.max(caps.intensity.min, desired.intensity));
      if (state.intensity !== level) actions.push({ action: 'intensity.set', params: { level } });
    }
    if (!actions.length) {
      await this.prisma.scheduleExecution.create({
        data: { scheduleId: desired.scheduleId, deviceId, occurrenceKey: desired.occurrenceKey, desiredOn: desired.on, intensity: desired.intensity ?? null, status: 'SUCCEEDED', detail: 'Device already in the scheduled state', at: now },
      });
      return 0;
    }
    for (const a of actions) {
      try {
        const cmd = await this.commands.request({
          organizationId, deviceId, action: a.action, params: a.params, source: 'SCHEDULE', scheduleId: desired.scheduleId,
          idempotencyKey: `sch:${desired.scheduleId}:${desired.occurrenceKey ?? 'off'}:${a.action}:${now.toISOString().slice(0, 16)}`,
        });
        await this.prisma.scheduleExecution.create({
          data: { scheduleId: desired.scheduleId, deviceId, occurrenceKey: desired.occurrenceKey, desiredOn: desired.on, intensity: desired.intensity ?? null, commandId: cmd.id, status: cmd.status, detail: a.action, at: now },
        });
        if (['FAILED', 'TIMED_OUT'].includes(cmd.status)) await this.onCommandTerminal(cmd);
      } catch (e) {
        await this.prisma.scheduleExecution.create({
          data: { scheduleId: desired.scheduleId, deviceId, occurrenceKey: desired.occurrenceKey, desiredOn: desired.on, status: 'FAILED', detail: (e as Error).message, at: now },
        });
      }
    }
    return actions.length;
  }

  private async onCommandTerminal(cmd: { id: string; scheduleId: string | null; status: string; errorMessage: string | null; deviceId: string; organizationId: string }) {
    if (!cmd.scheduleId) return;
    await this.prisma.scheduleExecution.updateMany({ where: { commandId: cmd.id }, data: { status: cmd.status as CommandStatus, detail: cmd.errorMessage ?? undefined } });
    if (cmd.status === 'FAILED' || cmd.status === 'TIMED_OUT') {
      const [schedule, device] = await Promise.all([
        this.prisma.schedule.findUnique({ where: { id: cmd.scheduleId } }),
        this.prisma.device.findUnique({ where: { id: cmd.deviceId } }),
      ]);
      // Forget the applied state so the next tick retries the schedule.
      await this.prisma.scheduleDeviceState.deleteMany({ where: { deviceId: cmd.deviceId } });
      await this.notifications.notify({
        organizationId: cmd.organizationId, type: 'SCHEDULE_FAILURE', severity: 'WARNING',
        title: `Schedule "${schedule?.name ?? ''}" could not run on ${device?.name ?? 'a device'}`,
        body: cmd.errorMessage ?? 'The device did not confirm the scheduled change.',
        data: { scheduleId: cmd.scheduleId, deviceId: cmd.deviceId, commandId: cmd.id }, locationId: device?.locationId ?? null,
      });
    }
  }
}

const applyTemplateSchema = z.object({ targetType: z.enum(['DEVICE', 'GROUP', 'LOCATION']), targetId: z.string().uuid(), name: z.string().min(1).max(80).optional() });

@ApiTags('schedules')
@ApiBearerAuth()
@Controller('schedules')
export class SchedulesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly targets: ScheduleTargets,
    private readonly commands: CommandEngine,
    private readonly scheduler: SchedulerService,
    private readonly audit: AuditService,
  ) {}

  private async visibleSchedule(m: MemberContext, id: string) {
    const s = await this.prisma.schedule.findFirst({ where: { id, organizationId: m.organizationId }, include: { rules: true } });
    if (!s) throw notFound('Schedule');
    await this.targets.assertTarget(m, s.targetType, s.targetId).catch(() => {
      throw notFound('Schedule');
    });
    return s;
  }

  private async validate(m: MemberContext, input: ScheduleInput, excludeId?: string) {
    if (!isValidTimezone(input.timezone)) throw badRequest('INVALID_TIMEZONE', `Unknown timezone "${input.timezone}"`);
    await this.targets.assertTarget(m, input.targetType, input.targetId);
    const def: ScheduleDef = { id: excludeId ?? 'new', type: input.type, kind: input.kind, timezone: input.timezone, enabled: input.enabled, startDate: input.startDate, endDate: input.endDate, slots: input.slots };
    if (selfOverlaps(def)) throw badRequest('SLOTS_OVERLAP', 'Two time slots in this schedule overlap');
    const deviceIds = await this.targets.deviceIds(m.organizationId, input.targetType, input.targetId);

    if (input.executionMode === 'DEVICE') {
      if (input.kind !== 'NORMAL') throw badRequest('DEVICE_SCHEDULE_UNSUPPORTED', 'Holiday and override schedules run in the cloud only');
      if (input.type === 'ONE_TIME') throw badRequest('DEVICE_SCHEDULE_UNSUPPORTED', 'Device-side schedules must repeat (daily or weekly)');
      const devices = await this.prisma.device.findMany({ where: { id: { in: deviceIds } }, include: { capability: true, model: true } });
      const slots = this.deviceSlots(input);
      for (const d of devices) {
        const v = validateDeviceScheduleSlots((d.capability?.capabilities ?? d.model.capabilities) as DeviceCapabilities, slots);
        if (!v.ok) throw badRequest(v.code, `${d.name}: ${v.message}`);
      }
    }

    if (!input.isTemplate && input.enabled && !input.allowConflicts) {
      const others = await this.prisma.schedule.findMany({
        where: { organizationId: m.organizationId, enabled: true, isTemplate: false, kind: input.kind, ...(excludeId ? { id: { not: excludeId } } : {}) },
        include: { rules: true },
      });
      const conflicts = [];
      for (const o of others) {
        const theirDevices = await this.targets.deviceIds(m.organizationId, o.targetType, o.targetId);
        if (!theirDevices.some((d) => deviceIds.includes(d))) continue;
        const c = detectConflicts(def, toDef(o));
        if (c.length) conflicts.push({ scheduleId: o.id, name: o.name, firstOverlap: c[0] });
      }
      if (conflicts.length) throw conflict('SCHEDULE_CONFLICT', `This schedule overlaps with ${conflicts.map((c) => `"${c.name}"`).join(', ')}`, conflicts);
    }
    return deviceIds;
  }

  private deviceSlots(input: Pick<ScheduleInput, 'type' | 'slots'>) {
    return input.slots.map((s) => ({
      daysOfWeek: input.type === 'DAILY' || !s.daysOfWeek.length ? [1, 2, 3, 4, 5, 6, 7] : s.daysOfWeek,
      start: s.start,
      end: s.end,
      ...(s.intensity != null ? { intensity: s.intensity } : {}),
    }));
  }

  /** Pushes a DEVICE-mode schedule to every target device (each outcome tracked as a command). */
  private async pushToDevices(m: MemberContext, s: ScheduleWithRules, deviceIds: string[], clear = false) {
    const slots = this.deviceSlots({ type: s.type, slots: toDef(s).slots.map((x) => ({ ...x, daysOfWeek: x.daysOfWeek, intensity: x.intensity ?? undefined, mode: x.mode ?? undefined })) as ScheduleInput['slots'] });
    const results = [];
    for (const deviceId of deviceIds) {
      try {
        const cmd = await this.commands.request({
          organizationId: m.organizationId, deviceId, source: 'SCHEDULE', scheduleId: s.id, requestedById: m.userId,
          action: clear ? 'schedule.clear' : 'schedule.set', params: clear ? {} : { timezone: s.timezone, slots },
        });
        results.push({ deviceId, commandId: cmd.id, status: cmd.status });
      } catch (e) {
        results.push({ deviceId, commandId: null, status: 'REJECTED', error: (e as Error).message });
      }
    }
    await this.prisma.schedule.update({ where: { id: s.id }, data: { deviceSyncStatus: results.every((r) => r.commandId) ? 'SENT' : 'PARTIAL' } });
    return results;
  }

  private rulesData(slots: ScheduleInput['slots']) {
    return slots.map((r, i) => ({ position: i, daysOfWeek: r.daysOfWeek, start: r.start, end: r.end, intensity: r.intensity ?? null, mode: r.mode ?? null }));
  }

  @Get()
  @RequirePermissions(Permission.SCHEDULES_READ)
  async list(@Member() m: MemberContext, @Query('targetType') targetType?: string, @Query('targetId') targetId?: string, @Query('templates') templates?: string) {
    const rows = await this.prisma.schedule.findMany({
      where: {
        organizationId: m.organizationId,
        ...(targetType ? { targetType: targetType as 'DEVICE' } : {}),
        ...(targetId ? { targetId } : {}),
        ...(templates === 'true' ? { isTemplate: true } : templates === 'false' ? { isTemplate: false } : {}),
      },
      include: { rules: true },
      orderBy: [{ isTemplate: 'asc' }, { name: 'asc' }],
    });
    const visible = [];
    for (const s of rows) {
      try {
        const target = await this.targets.assertTarget(m, s.targetType, s.targetId);
        visible.push({ ...s, targetName: (target as { name: string }).name, next: nextOccurrences(toDef(s), new Date(), 1).map((o) => ({ start: o.start.toISO(), end: o.end.toISO() }))[0] ?? null });
      } catch {
        /* outside member scope */
      }
    }
    return visible;
  }

  @Get('upcoming')
  @RequirePermissions(Permission.SCHEDULES_READ)
  async upcoming(@Member() m: MemberContext) {
    const list = await this.list(m, undefined, undefined, 'false');
    const out = [];
    for (const s of list.filter((x) => x.enabled)) {
      for (const o of nextOccurrences(toDef(s), new Date(), 3, 7)) {
        out.push({ scheduleId: s.id, name: s.name, kind: s.kind, targetType: s.targetType, targetName: s.targetName, start: o.start.toISO(), end: o.end.toISO(), intensity: o.intensity ?? null });
      }
    }
    return out.sort((a, b) => a.start!.localeCompare(b.start!)).slice(0, 10);
  }

  @Post()
  @RequirePermissions(Permission.SCHEDULES_MANAGE)
  @ApiZodBody(scheduleSchema)
  async create(@Member() m: MemberContext, @ZBody(scheduleSchema) input: ScheduleInput) {
    const deviceIds = await this.validate(m, input);
    const { slots, allowConflicts: _a, ...data } = input;
    const s = await this.prisma.schedule.create({ data: { ...data, organizationId: m.organizationId, createdById: m.userId, rules: { create: this.rulesData(slots) } }, include: { rules: true } });
    const deviceSync = s.executionMode === 'DEVICE' && !s.isTemplate && s.enabled ? await this.pushToDevices(m, s, deviceIds) : null;
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'schedule.created', entityType: 'Schedule', entityId: s.id, metadata: { name: s.name, kind: s.kind, targetType: s.targetType } });
    if (s.executionMode === 'CLOUD' && s.enabled) void this.scheduler.tick();
    return { ...s, deviceSync };
  }

  @Get(':id')
  @RequirePermissions(Permission.SCHEDULES_READ)
  async get(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const s = await this.visibleSchedule(m, id);
    const deviceIds = await this.targets.deviceIds(m.organizationId, s.targetType, s.targetId);
    const devices = await this.prisma.device.findMany({ where: { id: { in: deviceIds } }, select: { id: true, name: true, simulated: true, connectionState: true } });
    return { ...s, devices, next: nextOccurrences(toDef(s), new Date(), 5).map((o) => ({ start: o.start.toISO(), end: o.end.toISO(), intensity: o.intensity ?? null })) };
  }

  @Patch(':id')
  @RequirePermissions(Permission.SCHEDULES_MANAGE)
  async update(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @Body() raw: Record<string, unknown>) {
    const existing = await this.visibleSchedule(m, id);
    const merged = new ZodValidationPipe(scheduleSchema).transform({
      name: existing.name, type: existing.type, kind: existing.kind, executionMode: existing.executionMode, targetType: existing.targetType,
      targetId: existing.targetId, timezone: existing.timezone, enabled: existing.enabled, startDate: existing.startDate, endDate: existing.endDate,
      isTemplate: existing.isTemplate, slots: toDef(existing).slots.map((x) => ({ ...x, intensity: x.intensity ?? undefined, mode: x.mode ?? undefined })),
      ...raw,
    }) as ScheduleInput;
    const deviceIds = await this.validate(m, merged, id);
    const { slots, allowConflicts: _a, ...data } = merged;
    const s = await this.prisma.schedule.update({ where: { id }, data: { ...data, rules: { deleteMany: {}, create: this.rulesData(slots) } }, include: { rules: true } });
    await this.prisma.scheduleDeviceState.deleteMany({ where: { scheduleId: id } });
    let deviceSync = null;
    if (s.executionMode === 'DEVICE' && !s.isTemplate) deviceSync = await this.pushToDevices(m, s, deviceIds, !s.enabled);
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'schedule.updated', entityType: 'Schedule', entityId: id, metadata: raw });
    if (s.executionMode === 'CLOUD') void this.scheduler.tick();
    return { ...s, deviceSync };
  }

  @Delete(':id')
  @RequirePermissions(Permission.SCHEDULES_MANAGE)
  async remove(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const s = await this.visibleSchedule(m, id);
    if (s.executionMode === 'DEVICE' && !s.isTemplate && s.enabled) {
      await this.pushToDevices(m, s, await this.targets.deviceIds(m.organizationId, s.targetType, s.targetId), true);
    }
    await this.prisma.scheduleDeviceState.deleteMany({ where: { scheduleId: id } });
    await this.prisma.schedule.delete({ where: { id } });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'schedule.deleted', entityType: 'Schedule', entityId: id, metadata: { name: s.name } });
    return { ok: true };
  }

  @Post(':id/duplicate')
  @RequirePermissions(Permission.SCHEDULES_MANAGE)
  async duplicate(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const s = await this.visibleSchedule(m, id);
    const { id: _id, createdAt: _c, updatedAt: _u, rules, deviceSyncStatus: _d, ...rest } = s;
    const copy = await this.prisma.schedule.create({
      data: { ...rest, name: `${s.name} (copy)`, enabled: false, createdById: m.userId, rules: { create: rules.map(({ id: _r, scheduleId: _s, ...r }) => r) } },
      include: { rules: true },
    });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'schedule.duplicated', entityType: 'Schedule', entityId: copy.id, metadata: { from: id } });
    return copy;
  }

  @Post(':id/apply-template')
  @RequirePermissions(Permission.SCHEDULES_MANAGE)
  @ApiZodBody(applyTemplateSchema)
  async applyTemplate(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @ZBody(applyTemplateSchema) body: z.infer<typeof applyTemplateSchema>) {
    const t = await this.visibleSchedule(m, id);
    if (!t.isTemplate) throw badRequest('NOT_A_TEMPLATE', 'This schedule is not a template');
    return this.create(m, {
      name: body.name ?? t.name.replace(/ \(template\)$/i, ''), type: t.type, kind: t.kind, executionMode: t.executionMode, targetType: body.targetType, targetId: body.targetId,
      timezone: t.timezone, enabled: true, startDate: t.startDate, endDate: t.endDate, isTemplate: false, allowConflicts: false,
      slots: toDef(t).slots.map((x) => ({ daysOfWeek: x.daysOfWeek, start: x.start, end: x.end, intensity: x.intensity ?? undefined, mode: x.mode ?? undefined })),
    });
  }

  @Get(':id/executions')
  @RequirePermissions(Permission.SCHEDULES_READ)
  async executions(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    await this.visibleSchedule(m, id);
    return this.prisma.scheduleExecution.findMany({ where: { scheduleId: id }, orderBy: { at: 'desc' }, take: 100, include: { device: { select: { id: true, name: true } } } });
  }

  /** Manually run the executor now (owners/managers; useful after editing). */
  @Post('run-now')
  @HttpCode(200)
  @RequirePermissions(Permission.SCHEDULES_MANAGE)
  runNow() {
    return this.scheduler.tick();
  }
}

