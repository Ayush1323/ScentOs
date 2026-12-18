import { Controller, Get, Injectable, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@scent/database';
import { LOCATION_SCOPED_ROLES, RealtimeEvent, type NotificationType, type Role, type Severity } from '@scent/shared-types';
import { PrismaService, UuidPipe, notFound } from '../common/core';
import { AccessService, Member, type MemberContext } from '../common/access';
import { RealtimeGateway } from '../realtime/realtime.gateway';

export interface NotifyInput {
  organizationId: string;
  type: NotificationType;
  severity: Severity;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  /** Only members who can see this location receive it (owners always do). */
  locationId?: string | null;
  roles?: Role[];
  userIds?: string[];
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async notify(n: NotifyInput): Promise<number> {
    const members = await this.prisma.organizationMember.findMany({
      where: {
        organizationId: n.organizationId,
        status: 'ACTIVE',
        ...(n.roles ? { role: { in: n.roles } } : {}),
        ...(n.userIds ? { userId: { in: n.userIds } } : {}),
      },
      include: { user: { select: { id: true, notificationPreferences: true } }, locations: true },
    });
    let sent = 0;
    for (const m of members) {
      if (n.locationId !== undefined && LOCATION_SCOPED_ROLES.includes(m.role as Role)) {
        const scope = await this.access.expandLocations(n.organizationId, m.locations.map((l) => l.locationId));
        if (!n.locationId || !scope.has(n.locationId)) continue;
      }
      const prefs = (m.user.notificationPreferences ?? {}) as Record<string, boolean>;
      if (prefs[n.type] === false) continue;
      if (n.severity === 'INFO' && prefs.infoAlerts === false) continue;
      const row = await this.prisma.notification.create({
        data: {
          organizationId: n.organizationId,
          userId: m.userId,
          type: n.type,
          severity: n.severity,
          title: n.title,
          body: n.body,
          data: (n.data ?? {}) as Prisma.InputJsonValue,
        },
      });
      this.realtime.emitToUser(m.userId, RealtimeEvent.NOTIFICATION, row);
      sent++;
    }
    return sent;
  }
}

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(
    @Member() m: MemberContext,
    @Query('page') page = '1',
    @Query('unread') unread?: string,
    @Query('severity') severity?: string,
  ) {
    const p = Math.max(1, Number(page) || 1);
    const where: Prisma.NotificationWhereInput = {
      userId: m.userId,
      organizationId: m.organizationId,
      ...(unread === 'true' ? { readAt: null } : {}),
      ...(severity && ['INFO', 'WARNING', 'CRITICAL'].includes(severity) ? { severity: severity as Severity } : {}),
    };
    const [items, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (p - 1) * 30, take: 30 }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId: m.userId, organizationId: m.organizationId, readAt: null } }),
    ]);
    return { items, total, page: p, pageSize: 30, unreadCount };
  }

  @Patch(':id/read')
  async read(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const n = await this.prisma.notification.findFirst({ where: { id, userId: m.userId } });
    if (!n) throw notFound('Notification');
    return this.prisma.notification.update({ where: { id }, data: { readAt: n.readAt ?? new Date() } });
  }

  @Patch(':id/unread')
  async unread(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const n = await this.prisma.notification.findFirst({ where: { id, userId: m.userId } });
    if (!n) throw notFound('Notification');
    return this.prisma.notification.update({ where: { id }, data: { readAt: null } });
  }

  @Post('read-all')
  async readAll(@Member() m: MemberContext) {
    const r = await this.prisma.notification.updateMany({
      where: { userId: m.userId, organizationId: m.organizationId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: r.count };
  }
}
