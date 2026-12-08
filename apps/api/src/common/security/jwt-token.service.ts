import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { AppEnv } from '../../config/env.schema';

export type JwtRealm = 'merchant' | 'admin';

export interface MerchantJwtClaims {
  readonly sub: string; // userId
  readonly merchantId: string;
  readonly role: string;
  readonly sid: string; // Redis sessionId
  readonly jti: string;
  readonly iss: 'sakurapay-api';
  readonly aud: 'sakurapay-merchant';
  readonly iat: number;
  readonly exp: number;
}

export interface AdminJwtClaims {
  readonly sub: string; // adminUserId
  readonly role: string;
  readonly sid: string; // Redis sessionId
  readonly jti: string;
  readonly iss: 'sakurapay-api';
  readonly aud: 'sakurapay-admin';
  readonly iat: number;
  readonly exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64url');
}

function base64UrlDecodeToString(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

@Injectable()
export class JwtTokenService {
  private readonly merchantSecret: string;
  private readonly adminSecret: string;

  constructor(private readonly config: ConfigService<AppEnv, true>) {
    this.merchantSecret = this.config.get('JWT_MERCHANT_SECRET', {
      infer: true,
    });
    this.adminSecret = this.config.get('JWT_ADMIN_SECRET', { infer: true });
  }

  signMerchantAccessToken(params: {
    userId: string;
    merchantId: string;
    role: string;
    sessionId: string;
    ttlSeconds?: number;
  }): { token: string; claims: MerchantJwtClaims } {
    const now = Math.floor(Date.now() / 1000);
    const ttl = params.ttlSeconds ?? 900; // 15 minutes
    const claims: MerchantJwtClaims = {
      sub: params.userId,
      merchantId: params.merchantId,
      role: params.role,
      sid: params.sessionId,
      jti: randomUUID(),
      iss: 'sakurapay-api',
      aud: 'sakurapay-merchant',
      iat: now,
      exp: now + ttl,
    };
    return {
      token: this.signHs256(claims, this.merchantSecret),
      claims,
    };
  }

  signAdminAccessToken(params: {
    adminUserId: string;
    role: string;
    sessionId: string;
    ttlSeconds?: number;
  }): { token: string; claims: AdminJwtClaims } {
    const now = Math.floor(Date.now() / 1000);
    const ttl = params.ttlSeconds ?? 900; // 15 minutes
    const claims: AdminJwtClaims = {
      sub: params.adminUserId,
      role: params.role,
      sid: params.sessionId,
      jti: randomUUID(),
      iss: 'sakurapay-api',
      aud: 'sakurapay-admin',
      iat: now,
      exp: now + ttl,
    };
    return {
      token: this.signHs256(claims, this.adminSecret),
      claims,
    };
  }

  verifyMerchantAccessToken(token: string): MerchantJwtClaims {
    const payload = this.verifyHs256(
      token,
      this.merchantSecret,
      'sakurapay-merchant',
    );
    if (
      typeof payload['sub'] !== 'string' ||
      typeof payload['merchantId'] !== 'string' ||
      typeof payload['role'] !== 'string' ||
      typeof payload['sid'] !== 'string' ||
      typeof payload['jti'] !== 'string'
    ) {
      throw new UnauthorizedException('Malformed merchant access token');
    }
    return payload as unknown as MerchantJwtClaims;
  }

  verifyAdminAccessToken(token: string): AdminJwtClaims {
    const payload = this.verifyHs256(
      token,
      this.adminSecret,
      'sakurapay-admin',
    );
    if (
      typeof payload['sub'] !== 'string' ||
      typeof payload['role'] !== 'string' ||
      typeof payload['sid'] !== 'string' ||
      typeof payload['jti'] !== 'string'
    ) {
      throw new UnauthorizedException('Malformed admin access token');
    }
    return payload as unknown as AdminJwtClaims;
  }

  private signHs256(payload: object, secret: string): string {
    const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = base64UrlEncode(JSON.stringify(payload));
    const signingInput = `${header}.${body}`;
    const signature = createHmac('sha256', secret)
      .update(signingInput)
      .digest('base64url');
    return `${signingInput}.${signature}`;
  }

  private verifyHs256(
    token: string,
    secret: string,
    expectedAudience: 'sakurapay-merchant' | 'sakurapay-admin',
  ): Record<string, unknown> {
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new UnauthorizedException('Invalid token structure');
    }
    const [encodedHeader, encodedPayload, encodedSignature] = parts as [
      string,
      string,
      string,
    ];

    let header: Record<string, unknown>;
    let payload: Record<string, unknown>;
    try {
      header = JSON.parse(base64UrlDecodeToString(encodedHeader)) as Record<
        string,
        unknown
      >;
      payload = JSON.parse(base64UrlDecodeToString(encodedPayload)) as Record<
        string,
        unknown
      >;
    } catch {
      throw new UnauthorizedException('Invalid token encoding');
    }

    if (header['alg'] !== 'HS256' || header['typ'] !== 'JWT') {
      throw new UnauthorizedException('Unsupported token algorithm');
    }

    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const expectedSig = createHmac('sha256', secret)
      .update(signingInput)
      .digest();
    const providedSig = Buffer.from(encodedSignature, 'base64url');

    if (
      expectedSig.length !== providedSig.length ||
      !timingSafeEqual(expectedSig, providedSig)
    ) {
      throw new UnauthorizedException('Invalid token signature');
    }

    const now = Math.floor(Date.now() / 1000);
    if (typeof payload['exp'] !== 'number' || payload['exp'] <= now) {
      throw new UnauthorizedException('Access token has expired');
    }

    if (
      payload['iss'] !== 'sakurapay-api' ||
      payload['aud'] !== expectedAudience
    ) {
      throw new UnauthorizedException('Invalid token issuer or audience');
    }

    return payload;
  }
}
