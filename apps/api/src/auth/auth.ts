import { Controller, Get, HttpCode, Injectable, Logger, Patch, Post, Req, UnauthorizedException, HttpStatus } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import type { Prisma } from '@scent/database';
import { hashSecret, randomDigits, randomToken, sha256, verifySecret } from '@scent/database';
import { effectivePermissions, type Role } from '@scent/shared-types';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  refreshSchema,
  registerSchema,
  resetPasswordSchema,
  updateProfileSchema,
  verifyEmailSchema,
  type RegisterInput,
} from '@scent/validation';
import { AppError, ApiZodBody, ConfigService, PrismaService, ZBody, badRequest, conflict } from '../common/core';
import { CurrentUser, NoOrg, Public, type AppRequest, type AuthUser } from '../common/access';
import { AuditService } from '../audit/audit';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const CODE_TTL_MINUTES = 15;
const DUMMY_HASH = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

/**
 * Outbound email. No email provider is configured for local development, so messages are
 * stored in the DEV-ONLY mailbox (DEV_MAILBOX_ENABLED). Without it, nothing is delivered and
 * the API says so — it never pretends an email was sent.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}
  get deliveryMode(): 'DEV_MAILBOX' | 'NOT_CONFIGURED' {
    return this.config.get('DEV_MAILBOX_ENABLED') && !this.config.isProduction ? 'DEV_MAILBOX' : 'NOT_CONFIGURED';
  }
  async send(to: string, subject: string, body: string): Promise<'DEV_MAILBOX' | 'NOT_CONFIGURED'> {
    if (this.deliveryMode === 'DEV_MAILBOX') {
      await this.prisma.devMailboxMessage.create({ data: { to, subject, body } });
    } else {
      this.logger.warn(`No email provider configured — "${subject}" was NOT delivered`);
    }
    return this.deliveryMode;
  }
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  private async issueTokens(user: { id: string; email: string }, familyId: string = randomUUID(), userAgent?: string) {
    const accessToken = await this.jwt.signAsync({ sub: user.id, email: user.email, typ: 'access' });
    const refreshToken = randomToken(32);
    const row = await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: sha256(refreshToken),
        familyId,
        userAgent: userAgent?.slice(0, 200),
        expiresAt: new Date(Date.now() + this.config.get('REFRESH_TOKEN_TTL_DAYS') * 86_400_000),
      },
    });
    return { accessToken, refreshToken, refreshTokenId: row.id, expiresIn: this.config.get('JWT_ACCESS_TTL_SECONDS') };
  }

  private async sendCode(userId: string, email: string, purpose: 'VERIFY_EMAIL' | 'RESET_PASSWORD') {
    const code = randomDigits(6);
    await this.prisma.oneTimeCode.updateMany({ where: { userId, purpose, consumedAt: null }, data: { consumedAt: new Date() } });
    await this.prisma.oneTimeCode.create({
      data: { userId, purpose, codeHash: await hashSecret(code), expiresAt: new Date(Date.now() + CODE_TTL_MINUTES * 60_000) },
    });
    const subject = purpose === 'VERIFY_EMAIL' ? 'Verify your ScentOS email' : 'Reset your ScentOS password';
    return this.mail.send(email, subject, `Your code is ${code}. It expires in ${CODE_TTL_MINUTES} minutes.`);
  }

  private async consumeCode(userId: string, purpose: 'VERIFY_EMAIL' | 'RESET_PASSWORD', code: string) {
    const row = await this.prisma.oneTimeCode.findFirst({
      where: { userId, purpose, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!row || row.attempts >= 5) throw badRequest('CODE_INVALID', 'This code is invalid or has expired. Request a new one.');
    if (!(await verifySecret(code, row.codeHash))) {
      await this.prisma.oneTimeCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
      throw badRequest('CODE_INVALID', 'Incorrect code');
    }
    await this.prisma.oneTimeCode.update({ where: { id: row.id }, data: { consumedAt: new Date() } });
  }

  async register(input: RegisterInput, userAgent?: string) {
    if (await this.prisma.user.findUnique({ where: { email: input.email } })) {
      throw conflict('EMAIL_TAKEN', 'An account with this email already exists');
    }
    if (input.accountType === 'BUSINESS' && !input.organizationName) {
      throw badRequest('ORGANIZATION_NAME_REQUIRED', 'Enter your business name');
    }
    const timezone = input.timezone ?? 'UTC';
    const user = await this.prisma.user.create({
      data: { email: input.email, fullName: input.fullName, passwordHash: await hashSecret(input.password), timezone },
    });
    const org = await this.prisma.organization.create({
      data: {
        name: input.accountType === 'BUSINESS' ? input.organizationName! : `${input.fullName.split(' ')[0]}'s space`,
        type: input.accountType === 'BUSINESS' ? 'BUSINESS' : 'PERSONAL',
        timezone,
        members: { create: { userId: user.id, role: 'OWNER' } },
      },
    });
    const delivery = await this.sendCode(user.id, user.email, 'VERIFY_EMAIL');
    await this.audit.log({ organizationId: org.id, actorId: user.id, action: 'user.registered', entityType: 'User', entityId: user.id });
    return { ...(await this.issueTokens(user, undefined, userAgent)), user: await this.me(user.id), emailDelivery: delivery };
  }

  async login(email: string, password: string, userAgent?: string, ip?: string) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      await verifySecret(password, DUMMY_HASH); // equalise timing
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect' });
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new AppError(HttpStatus.TOO_MANY_REQUESTS, 'ACCOUNT_LOCKED', `Too many failed attempts. Try again after ${user.lockedUntil.toISOString()}`);
    }
    if (!(await verifySecret(password, user.passwordHash))) {
      const failed = user.failedLoginCount + 1;
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginCount: failed >= MAX_FAILED_LOGINS ? 0 : failed, lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null },
      });
      await this.audit.log({ actorId: user.id, action: 'auth.login_failed', entityType: 'User', entityId: user.id, ip });
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect' });
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
    await this.audit.log({ actorId: user.id, action: 'auth.login', entityType: 'User', entityId: user.id, ip });
    return { ...(await this.issueTokens(user, undefined, userAgent)), user: await this.me(user.id) };
  }

  /** Refresh-token rotation with reuse detection: replaying a rotated token revokes the whole family. */
  async refresh(token: string, userAgent?: string) {
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    const invalid = () => new UnauthorizedException({ code: 'REFRESH_INVALID', message: 'Session expired — sign in again' });
    if (!row) throw invalid();
    if (row.revokedAt) {
      await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log({ actorId: row.userId, action: 'auth.refresh_reuse_detected', entityType: 'User', entityId: row.userId });
      throw invalid();
    }
    if (row.expiresAt < new Date()) throw invalid();
    const next = await this.issueTokens(row.user, row.familyId, userAgent);
    await this.prisma.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date(), replacedById: next.refreshTokenId } });
    return next;
  }

  async logout(token: string) {
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (row) await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    return { ok: true };
  }

  async verifyEmail(email: string, code: string) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) throw badRequest('CODE_INVALID', 'This code is invalid or has expired. Request a new one.');
    if (user.emailVerifiedAt) return { verified: true };
    await this.consumeCode(user.id, 'VERIFY_EMAIL', code);
    await this.prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    return { verified: true };
  }

  async resendVerification(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.emailVerifiedAt) return { verified: true, emailDelivery: null };
    return { verified: false, emailDelivery: await this.sendCode(user.id, user.email, 'VERIFY_EMAIL') };
  }

  async forgotPassword(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (user) await this.sendCode(user.id, user.email, 'RESET_PASSWORD');
    // Same response whether or not the account exists (no account enumeration).
    return { ok: true, emailDelivery: this.mail.deliveryMode };
  }

  async resetPassword(email: string, code: string, newPassword: string) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) throw badRequest('CODE_INVALID', 'This code is invalid or has expired. Request a new one.');
    await this.consumeCode(user.id, 'RESET_PASSWORD', code);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashSecret(newPassword), failedLoginCount: 0, lockedUntil: null, emailVerifiedAt: user.emailVerifiedAt ?? new Date() },
    });
    await this.prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.log({ actorId: user.id, action: 'auth.password_reset', entityType: 'User', entityId: user.id });
    return { ok: true };
  }

  async changePassword(userId: string, current: string, next: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await verifySecret(current, user.passwordHash))) throw badRequest('INVALID_CREDENTIALS', 'Current password is incorrect');
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashSecret(next) } });
    await this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.log({ actorId: userId, action: 'auth.password_changed', entityType: 'User', entityId: userId });
    return { ok: true, reauthenticate: true };
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { memberships: { where: { status: 'ACTIVE' }, include: { organization: true, locations: true } } },
    });
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
      emailVerified: !!user.emailVerifiedAt,
      timezone: user.timezone,
      language: user.language,
      theme: user.theme,
      notificationPreferences: user.notificationPreferences,
      createdAt: user.createdAt,
      organizations: user.memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        type: m.organization.type,
        timezone: m.organization.timezone,
        role: m.role,
        memberId: m.id,
        permissions: effectivePermissions(m.role as Role, m.grantedPermissions, m.revokedPermissions),
        locationIds: m.locations.map((l) => l.locationId),
      })),
    };
  }
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiZodBody(registerSchema)
  register(@ZBody(registerSchema) body: RegisterInput, @Req() req: AppRequest) {
    return this.auth.register(body, req.headers['user-agent']);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiZodBody(loginSchema)
  login(@ZBody(loginSchema) body: { email: string; password: string }, @Req() req: AppRequest) {
    return this.auth.login(body.email, body.password, req.headers['user-agent'], req.ip);
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiZodBody(refreshSchema)
  refresh(@ZBody(refreshSchema) body: { refreshToken: string }, @Req() req: AppRequest) {
    return this.auth.refresh(body.refreshToken, req.headers['user-agent']);
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  @ApiZodBody(refreshSchema)
  logout(@ZBody(refreshSchema) body: { refreshToken: string }) {
    return this.auth.logout(body.refreshToken);
  }

  @Public()
  @Post('verify-email')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiZodBody(verifyEmailSchema)
  verify(@ZBody(verifyEmailSchema) body: { email: string; code: string }) {
    return this.auth.verifyEmail(body.email, body.code);
  }

  @NoOrg()
  @ApiBearerAuth()
  @Post('resend-verification')
  @HttpCode(200)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  resend(@CurrentUser() u: AuthUser) {
    return this.auth.resendVerification(u.id);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiZodBody(forgotPasswordSchema)
  forgot(@ZBody(forgotPasswordSchema) body: { email: string }) {
    return this.auth.forgotPassword(body.email);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiZodBody(resetPasswordSchema)
  reset(@ZBody(resetPasswordSchema) body: { email: string; code: string; newPassword: string }) {
    return this.auth.resetPassword(body.email, body.code, body.newPassword);
  }
}

@ApiTags('users')
@ApiBearerAuth()
@NoOrg()
@Controller('users')
export class UsersController {
  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('me')
  me(@CurrentUser() u: AuthUser) {
    return this.auth.me(u.id);
  }

  @Patch('me')
  @ApiZodBody(updateProfileSchema)
  async update(@CurrentUser() u: AuthUser, @ZBody(updateProfileSchema) body: Record<string, unknown>) {
    if (body.notificationPreferences) {
      const current = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
      body.notificationPreferences = { ...(current.notificationPreferences as Record<string, boolean>), ...(body.notificationPreferences as Record<string, boolean>) };
    }
    await this.prisma.user.update({ where: { id: u.id }, data: body as Prisma.UserUpdateInput });
    return this.auth.me(u.id);
  }

  @Post('me/change-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiZodBody(changePasswordSchema)
  changePassword(@CurrentUser() u: AuthUser, @ZBody(changePasswordSchema) body: { currentPassword: string; newPassword: string }) {
    return this.auth.changePassword(u.id, body.currentPassword, body.newPassword);
  }
}
