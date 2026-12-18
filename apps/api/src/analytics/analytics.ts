import { Controller, Get, Injectable, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import PDFDocument from 'pdfkit';
import type { DeviceCapabilities } from '@scent/device-core';
import { Permission } from '@scent/shared-types';
import { reportQuerySchema, z } from '@scent/validation';
import { ApiZodQuery, PrismaService, ZQuery, badRequest } from '../common/core';
import { AccessService, Member, RequirePermissions, type MemberContext } from '../common/access';
import { estimateConsumptionMl, periodRange, summarizeDurations, type StatusPoint } from './intervals';

type ReportQuery = z.infer<typeof reportQuerySchema>;

export interface Table {
  title: string;
  columns: string[];
  rows: Array<Array<string | number | null>>;
  notes: string[];
}

export function toCsv(t: Table): string {
  const esc = (v: string | number | null) => {
    const s = v === null || v === undefined ? '' : String(v);
    // Neutralise spreadsheet formula injection.
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [t.columns.map(esc).join(','), ...t.rows.map((r) => r.map(esc).join(',')), '', ...t.notes.map((n) => esc(`# ${n}`))].join('\n');
}

export function toPdf(t: Table, meta: { organization: string; from: Date; to: Date }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, layout: t.columns.length > 6 ? 'landscape' : 'portrait' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.fontSize(16).text(t.title);
    doc.moveDown(0.3).fontSize(9).fillColor('#555').text(`${meta.organization} · ${meta.from.toISOString().slice(0, 16).replace('T', ' ')} → ${meta.to.toISOString().slice(0, 16).replace('T', ' ')} UTC · generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`);
    doc.moveDown();
    const width = doc.page.width - 80;
    const colW = width / t.columns.length;
    const drawRow = (cells: Array<string | number | null>, bold = false) => {
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor('#111');
      let maxH = 0;
      cells.forEach((c, i) => {
        const text = c === null || c === undefined ? '—' : String(c);
        const h = doc.heightOfString(text, { width: colW - 6 });
        maxH = Math.max(maxH, h);
        doc.text(text, 40 + i * colW, y, { width: colW - 6 });
      });
      doc.y = y + maxH + 4;
      doc.x = 40;
      if (doc.y > doc.page.height - 60) doc.addPage();
    };
    drawRow(t.columns, true);
    for (const r of t.rows) drawRow(r);
    if (!t.rows.length) doc.font('Helvetica-Oblique').text('No recorded data in this period.');
    doc.moveDown();
    for (const n of t.notes) doc.font('Helvetica').fontSize(7).fillColor('#666').text(n);
    doc.end();
  });
}

