import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  AdminRole,
  GatewayEnvironment,
  MerchantRole,
  MerchantStatus,
} from '@prisma/client';
import type { Request } from 'express';
import { PrismaService } from '../../common/prisma/prisma.module';
import { ApiKeyCryptoService } from '../../common/security/api-key-crypto.service';
import { JwtTokenService } from '../../common/security/jwt-token.service';
import { SessionService } from './session.service';

export interface MerchantPrincipal {
  readonly authType: 'SESSION' | 'API_KEY';
  readonly merchantId: string;
  readonly merchantStatus: MerchantStatus;
  readonly userId?: string;
  readonly role?: MerchantRole;
  readonly sessionId?: string;
  readonly jti?: string;
  readonly exp?: number;
  readonly apiKeyId?: string;
  readonly environment?: GatewayEnvironment;
  readonly scopes?: readonly string[];
}

export interface AdminPrincipal {
  readonly adminUserId: string;
  readonly email: string;
  readonly role: AdminRole;
  readonly sessionId: string;
  readonly jti: string;
  readonly exp: number;
}

export interface AuthenticatedRequest extends Request {
  merchantPrincipal?: MerchantPrincipal;
  adminPrincipal?: AdminPrincipal;
}

export const MERCHANT_ROLES_KEY = 'sakurapay:merchant_roles';
export const RequireMerchantRoles = (...roles: MerchantRole[]) =>
  SetMetadata(MERCHANT_ROLES_KEY, roles);

const MERCHANT_ACCESS_KEY = 'sakurapay:merchant_access';
type MerchantScope = 'payments:read' | 'payments:write' | 'webhooks:manage' | 'merchant:read';
export const RequireMerchantAccess = (scope: MerchantScope, ...writeRoles: MerchantRole[]) =>
  SetMetadata(MERCHANT_ACCESS_KEY, { scope, writeRoles });

export const ADMIN_ROLES_KEY = 'sakurapay:admin_roles';
export const RequireAdminRoles = (...roles: AdminRole[]) =>
  SetMetadata(ADMIN_ROLES_KEY, roles);

export const CurrentMerchant = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): MerchantPrincipal => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.merchantPrincipal) {
      throw new UnauthorizedException('Merchant authentication required');
    }
    return req.merchantPrincipal;
  },
);

export const CurrentAdmin = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AdminPrincipal => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.adminPrincipal) {
      throw new UnauthorizedException('Admin authentication required');
    }
    return req.adminPrincipal;
  },
);

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers['authorization'];
  if (!authHeader || typeof authHeader !== 'string') return null;
  if (!authHeader.toLowerCase().startsWith('bearer ')) return null;
  return authHeader.slice(7).trim() || null;
}

function extractRawApiKey(req: Request): string | null {
  const xApiKey = req.headers['x-api-key'];
  if (typeof xApiKey === 'string' && xApiKey.trim().startsWith('sk_')) {
    return xApiKey.trim();
  }
  const bearer = extractBearerToken(req);
  if (bearer && bearer.startsWith('sk_')) {
    return bearer;
  }
  return null;
}

@Injectable()
export class MerchantSessionGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtTokenService,
    private readonly sessionService: SessionService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = extractBearerToken(req);
    if (!token || token.startsWith('sk_')) {
      throw new UnauthorizedException('Valid merchant access token required');
    }

    const claims = this.jwtService.verifyMerchantAccessToken(token);
    await this.sessionService.getActiveSession(
      'merchant',
      claims.sid,
      claims.jti,
    );

    const membership = await this.prisma.merchantMember.findUnique({
      where: {
        merchantId_userId: {
          merchantId: claims.merchantId,
          userId: claims.sub,
        },
      },
      include: {
        user: { select: { id: true, deletedAt: true } },
        merchant: { select: { id: true, status: true, deletedAt: true } },
      },
    });

    if (
      !membership ||
      membership.user.deletedAt !== null ||
      membership.merchant.deletedAt !== null
    ) {
      throw new UnauthorizedException('Merchant membership is inactive');
    }

    if (
      membership.merchant.status === MerchantStatus.SUSPENDED ||
      membership.merchant.status === MerchantStatus.REJECTED
    ) {
      throw new ForbiddenException(
        `Merchant account is ${membership.merchant.status} and cannot access API resources`,
      );
    }

    req.merchantPrincipal = {
      authType: 'SESSION',
      merchantId: membership.merchant.id,
      merchantStatus: membership.merchant.status,
      userId: membership.user.id,
      role: membership.role,
      sessionId: claims.sid,
      jti: claims.jti,
      exp: claims.exp,
    };

    return true;
  }
}

