import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { LOCATION_SCOPED_ROLES, effectivePermissions, type Permission, type Role } from '@scent/shared-types';
import { PrismaService, forbidden, badRequest, notFound } from './core';

export interface AuthUser {
  id: string;
  email: string;
}

/** Organization context resolved for the current request (from the X-Organization-Id header). */
export interface MemberContext {
  memberId: string;
  organizationId: string;
  userId: string;
  role: Role;
  permissions: Permission[];
  /** null = unrestricted; otherwise the set of location ids (assigned + descendants) visible. */
  locationScope: Set<string> | null;
}

export type AppRequest = Request & { user?: AuthUser; member?: MemberContext };

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const PERMISSIONS = 'permissions';
/** Requires org membership + all listed permissions (enforced server-side). */
export const RequirePermissions = (...perms: Permission[]) => SetMetadata(PERMISSIONS, perms);
export const NO_ORG = 'noOrg';
/** Endpoint is user-scoped (no organization context needed). */
export const NoOrg = () => SetMetadata(NO_ORG, true);

export const CurrentUser = createParamDecorator((_d, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().user!);
export const Member = createParamDecorator((_d, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().member!);

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}
  canActivate(ctx: ExecutionContext): boolean {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Sign in required' });
    try {
      const payload = this.jwt.verify<{ sub: string; email: string; typ: string }>(header.slice(7));
      if (payload.typ !== 'access') throw new Error('wrong token type');
      req.user = { id: payload.sub, email: payload.email };
      return true;
    } catch {
      throw new UnauthorizedException({ code: 'TOKEN_INVALID', message: 'Session expired — sign in again' });
    }
  }
}

@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  async resolveMember(userId: string, organizationId: string): Promise<MemberContext | null> {
    const m = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      include: { locations: true },
    });
    if (!m || m.status !== 'ACTIVE') return null;
    const role = m.role as Role;
    let locationScope: Set<string> | null = null;
    if (LOCATION_SCOPED_ROLES.includes(role)) {
      locationScope = await this.expandLocations(organizationId, m.locations.map((l) => l.locationId));
    }
    return {
      memberId: m.id,
      organizationId,
      userId,
      role,
      permissions: effectivePermissions(role, m.grantedPermissions, m.revokedPermissions),
      locationScope,
    };
  }

  /** Assigned locations plus all their descendants. */
  async expandLocations(organizationId: string, roots: string[]): Promise<Set<string>> {
    const all = await this.prisma.location.findMany({ where: { organizationId }, select: { id: true, parentId: true } });
    const children = new Map<string, string[]>();
    for (const l of all) if (l.parentId) children.set(l.parentId, [...(children.get(l.parentId) ?? []), l.id]);
    const out = new Set<string>();
    const stack = [...roots];
    while (stack.length) {
      const id = stack.pop()!;
      if (out.has(id)) continue;
      out.add(id);
      stack.push(...(children.get(id) ?? []));
    }
    return out;
  }

  /** Prisma where-clause for devices visible to the member. */
  deviceWhere(m: MemberContext) {
    return {
      organizationId: m.organizationId,
      ...(m.locationScope ? { locationId: { in: [...m.locationScope] } } : {}),
    };
  }

  canSeeLocation(m: MemberContext, locationId: string | null | undefined): boolean {
    if (!m.locationScope) return true;
    return !!locationId && m.locationScope.has(locationId);
  }

  async assertDevice(m: MemberContext, deviceId: string) {
    const device = await this.prisma.device.findFirst({ where: { id: deviceId, ...this.deviceWhere(m) }, include: { model: { include: { manufacturer: true } } } });
    // Same 404 for "other tenant" and "missing" — never reveal another organization's records.
    if (!device) throw forbiddenOrNotFound('Device');
    return device;
  }

  assertLocationAssignable(m: MemberContext, locationId: string | null | undefined) {
    if (!m.locationScope) return;
    if (!locationId) throw badRequest('LOCATION_REQUIRED', 'Choose one of your assigned locations');
    if (!m.locationScope.has(locationId)) throw forbidden('That location is outside your assigned locations');
  }

  has(m: MemberContext, p: Permission) {
    return m.permissions.includes(p);
  }
}

/** Same 404 for "belongs to another tenant" and "does not exist". */
export function forbiddenOrNotFound(what: string) {
  return notFound(what);
}

@Injectable()
export class OrgGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: AccessService,
  ) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    if (this.reflector.getAllAndOverride<boolean>(NO_ORG, targets)) return true;
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const orgId = req.headers['x-organization-id'];
    if (typeof orgId !== 'string' || !/^[0-9a-f-]{36}$/i.test(orgId)) {
      throw badRequest('ORGANIZATION_REQUIRED', 'X-Organization-Id header is required');
    }
    const member = await this.access.resolveMember(req.user!.id, orgId);
    if (!member) throw forbidden('You are not a member of this organization');
    req.member = member;
    const required = this.reflector.getAllAndOverride<Permission[]>(PERMISSIONS, targets) ?? [];
    const missing = required.filter((p) => !member.permissions.includes(p));
    if (missing.length) throw forbidden(`Missing permission: ${missing.join(', ')}`);
    return true;
  }
}
