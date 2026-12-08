import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AuditActorType,
  MerchantRole,
  MerchantStatus,
} from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import type { AppEnv } from '../../config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.module';
import { EncryptionService } from '../../common/security/encryption.service';
import { JwtTokenService } from '../../common/security/jwt-token.service';
import { PasswordService } from '../../common/security/password.service';
import { AuditService } from '../audit/audit.module';
import type {
  ForgotPasswordDto,
  LoginDto,
  RegisterMerchantDto,
  ResetPasswordDto,
} from './auth.dto';
import type { AdminPrincipal, MerchantPrincipal } from './auth.guards';
import { SessionService } from './session.service';
import {
  buildOtpAuthUri,
  generateTotpSecret,
  verifyTotpCode,
} from './totp.util';

export interface RequestMetadata {
  readonly ipAddress?: string;
  readonly userAgent?: string;
}

function buildSlug(businessName: string): string {
  const base = businessName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const suffix = randomBytes(3).toString('hex');
  return `${base || 'merchant'}-${suffix}`;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordService: PasswordService,
    private readonly jwtService: JwtTokenService,
    private readonly sessionService: SessionService,
    private readonly auditService: AuditService,
    private readonly configService: ConfigService<AppEnv, true>,
    @Optional() private readonly encryption?: EncryptionService,
  ) {}

  async registerMerchant(dto: RegisterMerchantDto, meta: RequestMetadata) {
    const normalizedEmail = dto.email.trim().toLowerCase();

    const existing = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });
    if (existing) {
      throw new ConflictException(
        'An account with this email address already exists',
      );
    }

    const passwordHash = await this.passwordService.hashPassword(dto.password);
    const slug = buildSlug(dto.businessName);

    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: normalizedEmail,
          fullName: dto.fullName.trim(),
          phone: dto.phone?.trim() ?? null,
          passwordHash,
        },
      });

      const merchant = await tx.merchant.create({
        data: {
          businessName: dto.businessName.trim(),
          slug,
          contactEmail: normalizedEmail,
          contactPhone: dto.phone?.trim() ?? null,
          status: MerchantStatus.PENDING,
        },
      });

      const membership = await tx.merchantMember.create({
        data: {
          merchantId: merchant.id,
          userId: user.id,
          role: MerchantRole.OWNER,
        },
      });

      await this.auditService.record(
        {
          merchantId: merchant.id,
          actorUserId: user.id,
          actorType: AuditActorType.MERCHANT_USER,
          action: 'merchant.registered',
          entityType: 'Merchant',
          entityId: merchant.id,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { status: merchant.status, role: membership.role },
        },
        tx,
      );

      return { user, merchant, membership };
    });

    const session = await this.sessionService.createSession({
      realm: 'merchant',
      subjectId: created.user.id,
      merchantId: created.merchant.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    const { token: accessToken } = this.jwtService.signMerchantAccessToken({
      userId: created.user.id,
      merchantId: created.merchant.id,
      role: created.membership.role,
      sessionId: session.sessionId,
    });

    return {
      user: {
        id: created.user.id,
        email: created.user.email,
        fullName: created.user.fullName,
        phone: created.user.phone,
      },
      merchant: {
        id: created.merchant.id,
        businessName: created.merchant.businessName,
        slug: created.merchant.slug,
        status: created.merchant.status,
        defaultCurrency: created.merchant.defaultCurrency,
        role: created.membership.role,
      },
      tokens: {
        accessToken,
        refreshToken: session.refreshToken,
        csrfToken: session.csrfToken,
        expiresAt: session.expiresAt,
      },
    };
  }

  async loginMerchant(dto: LoginDto, meta: RequestMetadata) {
    const normalizedEmail = dto.email.trim().toLowerCase();
    await this.sessionService.assertAccountNotLocked('merchant', normalizedEmail);

    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: {
        memberships: {
          include: {
            merchant: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    const validPassword = await this.passwordService.verifyPassword(
      dto.password,
      user?.deletedAt === null ? user.passwordHash : null,
    );

    if (!user || user.deletedAt !== null || !validPassword) {
      const lockState = await this.sessionService.recordFailedLoginAttempt(
        'merchant',
        normalizedEmail,
      );
      await this.auditService.record({
        merchantId: user?.memberships[0]?.merchantId,
        actorUserId: user?.id,
        actorType: AuditActorType.MERCHANT_USER,
        action: lockState.locked
          ? 'security.auth.account_locked'
          : 'security.auth.login_failed',
        entityType: 'User',
        entityId: user?.id ?? normalizedEmail,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { attempts: lockState.attempts, locked: lockState.locked },
      });
      if (lockState.locked) {
        await this.sessionService.assertAccountNotLocked('merchant', normalizedEmail);
      }
      throw new UnauthorizedException('Invalid email or password');
    }

    await this.sessionService.clearFailedLoginAttempts('merchant', normalizedEmail);

    const activeMembership = user.memberships.find(
      (m) => m.merchant.deletedAt === null,
    );
    if (!activeMembership) {
      throw new ForbiddenException('No active merchant workspace found');
    }

    if (
      activeMembership.merchant.status === MerchantStatus.REJECTED ||
      activeMembership.merchant.status === MerchantStatus.SUSPENDED
    ) {
      throw new ForbiddenException(
        `Merchant account is ${activeMembership.merchant.status}; contact platform compliance`,
      );
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const session = await this.sessionService.createSession({
      realm: 'merchant',
      subjectId: user.id,
      merchantId: activeMembership.merchantId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    const { token: accessToken } = this.jwtService.signMerchantAccessToken({
      userId: user.id,
      merchantId: activeMembership.merchantId,
      role: activeMembership.role,
      sessionId: session.sessionId,
    });

    await this.auditService.record({
      merchantId: activeMembership.merchantId,
      actorUserId: user.id,
      actorType: AuditActorType.MERCHANT_USER,
      action: 'auth.merchant.login',
      entityType: 'User',
      entityId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        phone: user.phone,
      },
      merchant: {
        id: activeMembership.merchant.id,
        businessName: activeMembership.merchant.businessName,
        slug: activeMembership.merchant.slug,
        status: activeMembership.merchant.status,
        defaultCurrency: activeMembership.merchant.defaultCurrency,
        role: activeMembership.role,
      },
      tokens: {
        accessToken,
        refreshToken: session.refreshToken,
        csrfToken: session.csrfToken,
        expiresAt: session.expiresAt,
      },
    };
  }

  async refreshMerchantSession(rawRefreshToken: string) {
    const rotated = await this.sessionService.rotateRefreshToken(
      'merchant',
      rawRefreshToken,
    );

    if (!rotated.record.merchantId) {
      throw new UnauthorizedException('Invalid merchant session context');
    }

    const membership = await this.prisma.merchantMember.findUnique({
      where: {
        merchantId_userId: {
          merchantId: rotated.record.merchantId,
          userId: rotated.record.subjectId,
        },
      },
      include: { merchant: true, user: true },
    });

    if (
      !membership ||
      membership.user.deletedAt !== null ||
      membership.merchant.deletedAt !== null
    ) {
      await this.sessionService.revokeSession(
        'merchant',
        rotated.record.sessionId,
        rotated.record.subjectId,
      );
      throw new UnauthorizedException('Merchant membership is no longer valid');
    }

    if (
      membership.merchant.status === MerchantStatus.SUSPENDED ||
      membership.merchant.status === MerchantStatus.REJECTED
    ) {
      await this.sessionService.revokeSession(
        'merchant',
        rotated.record.sessionId,
        rotated.record.subjectId,
      );
      throw new ForbiddenException(
        `Merchant account is ${membership.merchant.status}; contact platform compliance`,
      );
    }

    const { token: accessToken } = this.jwtService.signMerchantAccessToken({
      userId: membership.userId,
      merchantId: membership.merchantId,
      role: membership.role,
      sessionId: rotated.record.sessionId,
    });

    return {
      accessToken,
      refreshToken: rotated.newRefreshToken,
      csrfToken: rotated.csrfToken,
    };
  }

  async logoutMerchant(principal: MerchantPrincipal): Promise<{ loggedOut: true }> {
    if (principal.jti && principal.exp) {
      await this.sessionService.revokeAccessTokenJti(
        principal.jti,
        principal.exp,
      );
    }
    if (principal.sessionId) {
      await this.sessionService.revokeSession(
        'merchant',
        principal.sessionId,
        principal.userId,
      );
    }
    return { loggedOut: true };
  }

  async logoutAllMerchantSessions(
    principal: MerchantPrincipal,
  ): Promise<{ revokedAll: true }> {
    if (principal.jti && principal.exp) {
      await this.sessionService.revokeAccessTokenJti(
        principal.jti,
        principal.exp,
      );
    }
    if (principal.userId) {
      await this.sessionService.revokeAllSubjectSessions(
        'merchant',
        principal.userId,
      );
    }
    return { revokedAll: true };
  }

  async getMerchantMe(principal: MerchantPrincipal) {
    const [user, merchant] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: principal.userId! },
        select: {
          id: true,
          email: true,
          fullName: true,
          phone: true,
          isEmailVerified: true,
          lastLoginAt: true,
          createdAt: true,
        },
      }),
      this.prisma.merchant.findUniqueOrThrow({
        where: { id: principal.merchantId },
        select: {
          id: true,
          businessName: true,
          slug: true,
          status: true,
          defaultCurrency: true,
          approvedAt: true,
        },
      }),
    ]);

    return {
      user,
      merchant,
      role: principal.role,
    };
  }

  async requestPasswordReset(
    dto: ForgotPasswordDto,
  ): Promise<{ accepted: true }> {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (user && user.deletedAt === null) {
      await this.sessionService.createPasswordResetToken(user.id);
    }

    // Uniform response prevents email enumeration
    return { accepted: true };
  }

  async resetPassword(
    dto: ResetPasswordDto,
    meta: RequestMetadata,
  ): Promise<{ passwordReset: true }> {
    const userId = await this.sessionService.consumePasswordResetToken(
      dto.token,
    );
    if (!userId) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, deletedAt: true },
    });
    if (!user || user.deletedAt !== null) {
      throw new UnauthorizedException('User account is no longer active');
    }

    const passwordHash = await this.passwordService.hashPassword(
      dto.newPassword,
    );

    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    await this.sessionService.revokeAllSubjectSessions('merchant', userId);

    await this.auditService.record({
      actorUserId: userId,
      actorType: AuditActorType.MERCHANT_USER,
      action: 'auth.merchant.password_reset',
      entityType: 'User',
      entityId: userId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { passwordReset: true };
  }

  async loginAdmin(dto: LoginDto, meta: RequestMetadata) {
    const normalizedEmail = dto.email.trim().toLowerCase();
    await this.sessionService.assertAccountNotLocked('admin', normalizedEmail);

    const admin = await this.prisma.adminUser.findUnique({
      where: { email: normalizedEmail },
    });

    const validPassword = await this.passwordService.verifyPassword(
      dto.password,
      admin?.isActive ? admin.passwordHash : null,
    );

    if (!admin || !admin.isActive || !validPassword) {
      const lockState = await this.sessionService.recordFailedLoginAttempt(
        'admin',
        normalizedEmail,
      );
      await this.auditService.record({
        actorAdminId: admin?.id,
        actorType: AuditActorType.ADMIN_USER,
        action: lockState.locked
          ? 'security.auth.admin_account_locked'
          : 'security.auth.admin_login_failed',
        entityType: 'AdminUser',
        entityId: admin?.id ?? normalizedEmail,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { attempts: lockState.attempts, locked: lockState.locked },
      });
      if (lockState.locked) {
        await this.sessionService.assertAccountNotLocked('admin', normalizedEmail);
      }
      throw new UnauthorizedException('Invalid admin credentials');
    }

    const requireMfaEnv = this.configService.get('ADMIN_REQUIRE_MFA', {
      infer: true,
    });
    if (admin.mfaEnabled) {
      if (!this.encryption || !admin.totpEncryptedSecret) {
        throw new UnauthorizedException('Admin MFA configuration unavailable');
      }
      const totpSecret = this.encryption.decryptText(admin.totpEncryptedSecret);
      if (!dto.totpCode || !verifyTotpCode(totpSecret, dto.totpCode)) {
        const lockState = await this.sessionService.recordFailedLoginAttempt(
          'admin',
          normalizedEmail,
        );
        await this.auditService.record({
          actorAdminId: admin.id,
          actorType: AuditActorType.ADMIN_USER,
          action: 'security.auth.admin_mfa_failed',
          entityType: 'AdminUser',
          entityId: admin.id,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { attempts: lockState.attempts, locked: lockState.locked },
        });
        throw new UnauthorizedException('Valid MFA TOTP code required');
      }
    } else if (requireMfaEnv) {
      throw new ForbiddenException(
        'Administrator MFA enrollment is required by policy',
      );
    }

    await this.sessionService.clearFailedLoginAttempts('admin', normalizedEmail);

    await this.prisma.adminUser.update({
      where: { id: admin.id },
      data: { lastLoginAt: new Date() },
    });

    const session = await this.sessionService.createSession({
      realm: 'admin',
      subjectId: admin.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    const { token: accessToken } = this.jwtService.signAdminAccessToken({
      adminUserId: admin.id,
      role: admin.role,
      sessionId: session.sessionId,
    });

    await this.auditService.record({
      actorAdminId: admin.id,
      actorType: AuditActorType.ADMIN_USER,
      action: 'auth.admin.login',
      entityType: 'AdminUser',
      entityId: admin.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      admin: {
        id: admin.id,
        email: admin.email,
        fullName: admin.fullName,
        role: admin.role,
      },
      tokens: {
        accessToken,
        refreshToken: session.refreshToken,
        csrfToken: session.csrfToken,
        expiresAt: session.expiresAt,
      },
    };
  }

  async refreshAdminSession(rawRefreshToken: string) {
    const rotated = await this.sessionService.rotateRefreshToken(
      'admin',
      rawRefreshToken,
    );
    const admin = await this.prisma.adminUser.findUnique({
      where: { id: rotated.record.subjectId },
    });

    if (!admin || !admin.isActive) {
      await this.sessionService.revokeSession(
        'admin',
        rotated.record.sessionId,
        rotated.record.subjectId,
      );
      throw new UnauthorizedException('Admin account is inactive');
    }

    const { token: accessToken } = this.jwtService.signAdminAccessToken({
      adminUserId: admin.id,
      role: admin.role,
      sessionId: rotated.record.sessionId,
    });

    return {
      accessToken,
      refreshToken: rotated.newRefreshToken,
      csrfToken: rotated.csrfToken,
    };
  }

  async logoutAdmin(principal: AdminPrincipal): Promise<{ loggedOut: true }> {
    await this.sessionService.revokeAccessTokenJti(
      principal.jti,
      principal.exp,
    );
    await this.sessionService.revokeSession(
      'admin',
      principal.sessionId,
      principal.adminUserId,
    );
    return { loggedOut: true };
  }

  async logoutAllAdminSessions(
    principal: AdminPrincipal,
  ): Promise<{ revokedAll: true }> {
    await this.sessionService.revokeAccessTokenJti(
      principal.jti,
      principal.exp,
    );
    await this.sessionService.revokeAllSubjectSessions(
      'admin',
      principal.adminUserId,
    );
    await this.auditService.record({
      actorAdminId: principal.adminUserId,
      actorType: AuditActorType.ADMIN_USER,
      action: 'auth.admin.logout_all',
      entityType: 'AdminUser',
      entityId: principal.adminUserId,
    });
    return { revokedAll: true };
  }

  async enrollAdminMfa(principal: AdminPrincipal) {
    if (!this.encryption) {
      throw new BadRequestException('Encryption service unavailable');
    }
    const admin = await this.prisma.adminUser.findUniqueOrThrow({
      where: { id: principal.adminUserId },
      select: { id: true, email: true, mfaEnabled: true },
    });
    const secret = generateTotpSecret();
    const encryptedSecret = this.encryption.encryptText(secret);
    await this.prisma.adminUser.update({
      where: { id: admin.id },
      data: {
        totpEncryptedSecret: encryptedSecret,
        mfaEnabled: false,
      },
    });
    await this.auditService.record({
      actorAdminId: admin.id,
      actorType: AuditActorType.ADMIN_USER,
      action: 'auth.admin.mfa_enrolled',
      entityType: 'AdminUser',
      entityId: admin.id,
    });
    return {
      otpauthUri: buildOtpAuthUri({
        issuer: 'SakuraPay Admin',
        accountEmail: admin.email,
        secretBase32: secret,
      }),
      mfaEnabled: false,
    };
  }

  async enableAdminMfa(
    principal: AdminPrincipal,
    totpCode: string,
    meta: RequestMetadata,
  ) {
    if (!this.encryption) {
      throw new BadRequestException('Encryption service unavailable');
    }
    const admin = await this.prisma.adminUser.findUniqueOrThrow({
      where: { id: principal.adminUserId },
      select: { id: true, totpEncryptedSecret: true },
    });
    if (!admin.totpEncryptedSecret) {
      throw new BadRequestException('Call MFA enroll before enabling MFA');
    }
    const secret = this.encryption.decryptText(admin.totpEncryptedSecret);
    if (!verifyTotpCode(secret, totpCode)) {
      throw new BadRequestException('Invalid 6-digit TOTP verification code');
    }
    await this.prisma.adminUser.update({
      where: { id: admin.id },
      data: { mfaEnabled: true },
    });
    await this.auditService.record({
      actorAdminId: admin.id,
      actorType: AuditActorType.ADMIN_USER,
      action: 'auth.admin.mfa_enabled',
      entityType: 'AdminUser',
      entityId: admin.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return { mfaEnabled: true };
  }

  async getAdminMe(principal: AdminPrincipal) {
    const admin = await this.prisma.adminUser.findUniqueOrThrow({
      where: { id: principal.adminUserId },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        isActive: true,
        mfaEnabled: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });
    return { admin };
  }

  getGoogleOAuthStatus(): { configured: boolean; redirectUri: string } {
    const clientId = this.configService.get('GOOGLE_CLIENT_ID', { infer: true });
    const clientSecret = this.configService.get('GOOGLE_CLIENT_SECRET', {
      infer: true,
    });
    return {
      configured: Boolean(clientId && clientSecret),
      redirectUri: this.resolveGoogleRedirectUri(),
    };
  }

  async startGoogleOAuthRedirect(businessName?: string): Promise<string> {
    const merchantOrigin = this.configService.get('MERCHANT_WEB_ORIGIN', {
      infer: true,
    });
    const clientId = this.configService.get('GOOGLE_CLIENT_ID', { infer: true });
    const clientSecret = this.configService.get('GOOGLE_CLIENT_SECRET', {
      infer: true,
    });

    if (!clientId || !clientSecret) {
      return `${merchantOrigin}/register?error=google_not_configured`;
    }

    const state = randomBytes(24).toString('base64url');
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');

    const cleanBusinessName = businessName?.trim().slice(0, 120) || undefined;
    await this.sessionService.storeGoogleOAuthState(state, {
      codeVerifier,
      ...(cleanBusinessName ? { businessName: cleanBusinessName } : {}),
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: this.resolveGoogleRedirectUri(),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });

    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  async handleGoogleOAuthCallback(
    query: { code?: string; state?: string; error?: string },
    meta: RequestMetadata,
  ): Promise<string> {
    const merchantOrigin = this.configService.get('MERCHANT_WEB_ORIGIN', {
      infer: true,
    });

    if (query.error) {
      return `${merchantOrigin}/register?error=${encodeURIComponent(query.error)}`;
    }
    if (!query.code || !query.state) {
      return `${merchantOrigin}/register?error=missing_oauth_params`;
    }

    const clientId = this.configService.get('GOOGLE_CLIENT_ID', { infer: true });
    const clientSecret = this.configService.get('GOOGLE_CLIENT_SECRET', {
      infer: true,
    });
    if (!clientId || !clientSecret) {
      return `${merchantOrigin}/register?error=google_not_configured`;
    }

    const storedState = await this.sessionService.consumeGoogleOAuthState(
      query.state,
    );
    if (!storedState) {
      return `${merchantOrigin}/register?error=invalid_oauth_state`;
    }

    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: query.code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: this.resolveGoogleRedirectUri(),
          grant_type: 'authorization_code',
          code_verifier: storedState.codeVerifier,
        }).toString(),
      });

      if (!tokenRes.ok) {
        return `${merchantOrigin}/register?error=google_token_exchange_failed`;
      }

      const tokenJson = (await tokenRes.json()) as {
        access_token?: string;
        id_token?: string;
      };
      if (!tokenJson.access_token) {
        return `${merchantOrigin}/register?error=google_token_missing`;
      }

      const userInfoRes = await fetch(
        'https://openidconnect.googleapis.com/v1/userinfo',
        {
          headers: { Authorization: `Bearer ${tokenJson.access_token}` },
        },
      );
      if (!userInfoRes.ok) {
        return `${merchantOrigin}/register?error=google_userinfo_failed`;
      }

      const profile = (await userInfoRes.json()) as {
        email?: string;
        email_verified?: boolean;
        name?: string;
        given_name?: string;
      };

      if (!profile.email || !profile.email_verified) {
        return `${merchantOrigin}/register?error=google_email_unverified`;
      }

      const authPayload = await this.upsertGoogleMerchantAccount(
        {
          email: profile.email,
          fullName: profile.name?.trim() || profile.given_name?.trim() || profile.email.split('@')[0] || 'Merchant',
          businessName: storedState.businessName,
        },
        meta,
      );

      const exchangeCode = randomBytes(24).toString('base64url');
      await this.sessionService.storeGoogleExchangePayload(
        exchangeCode,
        authPayload,
      );

      return `${merchantOrigin}/google-callback?code=${encodeURIComponent(exchangeCode)}`;
    } catch (err) {
      const errCode =
        err instanceof ForbiddenException
          ? 'merchant_rejected'
          : 'google_auth_failed';
      return `${merchantOrigin}/register?error=${errCode}`;
    }
  }

  async exchangeGoogleAuthCode(code: string) {
    const payload = await this.sessionService.consumeGoogleExchangePayload<
      Record<string, unknown>
    >(code);
    if (!payload) {
      throw new UnauthorizedException(
        'Google authentication code is invalid or expired',
      );
    }
    return payload;
  }

  private resolveGoogleRedirectUri(): string {
    const explicit = this.configService.get('GOOGLE_REDIRECT_URI', {
      infer: true,
    });
    if (explicit) return explicit;
    const port = this.configService.get('PORT', { infer: true });
    const prefix = this.configService.get('API_PREFIX', { infer: true });
    return `http://localhost:${port}/${prefix}/auth/merchant/google/callback`;
  }

  private async upsertGoogleMerchantAccount(
    params: { email: string; fullName: string; businessName?: string },
    meta: RequestMetadata,
  ) {
    const normalizedEmail = params.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: {
        memberships: {
          include: { merchant: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (existing && existing.deletedAt === null) {
      let membership = existing.memberships.find(
        (m) => m.merchant.deletedAt === null,
      );

      if (
        membership?.merchant.status === MerchantStatus.REJECTED ||
        membership?.merchant.status === MerchantStatus.SUSPENDED
      ) {
        throw new ForbiddenException(
          `Merchant account is ${membership.merchant.status}; contact platform compliance`,
        );
      }

      if (!membership) {
        const workspaceName =
          params.businessName || `${params.fullName} Store`;
        membership = await this.prisma.$transaction(async (tx) => {
          const merchant = await tx.merchant.create({
            data: {
              businessName: workspaceName,
              slug: buildSlug(workspaceName),
              contactEmail: normalizedEmail,
              status: MerchantStatus.PENDING,
            },
          });
          return tx.merchantMember.create({
            data: {
              merchantId: merchant.id,
              userId: existing.id,
              role: MerchantRole.OWNER,
            },
            include: { merchant: true },
          });
        });
      }

      const invalidatedPreRegisteredPassword = !existing.isEmailVerified;
      const replacementPasswordHash = invalidatedPreRegisteredPassword
        ? await this.passwordService.hashPassword(randomBytes(32).toString('base64url'))
        : undefined;

      await this.prisma.user.update({
        where: { id: existing.id },
        data: {
          isEmailVerified: true,
          lastLoginAt: new Date(),
          ...(replacementPasswordHash ? { passwordHash: replacementPasswordHash } : {}),
        },
      });

      if (invalidatedPreRegisteredPassword) {
        await this.sessionService.revokeAllSubjectSessions('merchant', existing.id);
        await this.auditService.record({
          merchantId: membership.merchantId,
          actorUserId: existing.id,
          actorType: AuditActorType.SYSTEM,
          action: 'auth.merchant.unverified_password_invalidated',
          entityType: 'User',
          entityId: existing.id,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
      }

      const session = await this.sessionService.createSession({
        realm: 'merchant',
        subjectId: existing.id,
        merchantId: membership.merchantId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      const { token: accessToken } = this.jwtService.signMerchantAccessToken({
        userId: existing.id,
        merchantId: membership.merchantId,
        role: membership.role,
        sessionId: session.sessionId,
      });

      await this.auditService.record({
        merchantId: membership.merchantId,
        actorUserId: existing.id,
        actorType: AuditActorType.MERCHANT_USER,
        action: 'auth.merchant.google_login',
        entityType: 'User',
        entityId: existing.id,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return {
        user: {
          id: existing.id,
          email: existing.email,
          fullName: existing.fullName,
          phone: existing.phone,
        },
        merchant: {
          id: membership.merchant.id,
          businessName: membership.merchant.businessName,
          slug: membership.merchant.slug,
          status: membership.merchant.status,
          defaultCurrency: membership.merchant.defaultCurrency,
          role: membership.role,
        },
        tokens: {
          accessToken,
          refreshToken: session.refreshToken,
          csrfToken: session.csrfToken,
          expiresAt: session.expiresAt,
        },
      };
    }

    const randomSecret = randomBytes(32).toString('base64url');
    const passwordHash = await this.passwordService.hashPassword(
      `G00gle!${randomSecret}`,
    );
    const workspaceName = params.businessName || `${params.fullName} Store`;
    const slug = buildSlug(workspaceName);

    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: normalizedEmail,
          fullName: params.fullName.trim(),
          passwordHash,
          isEmailVerified: true,
          lastLoginAt: new Date(),
        },
      });

      const merchant = await tx.merchant.create({
        data: {
          businessName: workspaceName,
          slug,
          contactEmail: normalizedEmail,
          status: MerchantStatus.PENDING,
        },
      });

      const membership = await tx.merchantMember.create({
        data: {
          merchantId: merchant.id,
          userId: user.id,
          role: MerchantRole.OWNER,
        },
      });

      await this.auditService.record(
        {
          merchantId: merchant.id,
          actorUserId: user.id,
          actorType: AuditActorType.MERCHANT_USER,
          action: 'merchant.registered',
          entityType: 'Merchant',
          entityId: merchant.id,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: {
            status: merchant.status,
            role: membership.role,
            provider: 'google',
          },
        },
        tx,
      );

      return { user, merchant, membership };
    });

    const session = await this.sessionService.createSession({
      realm: 'merchant',
      subjectId: created.user.id,
      merchantId: created.merchant.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    const { token: accessToken } = this.jwtService.signMerchantAccessToken({
      userId: created.user.id,
      merchantId: created.merchant.id,
      role: created.membership.role,
      sessionId: session.sessionId,
    });

    return {
      user: {
        id: created.user.id,
        email: created.user.email,
        fullName: created.user.fullName,
        phone: created.user.phone,
      },
      merchant: {
        id: created.merchant.id,
        businessName: created.merchant.businessName,
        slug: created.merchant.slug,
        status: created.merchant.status,
        defaultCurrency: created.merchant.defaultCurrency,
        role: created.membership.role,
      },
      tokens: {
        accessToken,
        refreshToken: session.refreshToken,
        csrfToken: session.csrfToken,
        expiresAt: session.expiresAt,
      },
    };
  }
}
