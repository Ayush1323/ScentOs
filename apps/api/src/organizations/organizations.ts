import { Controller, Delete, Get, HttpCode, Injectable, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { randomToken, sha256, verifySecret } from '@scent/database';
import { Permission, STAFF_GRANTABLE_PERMISSIONS, assignableRoles, type Role } from '@scent/shared-types';
import {
  acceptInvitationSchema,
  createOrganizationSchema,
  inviteMemberSchema,
  transferOwnershipSchema,
  updateMemberSchema,
  updateOrganizationSchema,
} from '@scent/validation';
import { ApiZodBody, PrismaService, UuidPipe, ZBody, badRequest, conflict, forbidden, notFound } from '../common/core';
import { AccessService, CurrentUser, Member, NoOrg, RequirePermissions, type AuthUser, type MemberContext } from '../common/access';
import { AuditService } from '../audit/audit';
import { MailService } from '../auth/auth';
import { NotificationsService } from '../notifications/notifications';

const INVITE_TTL_DAYS = 7;

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService,
  ) {}

  async invite(m: MemberContext, input: { email: string; role: Role; locationIds: string[] }) {
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: m.organizationId } });
    if (org.type === 'PERSONAL') throw badRequest('PERSONAL_ORGANIZATION', 'Personal spaces cannot have staff. Create a business organization to invite people.');
    if (!assignableRoles(m.role).includes(input.role)) throw forbidden(`You cannot invite a ${input.role.toLowerCase()}`);
    await this.assertLocations(m, input.locationIds);
    const existingMember = await this.prisma.organizationMember.findFirst({
      where: { organizationId: m.organizationId, user: { email: input.email }, status: 'ACTIVE' },
    });
    if (existingMember) throw conflict('ALREADY_MEMBER', 'This person is already a member');
    await this.prisma.invitation.updateMany({
      where: { organizationId: m.organizationId, email: input.email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const token = randomToken(24);
    const inv = await this.prisma.invitation.create({
      data: {
        organizationId: m.organizationId,
        email: input.email,
        role: input.role,
        locationIds: input.locationIds,
        tokenHash: sha256(token),
        invitedById: m.userId,
        expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000),
      },
    });
    const delivery = await this.mail.send(
      input.email,
      `You're invited to ${org.name} on ScentOS`,
      `You have been invited as ${input.role}. Open the ScentOS app and accept the invitation, or use this code: ${token}`,
    );
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'member.invited', entityType: 'Invitation', entityId: inv.id, metadata: { email: input.email, role: input.role } });
    return { id: inv.id, email: inv.email, role: inv.role, expiresAt: inv.expiresAt, emailDelivery: delivery };
  }

  private async assertLocations(m: MemberContext, ids: string[]) {
    if (!ids.length) return;
    const found = await this.prisma.location.count({ where: { id: { in: ids }, organizationId: m.organizationId } });
    if (found !== ids.length) throw badRequest('INVALID_LOCATION', 'One or more locations do not exist');
    if (m.locationScope && ids.some((id) => !m.locationScope!.has(id))) throw forbidden('You can only assign your own locations');
  }

  async accept(user: AuthUser, invitation: { id: string; organizationId: string; email: string; role: Role; locationIds: string[]; expiresAt: Date; acceptedAt: Date | null; revokedAt: Date | null }) {
    if (invitation.revokedAt || invitation.acceptedAt || invitation.expiresAt < new Date()) {
      throw badRequest('INVITATION_INVALID', 'This invitation is no longer valid');
    }
    if (invitation.email !== user.email.toLowerCase()) throw forbidden('This invitation was sent to a different email address');
    const existing = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: invitation.organizationId, userId: user.id } },
    });
    const validLocations = await this.prisma.location.findMany({
      where: { id: { in: invitation.locationIds }, organizationId: invitation.organizationId },
      select: { id: true },
    });
    const member = existing
      ? await this.prisma.organizationMember.update({
          where: { id: existing.id },
          data: { status: 'ACTIVE', role: invitation.role, locations: { deleteMany: {}, create: validLocations.map((l) => ({ locationId: l.id })) } },
        })
      : await this.prisma.organizationMember.create({
          data: {
            organizationId: invitation.organizationId,
            userId: user.id,
            role: invitation.role,
            locations: { create: validLocations.map((l) => ({ locationId: l.id })) },
          },
        });
    await this.prisma.invitation.update({ where: { id: invitation.id }, data: { acceptedAt: new Date() } });
    await this.audit.log({ organizationId: invitation.organizationId, actorId: user.id, action: 'member.joined', entityType: 'OrganizationMember', entityId: member.id });
    await this.notifications.notify({
      organizationId: invitation.organizationId,
      type: 'INVITATION',
      severity: 'INFO',
      title: 'Invitation accepted',
      body: `${user.email} joined as ${invitation.role.toLowerCase()}`,
      roles: ['OWNER', 'MANAGER'],
    });
    return { organizationId: invitation.organizationId, role: member.role };
  }
}