const hours = (ms: number) => Math.round((ms / 3_600_000) * 10) / 10;

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  async scopedDevices(m: MemberContext, q: Pick<ReportQuery, 'locationId' | 'groupId'>) {
    const loc = q.locationId ? [...(await this.access.expandLocations(m.organizationId, [q.locationId]))] : null;
    return this.prisma.device.findMany({
      where: { AND: [this.access.deviceWhere(m), loc ? { locationId: { in: loc } } : {}, q.groupId ? { groups: { some: { groupId: q.groupId } } } : {}] },
      include: { model: true, capability: true, location: { select: { id: true, name: true } }, fragrance: { select: { name: true } } },
      orderBy: { name: 'asc' },
    });
  }

  async durations(deviceIds: string[], from: Date, to: Date) {
    const [points, befores] = await Promise.all([
      this.prisma.deviceStatusHistory.findMany({ where: { deviceId: { in: deviceIds }, at: { gte: from, lt: to } }, orderBy: { at: 'asc' } }),
      Promise.all(deviceIds.map((id) => this.prisma.deviceStatusHistory.findFirst({ where: { deviceId: id, at: { lt: from } }, orderBy: { at: 'desc' } }))),
    ]);
    const out = new Map<string, ReturnType<typeof summarizeDurations>>();
    deviceIds.forEach((id, i) => {
      out.set(id, summarizeDurations(befores[i] as StatusPoint | null, points.filter((p) => p.deviceId === id) as StatusPoint[], from, to));
    });
    return out;
  }

  async deviceReport(m: MemberContext, q: ReportQuery): Promise<Table & { range: { from: Date; to: Date } }> {
    const range = periodRange(q.period, new Date(), q.from, q.to);
    const devices = await this.scopedDevices(m, q);
    const ids = devices.map((d) => d.id);
    const [dur, cmds, errors] = await Promise.all([
      this.durations(ids, range.from, range.to),
      this.prisma.deviceCommand.groupBy({ by: ['deviceId', 'status'], where: { deviceId: { in: ids }, createdAt: { gte: range.from, lt: range.to } }, _count: true }),
      this.prisma.deviceStatusHistory.groupBy({ by: ['deviceId'], where: { deviceId: { in: ids }, at: { gte: range.from, lt: range.to }, errorCode: { not: null } }, _count: true }),
    ]);
    const rows = devices.map((d) => {
      const s = dur.get(d.id)!;
      const c = cmds.filter((x) => x.deviceId === d.id);
      const total = c.reduce((a, b) => a + b._count, 0);
      const ok = c.filter((x) => x.status === 'SUCCEEDED').reduce((a, b) => a + b._count, 0);
      const failed = c.filter((x) => ['FAILED', 'TIMED_OUT'].includes(x.status)).reduce((a, b) => a + b._count, 0);
      return [d.name, d.serialNumber, d.simulated ? 'yes' : 'no', d.location?.name ?? null, hours(s.observedMs), s.uptimePercent, hours(s.operatingMs), total, ok, failed, errors.find((e) => e.deviceId === d.id)?._count ?? 0];
    });
    return {
      range,
      title: 'Device usage & availability',
      columns: ['Device', 'Serial', 'Simulated', 'Location', 'Observed h', 'Uptime %', 'Operating h', 'Commands', 'Succeeded', 'Failed/timed out', 'Error events'],
      rows,
      notes: ['Uptime and operating time are computed only from recorded status changes; unobserved time is excluded.', 'Simulated devices report simulated data.'],
    };
  }

  async fragranceReport(m: MemberContext, q: ReportQuery): Promise<Table & { range: { from: Date; to: Date } }> {
    const range = periodRange(q.period, new Date(), q.from, q.to);
    const devices = await this.scopedDevices(m, q);
    const ids = devices.map((d) => d.id);
    const [dur, refills] = await Promise.all([
      this.durations(ids, range.from, range.to),
      this.prisma.refillRecord.groupBy({ by: ['deviceId'], where: { deviceId: { in: ids }, performedAt: { gte: range.from, lt: range.to } }, _sum: { volumeMl: true }, _count: true }),
    ]);
    const rows = devices.map((d) => {
      const caps = (d.capability?.capabilities ?? d.model.capabilities) as DeviceCapabilities;
      const s = dur.get(d.id)!;
      const intensity = (d.state as Record<string, unknown>)?.intensity;
      const factor = caps.intensity && typeof intensity === 'number' ? intensity / caps.intensity.max : 1;
      const est = estimateConsumptionMl(s.operatingMs, caps.consumption?.mlPerHourAtMax, factor);
      const r = refills.find((x) => x.deviceId === d.id);
      return [d.name, d.fragrance?.name ?? null, hours(s.operatingMs), est, est === null ? 'unknown (no rate)' : 'ESTIMATED', r?._count ?? 0, r?._sum.volumeMl ?? 0, caps.liquidLevel ? `${d.liquidLevelPercent ?? '—'}% (${d.liquidLevelSource ?? 'no reading'})` : 'no sensor'];
    });
    return {
      range,
      title: 'Fragrance consumption & refills',
      columns: ['Device', 'Fragrance', 'Operating h', 'Consumption ml', 'Consumption basis', 'Refills', 'Refilled ml', 'Liquid level'],
      rows,
      notes: ['Consumption is ESTIMATED from operating time and the model rate; it is not measured.', 'Liquid level is shown only for models with a sensor (SIMULATED for the simulator).'],
    };
  }

  async locationReport(m: MemberContext, q: ReportQuery): Promise<Table & { range: { from: Date; to: Date } }> {
    const range = periodRange(q.period, new Date(), q.from, q.to);
    const devices = await this.scopedDevices(m, q);
    const dur = await this.durations(devices.map((d) => d.id), range.from, range.to);
    const byLoc = new Map<string, { name: string; devices: number; online: number; observed: number; onlineMs: number; operating: number; errors: number }>();
    for (const d of devices) {
      const key = d.location?.id ?? 'none';
      const e = byLoc.get(key) ?? { name: d.location?.name ?? 'Unassigned', devices: 0, online: 0, observed: 0, onlineMs: 0, operating: 0, errors: 0 };
      const s = dur.get(d.id)!;
      e.devices++;
      if (d.connectionState === 'ONLINE') e.online++;
      if (d.errorCode) e.errors++;
      e.observed += s.observedMs;
      e.onlineMs += s.onlineMs;
      e.operating += s.operatingMs;
      byLoc.set(key, e);
    }
    return {
      range,
      title: 'Location summary',
      columns: ['Location', 'Devices', 'Online now', 'Active errors', 'Availability %', 'Operating h'],
      rows: [...byLoc.values()].map((e) => [e.name, e.devices, e.online, e.errors, e.observed ? Math.round((e.onlineMs / e.observed) * 1000) / 10 : null, hours(e.operating)]),
      notes: ['Availability = recorded online time / recorded observed time across the location’s devices.'],
    };
  }

  async scheduleReport(m: MemberContext, q: ReportQuery): Promise<Table & { range: { from: Date; to: Date } }> {
    const range = periodRange(q.period, new Date(), q.from, q.to);
    const devices = await this.scopedDevices(m, q);
    const ex = await this.prisma.scheduleExecution.findMany({
      where: { deviceId: { in: devices.map((d) => d.id) }, at: { gte: range.from, lt: range.to } },
      include: { schedule: { select: { name: true } } },
    });
    const by = new Map<string, { name: string; total: number; ok: number; failed: number; pending: number }>();
    for (const e of ex) {
      const r = by.get(e.scheduleId) ?? { name: e.schedule.name, total: 0, ok: 0, failed: 0, pending: 0 };
      r.total++;
      if (e.status === 'SUCCEEDED') r.ok++;
      else if (['FAILED', 'TIMED_OUT', 'CANCELLED'].includes(e.status)) r.failed++;
      else r.pending++;
      by.set(e.scheduleId, r);
    }
    return {
      range,
      title: 'Schedule performance',
      columns: ['Schedule', 'Executions', 'Succeeded', 'Failed', 'Pending', 'Success %'],
      rows: [...by.values()].map((r) => [r.name, r.total, r.ok, r.failed, r.pending, r.total ? Math.round((r.ok / r.total) * 1000) / 10 : null]),
      notes: ['Success means the device confirmed the scheduled change.'],
    };
  }

  async errorReport(m: MemberContext, q: ReportQuery): Promise<Table & { range: { from: Date; to: Date } }> {
    const range = periodRange(q.period, new Date(), q.from, q.to);
    const devices = await this.scopedDevices(m, q);
    const rows = await this.prisma.deviceStatusHistory.findMany({
      where: { deviceId: { in: devices.map((d) => d.id) }, at: { gte: range.from, lt: range.to }, OR: [{ errorCode: { not: null } }, { connectionState: 'OFFLINE' }] },
      include: { device: { select: { name: true, simulated: true } } },
      orderBy: { at: 'desc' },
      take: 500,
    });
    return {
      range,
      title: 'Errors & outages',
      columns: ['Time (UTC)', 'Device', 'Simulated', 'Event', 'Detail'],
      rows: rows.map((r) => [r.at.toISOString().slice(0, 19).replace('T', ' '), r.device.name, r.device.simulated ? 'yes' : 'no', r.errorCode ? `Fault ${r.errorCode}` : 'Offline', r.reason]),
      notes: [],
    };
  }

  async maintenanceReport(m: MemberContext, q: ReportQuery): Promise<Table & { range: { from: Date; to: Date } }> {
    const range = periodRange(q.period, new Date(), q.from, q.to);
    const devices = await this.scopedDevices(m, q);
    const rows = await this.prisma.maintenanceRecord.findMany({
      where: { deviceId: { in: devices.map((d) => d.id) }, performedAt: { gte: range.from, lt: range.to } },
      include: { device: { select: { name: true } }, performedBy: { select: { fullName: true } } },
      orderBy: { performedAt: 'desc' },
    });
    return {
      range,
      title: 'Maintenance & refill history',
      columns: ['Time (UTC)', 'Device', 'Type', 'By', 'Notes'],
      rows: rows.map((r) => [r.performedAt.toISOString().slice(0, 16).replace('T', ' '), r.device.name, r.type, r.performedBy?.fullName ?? null, r.notes]),
      notes: [],
    };
  }
}

