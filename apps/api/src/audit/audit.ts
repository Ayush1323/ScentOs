import { Controller, Get, Injectable, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@scent/database';
import { Permission } from '@scent/shared-types';
import { PrismaService } from '../common/core';
import { Member, RequirePermissions, type MemberContext } from '../common/access';

const SECRET_KEYS = /password|secret|token|claimCode|code|hash/i;

/** Strips anything secret-looking from audit metadata before it is stored. */
export function redact(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SECRET_KEYS.test(k)) out[k] = '[redacted]';
    else if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = redact(v as Record<string, unknown>);
    else out[k] = v;
  }
  return out;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}
  async log(e: {
    organizationId?: string | null;
    actorId?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    metadata?: Record<string, unknown>;
    ip?: string | null;
  }) {
    await this.prisma.auditLog.create({
      data: {
        organizationId: e.organizationId ?? null,
        actorId: e.actorId ?? null,
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId ?? null,
        metadata: redact(e.metadata ?? {}) as Prisma.InputJsonValue,
        ip: e.ip ?? null,
      },
    });
  }
}

@ApiTags('audit')
@ApiBearerAuth()
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermissions(Permission.AUDIT_READ)
  async list(
    @Member() m: MemberContext,
    @Query('page') page = '1',
    @Query('actorId') actorId?: string,
    @Query('entityType') entityType?: string,
    @Query('entityId') entityId?: string,
  ) {
    const p = Math.max(1, Number(page) || 1);
    const where = { organizationId: m.organizationId, ...(actorId ? { actorId } : {}), ...(entityType ? { entityType } : {}), ...(entityId ? { entityId } : {}) };
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (p - 1) * 50, take: 50 }),
      this.prisma.auditLog.count({ where }),
    ]);
    const actorIds = [...new Set(items.map((i) => i.actorId).filter(Boolean))] as string[];
    const actors = await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, fullName: true, email: true } });
    const byId = new Map(actors.map((a) => [a.id, a]));
    return {
      items: items.map((i) => ({ ...i, id: i.id.toString(), actor: i.actorId ? byId.get(i.actorId) ?? null : null })),
      total,
      page: p,
      pageSize: 50,
    };
  }
}