@Injectable()
export class MerchantApiKeyOrSessionGuard implements CanActivate {
  constructor(
    private readonly apiKeyCrypto: ApiKeyCryptoService,
    private readonly prisma: PrismaService,
    private readonly sessionGuard: MerchantSessionGuard,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const rawApiKey = extractRawApiKey(req);

    const access = this.reflector.getAllAndOverride<{ scope: MerchantScope; writeRoles: MerchantRole[] }>(
      MERCHANT_ACCESS_KEY, [context.getHandler(), context.getClass()],
    );
    if (!rawApiKey) {
      if (!await this.sessionGuard.canActivate(context)) return false;
      const role = req.merchantPrincipal?.role;
      if (access?.writeRoles.length && (!role || !access.writeRoles.includes(role))) {
        throw new ForbiddenException('Insufficient merchant role for this operation');
      }
      return true;
    }

    const parsed = this.apiKeyCrypto.parseRawApiKey(rawApiKey);
    if (!parsed) {
      throw new UnauthorizedException('Invalid API key format');
    }

    const apiKeyRecord = await this.prisma.apiKey.findUnique({
      where: { keyPrefix: parsed.keyPrefix },
      include: {
        merchant: {
          select: { id: true, status: true, deletedAt: true },
        },
      },
    });

    if (
      !apiKeyRecord ||
      apiKeyRecord.revokedAt !== null ||
      apiKeyRecord.merchant.deletedAt !== null ||
      !this.apiKeyCrypto.verifyRawKey(rawApiKey, apiKeyRecord.keyHash)
    ) {
      throw new UnauthorizedException('Invalid or revoked API key');
    }

    if (
      apiKeyRecord.expiresAt !== null &&
      apiKeyRecord.expiresAt.getTime() <= Date.now()
    ) {
      throw new UnauthorizedException('API key has expired');
    }

    const merchantStatus = apiKeyRecord.merchant.status;
    if (
      merchantStatus === MerchantStatus.SUSPENDED ||
      merchantStatus === MerchantStatus.REJECTED
    ) {
      throw new ForbiddenException(
        `Merchant account is ${merchantStatus} and cannot access API resources`,
      );
    }

    if (
      apiKeyRecord.environment === GatewayEnvironment.LIVE &&
      merchantStatus !== MerchantStatus.ACTIVE
    ) {
      throw new ForbiddenException(
        'LIVE API keys require an ACTIVE approved merchant account',
      );
    }

    const scopes = Array.isArray(apiKeyRecord.scopes)
      ? (apiKeyRecord.scopes as string[])
      : [];
    if (!access || !scopes.includes(access.scope)) {
      throw new ForbiddenException(
        access
          ? 'API key requires scope ' + access.scope
          : 'Route does not permit API key access without declared scope',
      );
    }

    const nowMs = Date.now();
    if (apiKeyRecord.lastUsedAt === null) {
      await this.prisma.apiKey.update({
        where: { id: apiKeyRecord.id },
        data: { lastUsedAt: new Date(nowMs) },
      });
    } else if (nowMs - apiKeyRecord.lastUsedAt.getTime() > 60_000) {
      void this.prisma.apiKey
        .update({
          where: { id: apiKeyRecord.id },
          data: { lastUsedAt: new Date(nowMs) },
        })
        .catch(() => undefined);
    }

    req.merchantPrincipal = {
      authType: 'API_KEY',
      merchantId: apiKeyRecord.merchant.id,
      merchantStatus,
      apiKeyId: apiKeyRecord.id,
      environment: apiKeyRecord.environment,
      scopes,
    };

    return true;
  }
}

@Injectable()
export class MerchantRolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<
      MerchantRole[] | undefined
    >(MERCHANT_ROLES_KEY, [context.getHandler(), context.getClass()]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const principal = req.merchantPrincipal;
    if (!principal) {
      throw new UnauthorizedException('Merchant authentication required');
    }

    if (principal.authType === 'API_KEY') {
      throw new ForbiddenException(
        'This management operation requires an interactive dashboard session with sufficient role privileges',
      );
    }

    if (!principal.role || !requiredRoles.includes(principal.role)) {
      throw new ForbiddenException(
        `Insufficient merchant role; requires one of: ${requiredRoles.join(', ')}`,
      );
    }

    return true;
  }
}

@Injectable()
export class AdminSessionGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtTokenService,
    private readonly sessionService: SessionService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = extractBearerToken(req);
    if (!token) {
      throw new UnauthorizedException('Valid admin access token required');
    }

    const claims = this.jwtService.verifyAdminAccessToken(token);
    await this.sessionService.getActiveSession('admin', claims.sid, claims.jti);

    const admin = await this.prisma.adminUser.findUnique({
      where: { id: claims.sub },
    });

    if (!admin || !admin.isActive) {
      throw new UnauthorizedException('Admin account is inactive or missing');
    }

    req.adminPrincipal = {
      adminUserId: admin.id,
      email: admin.email,
      role: admin.role,
      sessionId: claims.sid,
      jti: claims.jti,
      exp: claims.exp,
    };

    return true;
  }
}

@Injectable()
export class AdminRolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<
      AdminRole[] | undefined
    >(ADMIN_ROLES_KEY, [context.getHandler(), context.getClass()]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const principal = req.adminPrincipal;
    if (!principal) {
      throw new UnauthorizedException('Admin authentication required');
    }

    if (!requiredRoles.includes(principal.role)) {
      throw new ForbiddenException(
        `Insufficient admin role; requires one of: ${requiredRoles.join(', ')}`,
      );
    }

    return true;
  }
}