const exportQuery = reportQuerySchema.extend({ report: z.enum(['devices', 'locations', 'fragrance', 'schedules', 'errors', 'maintenance']) });

@ApiTags('analytics')
@ApiBearerAuth()
@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly analytics: AnalyticsService,
  ) {}

  /** Dashboard numbers — all from current recorded state; simulated devices are counted separately. */
  @Get('overview')
  @RequirePermissions(Permission.DEVICES_READ)
  async overview(@Member() m: MemberContext) {
    const devices = await this.prisma.device.findMany({
      where: this.access.deviceWhere(m),
      include: { model: true, capability: true, location: { select: { id: true, name: true, parentId: true } } },
    });
    const sensorLow = devices.filter((d) => {
      const caps = (d.capability?.capabilities ?? d.model.capabilities) as DeviceCapabilities;
      return caps.liquidLevel && d.liquidLevelPercent !== null && d.liquidLevelPercent < caps.liquidLevel.lowThresholdPercent;
    });
    const ids = devices.map((d) => d.id);
    const [recentStatus, recentCommands, maintenanceDue] = await Promise.all([
      this.prisma.deviceStatusHistory.findMany({ where: { deviceId: { in: ids } }, orderBy: { at: 'desc' }, take: 8, include: { device: { select: { id: true, name: true, simulated: true } } } }),
      this.prisma.deviceCommand.findMany({ where: { deviceId: { in: ids } }, orderBy: { createdAt: 'desc' }, take: 8, include: { device: { select: { id: true, name: true } }, requestedBy: { select: { fullName: true } } } }),
      this.prisma.maintenancePlan.findMany({ where: { deviceId: { in: ids }, nextDueAt: { lte: new Date(Date.now() + 7 * 86_400_000) } }, orderBy: { nextDueAt: 'asc' }, take: 5, include: { device: { select: { id: true, name: true } } } }),
    ]);
    const byLocation = new Map<string, { id: string; name: string; total: number; online: number; errors: number }>();
    for (const d of devices) {
      const key = d.location?.id ?? 'none';
      const e = byLocation.get(key) ?? { id: key, name: d.location?.name ?? 'Unassigned', total: 0, online: 0, errors: 0 };
      e.total++;
      if (d.connectionState === 'ONLINE') e.online++;
      if (d.errorCode) e.errors++;
      byLocation.set(key, e);
    }
    const power = (d: (typeof devices)[number]) => (d.state as Record<string, unknown>)?.power;
    const hasPower = (d: (typeof devices)[number]) => !!((d.capability?.capabilities ?? d.model.capabilities) as DeviceCapabilities).power;
    return {
      generatedAt: new Date().toISOString(),
      totals: {
        total: devices.length,
        online: devices.filter((d) => d.connectionState === 'ONLINE').length,
        offline: devices.filter((d) => d.connectionState === 'OFFLINE').length,
        unknown: devices.filter((d) => d.connectionState === 'UNKNOWN').length,
        // Active/inactive only count devices that have power control (gateways are excluded).
        active: devices.filter((d) => hasPower(d) && d.connectionState === 'ONLINE' && power(d) === true).length,
        inactive: devices.filter((d) => hasPower(d) && !(d.connectionState === 'ONLINE' && power(d) === true)).length,
        errors: devices.filter((d) => d.errorCode).length,
        lowLiquid: sensorLow.length,
        withLiquidSensor: devices.filter((d) => ((d.capability?.capabilities ?? d.model.capabilities) as DeviceCapabilities).liquidLevel).length,
        simulated: devices.filter((d) => d.simulated).length,
      },
      connectivity: Object.entries(
        devices.reduce<Record<string, number>>((acc, d) => ({ ...acc, [d.connectionType]: (acc[d.connectionType] ?? 0) + 1 }), {}),
      ).map(([type, count]) => ({ type, count })),
      lowLiquidDevices: sensorLow.map((d) => ({ id: d.id, name: d.name, percent: d.liquidLevelPercent, source: d.liquidLevelSource })),
      errorDevices: devices.filter((d) => d.errorCode).map((d) => ({ id: d.id, name: d.name, errorCode: d.errorCode, simulated: d.simulated })),
      recentActivity: [
        ...recentStatus.map((s) => ({ kind: 'status', at: s.at, deviceId: s.device.id, deviceName: s.device.name, text: s.errorCode ? `Fault ${s.errorCode}` : s.reason ?? s.connectionState, simulated: s.device.simulated })),
        ...recentCommands.map((c) => ({ kind: 'command', at: c.createdAt, deviceId: c.device.id, deviceName: c.device.name, text: `${c.action} → ${c.status}${c.requestedBy ? ` by ${c.requestedBy.fullName}` : ` (${c.source.toLowerCase()})`}`, simulated: undefined })),
      ].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 10),
      recentlyAdded: [...devices].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 4).map((d) => ({ id: d.id, name: d.name, simulated: d.simulated, createdAt: d.createdAt, connectionState: d.connectionState })),
      locations: [...byLocation.values()].sort((a, b) => b.total - a.total),
      maintenanceDue: maintenanceDue.map((p) => ({ id: p.id, type: p.type, nextDueAt: p.nextDueAt, device: p.device })),
    };
  }

  @Get('devices')
  @RequirePermissions(Permission.REPORTS_READ)
  @ApiZodQuery(reportQuerySchema)
  devices(@Member() m: MemberContext, @ZQuery(reportQuerySchema) q: ReportQuery) {
    return this.analytics.deviceReport(m, q);
  }

  @Get('locations')
  @RequirePermissions(Permission.REPORTS_READ)
  @ApiZodQuery(reportQuerySchema)
  locations(@Member() m: MemberContext, @ZQuery(reportQuerySchema) q: ReportQuery) {
    return this.analytics.locationReport(m, q);
  }

  @Get('fragrance')
  @RequirePermissions(Permission.REPORTS_READ)
  @ApiZodQuery(reportQuerySchema)
  fragrance(@Member() m: MemberContext, @ZQuery(reportQuerySchema) q: ReportQuery) {
    return this.analytics.fragranceReport(m, q);
  }

  @Get('schedules')
  @RequirePermissions(Permission.REPORTS_READ)
  @ApiZodQuery(reportQuerySchema)
  schedules(@Member() m: MemberContext, @ZQuery(reportQuerySchema) q: ReportQuery) {
    return this.analytics.scheduleReport(m, q);
  }

  @Get('errors')
  @RequirePermissions(Permission.REPORTS_READ)
  @ApiZodQuery(reportQuerySchema)
  errors(@Member() m: MemberContext, @ZQuery(reportQuerySchema) q: ReportQuery) {
    return this.analytics.errorReport(m, q);
  }

  @Get('maintenance')
  @RequirePermissions(Permission.REPORTS_READ)
  @ApiZodQuery(reportQuerySchema)
  maintenance(@Member() m: MemberContext, @ZQuery(reportQuerySchema) q: ReportQuery) {
    return this.analytics.maintenanceReport(m, q);
  }

  @Get('export')
  @RequirePermissions(Permission.REPORTS_READ)
  @ApiZodQuery(exportQuery)
  async export(@Member() m: MemberContext, @ZQuery(exportQuery) q: z.infer<typeof exportQuery>, @Res() res: Response) {
    const fn = {
      devices: () => this.analytics.deviceReport(m, q),
      locations: () => this.analytics.locationReport(m, q),
      fragrance: () => this.analytics.fragranceReport(m, q),
      schedules: () => this.analytics.scheduleReport(m, q),
      errors: () => this.analytics.errorReport(m, q),
      maintenance: () => this.analytics.maintenanceReport(m, q),
    }[q.report];
    const table = await fn();
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: m.organizationId } });
    const filename = `scentos-${q.report}-${q.period}-${new Date().toISOString().slice(0, 10)}`;
    if (q.format === 'csv') {
      res.setHeader('content-type', 'text/csv; charset=utf-8');
      res.setHeader('content-disposition', `attachment; filename="${filename}.csv"`);
      return res.send(toCsv(table));
    }
    if (q.format === 'pdf') {
      const pdf = await toPdf(table, { organization: org.name, ...table.range });
      res.setHeader('content-type', 'application/pdf');
      res.setHeader('content-disposition', `attachment; filename="${filename}.pdf"`);
      return res.send(pdf);
    }
    throw badRequest('FORMAT_REQUIRED', 'format must be csv or pdf');
  }
}
