import {
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { RedisService } from '../../common/redis/redis.module';
import type { JwtRealm } from '../../common/security/jwt-token.service';

const ROTATE_REFRESH_TOKEN_LUA = `
local raw = redis.call('GET', KEYS[1])
if not raw then
  return {'MISSING'}
end
local rec = cjson.decode(raw)
if rec.refreshTokenHash ~= ARGV[1] then
  redis.call('DEL', KEYS[1])
  if rec.subjectId then
    redis.call('SREM', ARGV[3] .. rec.subjectId, ARGV[4])
  end
  return {'REUSE', rec.subjectId or ''}
end
local ttl = redis.call('TTL', KEYS[1])
if ttl <= 0 then
  ttl = tonumber(ARGV[5])
end
rec.refreshTokenHash = ARGV[2]
local updated = cjson.encode(rec)
redis.call('SET', KEYS[1], updated, 'EX', ttl)
return {'OK', updated}
`;

export interface StoredSessionRecord {
  readonly sessionId: string;
  readonly realm: JwtRealm;
  readonly subjectId: string; // userId or adminUserId
  readonly merchantId?: string;
  readonly refreshTokenHash: string;
  readonly csrfToken: string;
  readonly ipAddress?: string;
  readonly userAgent?: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const PASSWORD_RESET_TTL_SECONDS = 15 * 60; // 15 minutes

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

@Injectable()
export class SessionService {
  constructor(private readonly redisService: RedisService) {}

  async createSession(params: {
    realm: JwtRealm;
    subjectId: string;
    merchantId?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{
    sessionId: string;
    refreshToken: string;
    csrfToken: string;
    expiresAt: string;
  }> {
    const client = this.redisService.getClient();
    const sessionId = randomUUID();
    const secretPart = randomBytes(32).toString('base64url');
    const refreshToken = `${sessionId}.${secretPart}`;
    const csrfToken = randomBytes(24).toString('hex');
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + SESSION_TTL_SECONDS * 1000,
    ).toISOString();

    const record: StoredSessionRecord = {
      sessionId,
      realm: params.realm,
      subjectId: params.subjectId,
      ...(params.merchantId ? { merchantId: params.merchantId } : {}),
      refreshTokenHash: sha256Hex(refreshToken),
      csrfToken,
      ...(params.ipAddress ? { ipAddress: params.ipAddress } : {}),
      ...(params.userAgent ? { userAgent: params.userAgent } : {}),
      createdAt: now.toISOString(),
      expiresAt,
    };

    const sessionKey = this.sessionKey(params.realm, sessionId);
    const indexKey = this.subjectSessionsKey(params.realm, params.subjectId);

    await client
      .multi()
      .set(sessionKey, JSON.stringify(record), 'EX', SESSION_TTL_SECONDS)
      .sadd(indexKey, sessionId)
      .expire(indexKey, SESSION_TTL_SECONDS)
      .exec();

    return { sessionId, refreshToken, csrfToken, expiresAt };
  }

  async rotateRefreshToken(
    realm: JwtRealm,
    rawRefreshToken: string,
  ): Promise<{
    record: StoredSessionRecord;
    newRefreshToken: string;
    csrfToken: string;
  }> {
    const dotIndex = rawRefreshToken.indexOf('.');
    if (dotIndex <= 0) {
      throw new UnauthorizedException('Malformed refresh token');
    }
    const sessionId = rawRefreshToken.slice(0, dotIndex);
    const client = this.redisService.getClient();
    const key = this.sessionKey(realm, sessionId);
    const providedHashHex = sha256Hex(rawRefreshToken);
    const nextSecret = randomBytes(32).toString('base64url');
    const newRefreshToken = `${sessionId}.${nextSecret}`;
    const nextHashHex = sha256Hex(newRefreshToken);
    const indexPrefix = `sp:sess_idx:${realm}:`;

    const evalRes = (await client.eval(
      ROTATE_REFRESH_TOKEN_LUA,
      1,
      key,
      providedHashHex,
      nextHashHex,
      indexPrefix,
      sessionId,
      String(SESSION_TTL_SECONDS),
    )) as [string, string?];

    const outcome = evalRes?.[0];
    if (outcome === 'MISSING') {
      throw new UnauthorizedException('Session expired or invalidated');
    }
    if (outcome === 'REUSE') {
      throw new UnauthorizedException(
        'Refresh token reuse detected; session revoked',
      );
    }
    if (outcome !== 'OK' || !evalRes[1]) {
      throw new UnauthorizedException('Session rotation failed');
    }

    const updatedRecord = JSON.parse(evalRes[1]) as StoredSessionRecord;
    return {
      record: updatedRecord,
      newRefreshToken,
      csrfToken: updatedRecord.csrfToken,
    };
  }

  async getActiveSession(
    realm: JwtRealm,
    sessionId: string,
    jti: string,
  ): Promise<StoredSessionRecord> {
    const client = this.redisService.getClient();
    const [isJtiRevoked, rawSession] = await Promise.all([
      client.exists(this.revokedJtiKey(jti)),
      client.get(this.sessionKey(realm, sessionId)),
    ]);

    if (isJtiRevoked || !rawSession) {
      throw new UnauthorizedException('Session is no longer active');
    }

    return JSON.parse(rawSession) as StoredSessionRecord;
  }

  async revokeAccessTokenJti(jti: string, expUnixSeconds: number): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    const remaining = Math.max(expUnixSeconds - now, 1);
    await this.redisService
      .getClient()
      .set(this.revokedJtiKey(jti), '1', 'EX', remaining);
  }

  async revokeSession(
    realm: JwtRealm,
    sessionId: string,
    subjectId?: string,
  ): Promise<void> {
    const client = this.redisService.getClient();
    const key = this.sessionKey(realm, sessionId);
    let resolvedSubjectId = subjectId;

    if (!resolvedSubjectId) {
      const existing = await client.get(key);
      if (existing) {
        resolvedSubjectId = (JSON.parse(existing) as StoredSessionRecord)
          .subjectId;
      }
    }

    await client.del(key);
    if (resolvedSubjectId) {
      await client.srem(
        this.subjectSessionsKey(realm, resolvedSubjectId),
        sessionId,
      );
    }
  }

  async revokeAllSubjectSessions(
    realm: JwtRealm,
    subjectId: string,
  ): Promise<void> {
    const client = this.redisService.getClient();
    const indexKey = this.subjectSessionsKey(realm, subjectId);
    const sessionIds = await client.smembers(indexKey);

    if (sessionIds.length > 0) {
      const keys = sessionIds.map((sid) => this.sessionKey(realm, sid));
      await client.del(...keys, indexKey);
    } else {
      await client.del(indexKey);
    }
  }

  async createPasswordResetToken(userId: string): Promise<string> {
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = sha256Hex(rawToken);
    await this.redisService
      .getClient()
      .set(
        this.passwordResetKey(tokenHash),
        userId,
        'EX',
        PASSWORD_RESET_TTL_SECONDS,
      );
    return rawToken;
  }

  async consumePasswordResetToken(rawToken: string): Promise<string | null> {
    const tokenHash = sha256Hex(rawToken.trim());
    const key = this.passwordResetKey(tokenHash);
    const client = this.redisService.getClient();
    const res = await client.multi().get(key).del(key).exec();
    const userId = res?.[0]?.[1];
    return typeof userId === 'string' && userId.length > 0 ? userId : null;
  }

  async storeGoogleOAuthState(
    state: string,
    data: { codeVerifier: string; businessName?: string },
  ): Promise<void> {
    await this.redisService
      .getClient()
      .set(this.googleStateKey(state), JSON.stringify(data), 'EX', 300);
  }

  async consumeGoogleOAuthState(
    state: string,
  ): Promise<{ codeVerifier: string; businessName?: string } | null> {
    const key = this.googleStateKey(state);
    const results = await this.redisService
      .getClient()
      .multi()
      .get(key)
      .del(key)
      .exec();
    const raw = results?.[0]?.[1];
    if (typeof raw !== 'string') return null;
    return JSON.parse(raw) as { codeVerifier: string; businessName?: string };
  }

  async storeGoogleExchangePayload(
    code: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.redisService
      .getClient()
      .set(this.googleExchangeKey(code), JSON.stringify(payload), 'EX', 120);
  }

  async consumeGoogleExchangePayload<T>(code: string): Promise<T | null> {
    const key = this.googleExchangeKey(code.trim());
    const results = await this.redisService
      .getClient()
      .multi()
      .get(key)
      .del(key)
      .exec();
    const raw = results?.[0]?.[1];
    if (typeof raw !== 'string') return null;
    return JSON.parse(raw) as T;
  }

  async assertAccountNotLocked(realm: JwtRealm, normalizedEmail: string): Promise<void> {
    const client = this.redisService.getClient();
    if (client.status !== 'ready') return;
    const lockTtl = await client.ttl(this.accountLockKey(realm, normalizedEmail));
    if (lockTtl > 0) {
      throw new HttpException(
        {
          code: 'ACCOUNT_TEMPORARILY_LOCKED',
          message: 'Too many failed login attempts. Try again later.',
          retryAfterSeconds: lockTtl,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async recordFailedLoginAttempt(
    realm: JwtRealm,
    normalizedEmail: string,
    maxAttempts = 5,
    lockSeconds = 900,
  ): Promise<{ locked: boolean; attempts: number }> {
    const client = this.redisService.getClient();
    if (client.status !== 'ready') {
      return { locked: false, attempts: 1 };
    }
    const failKey = this.accountFailKey(realm, normalizedEmail);
    const attempts = await client.incr(failKey);
    if (attempts === 1) {
      await client.expire(failKey, lockSeconds);
    }
    if (attempts >= maxAttempts) {
      await client.set(this.accountLockKey(realm, normalizedEmail), '1', 'EX', lockSeconds);
      return { locked: true, attempts };
    }
    return { locked: false, attempts };
  }

  async clearFailedLoginAttempts(realm: JwtRealm, normalizedEmail: string): Promise<void> {
    const client = this.redisService.getClient();
    if (client.status !== 'ready') return;
    await client.del(
      this.accountFailKey(realm, normalizedEmail),
      this.accountLockKey(realm, normalizedEmail),
    );
  }

  private sessionKey(realm: JwtRealm, sessionId: string): string {
    return `sp:sess:${realm}:${sessionId}`;
  }

  private subjectSessionsKey(realm: JwtRealm, subjectId: string): string {
    return `sp:sess_idx:${realm}:${subjectId}`;
  }

  private revokedJtiKey(jti: string): string {
    return `sp:revoked_jti:${jti}`;
  }

  private passwordResetKey(tokenHash: string): string {
    return `sp:pwd_reset:${tokenHash}`;
  }

  private googleStateKey(state: string): string {
    return `sp:oauth:google:state:${state}`;
  }

  private googleExchangeKey(code: string): string {
    return `sp:oauth:google:exchange:${code}`;
  }

  private accountFailKey(realm: JwtRealm, email: string): string {
    return `sp:auth_fail:${realm}:${sha256Hex(email)}`;
  }

  private accountLockKey(realm: JwtRealm, email: string): string {
    return `sp:auth_lock:${realm}:${sha256Hex(email)}`;
  }
}