@ApiTags('organizations')
@ApiBearerAuth()
@Controller('organizations')
export class OrganizationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orgs: OrganizationsService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  @NoOrg()
  @Post()
  @ApiZodBody(createOrganizationSchema)
  async create(@CurrentUser() u: AuthUser, @ZBody(createOrganizationSchema) body: { name: string; timezone: string; industry?: string }) {
    const org = await this.prisma.organization.create({
      data: { ...body, type: 'BUSINESS', members: { create: { userId: u.id, role: 'OWNER' } } },
    });
    await this.audit.log({ organizationId: org.id, actorId: u.id, action: 'organization.created', entityType: 'Organization', entityId: org.id });
    return org;
  }

  @NoOrg()
  @Get()
  async list(@CurrentUser() u: AuthUser) {
    const ms = await this.prisma.organizationMember.findMany({ where: { userId: u.id, status: 'ACTIVE' }, include: { organization: true } });
    return ms.map((m) => ({ ...m.organization, role: m.role }));
  }

  @Get('current')
  @RequirePermissions(Permission.ORG_READ)
  async current(@Member() m: MemberContext) {
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: m.organizationId } });
    const [members, devices, locations] = await Promise.all([
      this.prisma.organizationMember.count({ where: { organizationId: org.id, status: 'ACTIVE' } }),
      this.prisma.device.count({ where: { organizationId: org.id } }),
      this.prisma.location.count({ where: { organizationId: org.id } }),
    ]);
    return { ...org, role: m.role, permissions: m.permissions, counts: { members, devices, locations } };
  }

  @Patch('current')
  @RequirePermissions(Permission.ORG_MANAGE)
  @ApiZodBody(updateOrganizationSchema)
  async update(@Member() m: MemberContext, @ZBody(updateOrganizationSchema) body: Record<string, string>) {
    const org = await this.prisma.organization.update({ where: { id: m.organizationId }, data: body });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'organization.updated', entityType: 'Organization', entityId: org.id, metadata: body });
    return org;
  }

  @Get('members/list')
  @RequirePermissions(Permission.MEMBERS_READ)
  members(@Member() m: MemberContext) {
    return this.listMembers(m);
  }

  // Alias matching the documented route GET /organizations/members
  @Get('members')
  @RequirePermissions(Permission.MEMBERS_READ)
  membersAlias(@Member() m: MemberContext) {
    return this.listMembers(m);
  }

  private async listMembers(m: MemberContext) {
    const rows = await this.prisma.organizationMember.findMany({
      where: { organizationId: m.organizationId },
      include: { user: { select: { id: true, email: true, fullName: true } }, locations: { include: { location: { select: { id: true, name: true } } } } },
      orderBy: [{ status: 'asc' }, { role: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((r) => ({
      id: r.id,
      role: r.role,
      status: r.status,
      user: r.user,
      grantedPermissions: r.grantedPermissions,
      revokedPermissions: r.revokedPermissions,
      locations: r.locations.map((l) => l.location),
      createdAt: r.createdAt,
      editable: r.userId !== m.userId && r.role !== 'OWNER' && assignableRoles(m.role).includes(r.role as Role),
    }));
  }

  @Post('members/invite')
  @RequirePermissions(Permission.MEMBERS_MANAGE)
  @ApiZodBody(inviteMemberSchema)
  invite(@Member() m: MemberContext, @ZBody(inviteMemberSchema) body: { email: string; role: Role; locationIds: string[] }) {
    return this.orgs.invite(m, body);
  }

  @Get('invitations/pending')
  @RequirePermissions(Permission.MEMBERS_READ)
  pending(@Member() m: MemberContext) {
    return this.prisma.invitation.findMany({
      where: { organizationId: m.organizationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, email: true, role: true, locationIds: true, expiresAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Delete('invitations/:id')
  @RequirePermissions(Permission.MEMBERS_MANAGE)
  async revokeInvite(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const inv = await this.prisma.invitation.findFirst({ where: { id, organizationId: m.organizationId } });
    if (!inv) throw notFound('Invitation');
    await this.prisma.invitation.update({ where: { id }, data: { revokedAt: new Date() } });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'invitation.revoked', entityType: 'Invitation', entityId: id });
    return { ok: true };
  }

  @Patch('members/:memberId')
  @RequirePermissions(Permission.MEMBERS_MANAGE)
  @ApiZodBody(updateMemberSchema)
  async updateMember(
    @Member() m: MemberContext,
    @Param('memberId', UuidPipe) memberId: string,
    @ZBody(updateMemberSchema) body: { role?: Role; locationIds?: string[]; grantedPermissions?: string[]; revokedPermissions?: string[] },
  ) {
    const target = await this.editableMember(m, memberId);
    if (body.role && !assignableRoles(m.role).includes(body.role)) throw forbidden(`You cannot assign the ${body.role.toLowerCase()} role`);
    if (body.grantedPermissions?.some((p) => !(STAFF_GRANTABLE_PERMISSIONS as readonly string[]).includes(p))) {
      throw badRequest('PERMISSION_NOT_GRANTABLE', `Only these permissions can be granted: ${STAFF_GRANTABLE_PERMISSIONS.join(', ')}`);
    }
    if (body.locationIds) {
      const found = await this.prisma.location.count({ where: { id: { in: body.locationIds }, organizationId: m.organizationId } });
      if (found !== body.locationIds.length) throw badRequest('INVALID_LOCATION', 'One or more locations do not exist');
      if (m.locationScope && body.locationIds.some((id) => !m.locationScope!.has(id))) throw forbidden('You can only assign your own locations');
    }
    const updated = await this.prisma.organizationMember.update({
      where: { id: target.id },
      data: {
        ...(body.role ? { role: body.role } : {}),
        ...(body.grantedPermissions ? { grantedPermissions: body.grantedPermissions } : {}),
        ...(body.revokedPermissions ? { revokedPermissions: body.revokedPermissions } : {}),
        ...(body.locationIds ? { locations: { deleteMany: {}, create: body.locationIds.map((locationId) => ({ locationId })) } } : {}),
      },
    });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'member.updated', entityType: 'OrganizationMember', entityId: target.id, metadata: body });
    return updated;
  }

  private async editableMember(m: MemberContext, memberId: string) {
    const target = await this.prisma.organizationMember.findFirst({ where: { id: memberId, organizationId: m.organizationId }, include: { locations: true } });
    if (!target) throw notFound('Member');
    if (target.userId === m.userId) throw forbidden('You cannot change your own membership');
    if (target.role === 'OWNER') throw forbidden('The owner cannot be modified. Use ownership transfer.');
    if (!assignableRoles(m.role).includes(target.role as Role)) throw forbidden('You cannot manage this member');
    if (m.locationScope && target.locations.some((l) => !m.locationScope!.has(l.locationId))) throw forbidden('This member works outside your locations');
    return target;
  }

  @Delete('members/:memberId')
  @RequirePermissions(Permission.MEMBERS_MANAGE)
  async revoke(@Member() m: MemberContext, @Param('memberId', UuidPipe) memberId: string) {
    const target = await this.editableMember(m, memberId);
    await this.prisma.organizationMember.update({ where: { id: target.id }, data: { status: 'REVOKED' } });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'member.revoked', entityType: 'OrganizationMember', entityId: target.id });
    return { ok: true };
  }

  @Get('members/:memberId/activity')
  @RequirePermissions(Permission.AUDIT_READ)
  async activity(@Member() m: MemberContext, @Param('memberId', UuidPipe) memberId: string) {
    const target = await this.prisma.organizationMember.findFirst({ where: { id: memberId, organizationId: m.organizationId } });
    if (!target) throw notFound('Member');
    const logs = await this.prisma.auditLog.findMany({ where: { organizationId: m.organizationId, actorId: target.userId }, orderBy: { createdAt: 'desc' }, take: 100 });
    const commands = await this.prisma.deviceCommand.findMany({
      where: { organizationId: m.organizationId, requestedById: target.userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { device: { select: { id: true, name: true } } },
    });
    return { audit: logs.map((l) => ({ ...l, id: l.id.toString() })), commands };
  }

  // Ownership transfer: owner initiates (password re-entry) → target member accepts.
  @Post('ownership-transfer')
  @RequirePermissions(Permission.ORG_TRANSFER)
  @ApiZodBody(transferOwnershipSchema)
  async initiateTransfer(@Member() m: MemberContext, @ZBody(transferOwnershipSchema) body: { memberId: string; password: string }) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: m.userId } });
    if (!(await verifySecret(body.password, user.passwordHash))) throw badRequest('INVALID_CREDENTIALS', 'Password is incorrect');
    const target = await this.prisma.organizationMember.findFirst({ where: { id: body.memberId, organizationId: m.organizationId, status: 'ACTIVE' } });
    if (!target || target.userId === m.userId) throw badRequest('INVALID_MEMBER', 'Choose another active member');
    await this.prisma.ownershipTransfer.updateMany({ where: { organizationId: m.organizationId, status: 'PENDING' }, data: { status: 'CANCELLED' } });
    const t = await this.prisma.ownershipTransfer.create({
      data: { organizationId: m.organizationId, fromUserId: m.userId, toMemberId: target.id, expiresAt: new Date(Date.now() + 72 * 3600_000) },
    });
    await this.notifications.notify({
      organizationId: m.organizationId,
      type: 'INVITATION',
      severity: 'WARNING',
      title: 'Ownership transfer requested',
      body: 'You have been asked to become the owner of this organization. Review it in Team settings.',
      userIds: [target.userId],
      data: { transferId: t.id },
    });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'ownership.transfer_initiated', entityType: 'OwnershipTransfer', entityId: t.id });
    return t;
  }

  @Get('ownership-transfer/pending')
  async pendingTransfer(@Member() m: MemberContext) {
    return this.prisma.ownershipTransfer.findFirst({
      where: { organizationId: m.organizationId, status: 'PENDING', expiresAt: { gt: new Date() } },
      include: { toMember: { include: { user: { select: { id: true, fullName: true, email: true } } } } },
    });
  }

  @Post('ownership-transfer/:id/accept')
  @HttpCode(200)
  async acceptTransfer(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    const t = await this.prisma.ownershipTransfer.findFirst({ where: { id, organizationId: m.organizationId, status: 'PENDING' } });
    if (!t || t.expiresAt < new Date()) throw notFound('Ownership transfer');
    if (t.toMemberId !== m.memberId) throw forbidden('This transfer is addressed to someone else');
    await this.prisma.$transaction([
      this.prisma.organizationMember.update({ where: { id: m.memberId }, data: { role: 'OWNER', locations: { deleteMany: {} } } }),
      this.prisma.organizationMember.update({
        where: { organizationId_userId: { organizationId: m.organizationId, userId: t.fromUserId } },
        data: { role: 'MANAGER' },
      }),
      this.prisma.ownershipTransfer.update({ where: { id }, data: { status: 'ACCEPTED', completedAt: new Date() } }),
    ]);
    // The previous owner becomes a manager of every top-level location.
    const roots = await this.prisma.location.findMany({ where: { organizationId: m.organizationId, parentId: null } });
    const prev = await this.prisma.organizationMember.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: m.organizationId, userId: t.fromUserId } } });
    await this.prisma.memberLocation.createMany({ data: roots.map((r) => ({ memberId: prev.id, locationId: r.id })), skipDuplicates: true });
    await this.audit.log({ organizationId: m.organizationId, actorId: m.userId, action: 'ownership.transferred', entityType: 'Organization', entityId: m.organizationId });
    return { ok: true };
  }

  @Delete('ownership-transfer/:id')
  @RequirePermissions(Permission.ORG_TRANSFER)
  async cancelTransfer(@Member() m: MemberContext, @Param('id', UuidPipe) id: string) {
    await this.prisma.ownershipTransfer.updateMany({ where: { id, organizationId: m.organizationId, status: 'PENDING' }, data: { status: 'CANCELLED' } });
    return { ok: true };
  }

  /** Declared last so static routes (members, invitations, ...) take precedence. */
  @NoOrg()
  @Get(':id')
  async get(@CurrentUser() u: AuthUser, @Param('id', UuidPipe) id: string) {
    const m = await this.access.resolveMember(u.id, id);
    if (!m) throw notFound('Organization');
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id } });
    return { ...org, role: m.role, permissions: m.permissions };
  }
}

