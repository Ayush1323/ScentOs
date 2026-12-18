import { Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { isValidTimezone } from '@scent/device-core';
import { Permission } from '@scent/shared-types';
import { locationSchema, updateLocationSchema, z } from '@scent/validation';
import { ApiZodBody, PrismaService, UuidPipe, ZBody, badRequest, conflict, forbidden, notFound } from '../common/core';
import { AccessService, Member, RequirePermissions, type MemberContext } from '../common/access';
import { AuditService } from '../audit/audit';

@ApiTags('locations')
@ApiBearerAuth()
@Controller('locations')
export class LocationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  private async load(m: MemberContext, id: string) {
    const loc = await this.prisma.location.findFirst({ where: { id, organizationId: m.organizationId } });
    if (!loc || !this.access.canSeeLocation(m, id)) throw notFound('Location');
    return loc;
  }

  /** Flat list (scoped) with parent ids and counts; the client builds the tree. */
  @Get()
  @RequirePermissions(Permission.LOCATIONS_READ)
  async list(@Member() m: MemberContext) {
    const rows = await this.prisma.location.findMany({
      where: { organizationId: m.organizationId, ...(m.locationScope ? { id: { in: [...m.locationScope] } } : {}) },
      include: { _count: { select: { devices: true, children: true, groups: true } } },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    });
    const devices = await this.prisma.device.groupBy({
      by: ['locationId', 'connectionState'],
      where: { organizationId: m.organizationId, locationId: { in: rows.map((r) => r.id) } },
      _count: true,
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      parentId: r.parentId && (!m.locationScope || m.locationScope.has(r.parentId)) ? r.parentId : null,
      address: r.address,
      timezone: r.timezone,
      deviceCount: r._count.devices,
      onlineCount: devices.filter((d) => d.locationId === r.id && d.connectionState === 'ONLINE').reduce((a, b) => a + b._count, 0),
      childCount: r._count.children,
      groupCount: r._count.groups,
    }));
  }

  @Post()
  @RequirePermissions(Permission.LOCATIONS_MANAGE)
  @ApiZodBody(locationSchema)
  async create(@Member() m: MemberContext, @ZBody(locationSchema) body: z.infer<typeof locationSchema>) {
    if (body.timezone && !isValidTimezone(body.timezone)) throw badRequest('INVALID_TIMEZONE', 'Unknown timezone');
    if (body.parentId) await this.load(m, body.parentId);
    else if (m.locationScope) throw forbidden('You can only create locations inside your assigned locations');
    const loc = await this.prisma.location.create({ data: { ...body, organizationId: m.organizationId } });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'location.created', entityType: 'Location', entityId: loc.id, metadata: body });
    return loc;
  }

  /** Location dashboard: devices (incl. sub-locations), groups, schedules and recent activity. */
  @Get(':id')
  @RequirePermissions(Permission.LOCATIONS_READ)
  async get(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const loc = await this.load(m, id);
    const subtree = [...(await this.access.expandLocations(m.organizationId, [id]))];
    const [devices, groups, children, schedules] = await Promise.all([
      this.prisma.device.findMany({ where: { organizationId: m.organizationId, locationId: { in: subtree } }, select: { id: true, name: true, connectionState: true, state: true, errorCode: true, simulated: true, locationId: true } }),
      this.prisma.deviceGroup.findMany({ where: { organizationId: m.organizationId, locationId: { in: subtree } }, select: { id: true, name: true } }),
      this.prisma.location.findMany({ where: { parentId: id }, select: { id: true, name: true, type: true } }),
      this.prisma.schedule.findMany({ where: { organizationId: m.organizationId, targetType: 'LOCATION', targetId: id }, include: { rules: true } }),
    ]);
    const deviceIds = devices.map((d) => d.id);
    const activity = await this.prisma.deviceStatusHistory.findMany({ where: { deviceId: { in: deviceIds } }, orderBy: { at: 'desc' }, take: 20, include: { device: { select: { name: true } } } });
    return {
      ...loc,
      children,
      groups,
      schedules,
      devices,
      summary: {
        total: devices.length,
        online: devices.filter((d) => d.connectionState === 'ONLINE').length,
        offline: devices.filter((d) => d.connectionState === 'OFFLINE').length,
        active: devices.filter((d) => (d.state as Record<string, unknown>)?.power === true).length,
        errors: devices.filter((d) => d.errorCode).length,
      },
      activity: activity.map((a) => ({ ...a, id: a.id.toString() })),
    };
  }

  @Patch(':id')
  @RequirePermissions(Permission.LOCATIONS_MANAGE)
  @ApiZodBody(updateLocationSchema)
  async update(@Member() m: MemberContext, @Param('id', UuidPipe) id: string, @ZBody(updateLocationSchema) body: z.infer<typeof updateLocationSchema>) {
    await this.load(m, id);
    if (body.timezone && !isValidTimezone(body.timezone)) throw badRequest('INVALID_TIMEZONE', 'Unknown timezone');
    if (body.parentId !== undefined) {
      if (body.parentId === id) throw badRequest('INVALID_PARENT', 'A location cannot be its own parent');
      if (body.parentId) {
        await this.load(m, body.parentId);
        const descendants = await this.access.expandLocations(m.organizationId, [id]);
        if (descendants.has(body.parentId)) throw badRequest('INVALID_PARENT', 'A location cannot be moved inside itself');
      } else if (m.locationScope) throw forbidden('Only owners can create top-level locations');
    }
    const loc = await this.prisma.location.update({ where: { id }, data: body });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'location.updated', entityType: 'Location', entityId: id, metadata: body });
    return loc;
  }

  @Delete(':id')
  @RequirePermissions(Permission.LOCATIONS_MANAGE)
  async remove(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    await this.load(m, id);
    const [children, devices] = await Promise.all([
      this.prisma.location.count({ where: { parentId: id } }),
      this.prisma.device.count({ where: { locationId: id } }),
    ]);
    if (children || devices) throw conflict('LOCATION_IN_USE', `Move the ${devices} device(s) and ${children} sub-location(s) out first`);
    await this.prisma.schedule.deleteMany({ where: { organizationId: m.organizationId, targetType: 'LOCATION', targetId: id } });
    await this.prisma.location.delete({ where: { id } });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'location.deleted', entityType: 'Location', entityId: id });
    return { ok: true };
  }
}