@ApiTags('organizations')
@ApiBearerAuth()
@NoOrg()
@Controller('invitations')
export class InvitationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orgs: OrganizationsService,
  ) {}

  /** Pending invitations addressed to the signed-in user's email. */
  @Get('mine')
  async mine(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.invitation.findMany({
      where: { email: u.email.toLowerCase(), acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      include: { organization: { select: { id: true, name: true } }, invitedBy: { select: { fullName: true } } },
    });
    return rows.map((r) => ({ id: r.id, role: r.role, organization: r.organization, invitedBy: r.invitedBy.fullName, expiresAt: r.expiresAt }));
  }

  @Post('accept')
  @HttpCode(200)
  @ApiZodBody(acceptInvitationSchema)
  async acceptByToken(@CurrentUser() u: AuthUser, @ZBody(acceptInvitationSchema) body: { token: string }) {
    const inv = await this.prisma.invitation.findUnique({ where: { tokenHash: sha256(body.token) } });
    if (!inv) throw badRequest('INVITATION_INVALID', 'This invitation is no longer valid');
    return this.orgs.accept(u, inv as never);
  }

  @Post(':id/accept')
  @HttpCode(200)
  async acceptById(@CurrentUser() u: AuthUser, @Param('id', UuidPipe) id: string) {
    const inv = await this.prisma.invitation.findUnique({ where: { id } });
    if (!inv) throw notFound('Invitation');
    return this.orgs.accept(u, inv as never);
  }

  @Post(':id/decline')
  @HttpCode(200)
  async decline(@CurrentUser() u: AuthUser, @Param('id', UuidPipe) id: string) {
    const inv = await this.prisma.invitation.findUnique({ where: { id } });
    if (!inv || inv.email !== u.email.toLowerCase()) throw notFound('Invitation');
    await this.prisma.invitation.update({ where: { id }, data: { revokedAt: new Date() } });
    return { ok: true };
  }
}
