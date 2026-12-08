import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AppEnv } from '../../config/env.schema';

export interface GeneratedApiKeyMaterial {
  readonly plainTextKey: string;
  readonly keyPrefix: string;
  readonly keyHash: string;
  readonly environment: 'LIVE' | 'TEST';
}

const KEY_REGEX = /^sk_(live|test)_([a-f0-9]{12})_([a-zA-Z0-9_-]{32,64})$/;

@Injectable()
export class ApiKeyCryptoService {
  private readonly pepper: string;

  constructor(private readonly config: ConfigService<AppEnv, true>) {
    this.pepper = this.config.get('API_KEY_HMAC_PEPPER', { infer: true });
  }

  generateKeyMaterial(environment: 'LIVE' | 'TEST'): GeneratedApiKeyMaterial {
    const envTag = environment === 'LIVE' ? 'live' : 'test';
    const prefixToken = randomBytes(6).toString('hex'); // 12 hex chars
    const secretToken = randomBytes(32).toString('base64url'); // 43 chars, 256-bit entropy
    const keyPrefix = `sk_${envTag}_${prefixToken}`;
    const plainTextKey = `${keyPrefix}_${secretToken}`;
    const keyHash = this.hashRawKey(plainTextKey);

    return {
      plainTextKey,
      keyPrefix,
      keyHash,
      environment,
    };
  }

  parseRawApiKey(rawKey: string): {
    keyPrefix: string;
    environment: 'LIVE' | 'TEST';
  } | null {
    const match = KEY_REGEX.exec(rawKey.trim());
    if (!match) return null;
    const envPart = match[1]!;
    const prefixToken = match[2]!;
    return {
      keyPrefix: `sk_${envPart}_${prefixToken}`,
      environment: envPart === 'live' ? 'LIVE' : 'TEST',
    };
  }

  hashRawKey(rawKey: string): string {
    return createHmac('sha256', this.pepper)
      .update(rawKey.trim(), 'utf8')
      .digest('hex');
  }

  verifyRawKey(rawKey: string, storedHexHash: string): boolean {
    const computedHex = this.hashRawKey(rawKey);
    const computedBuf = Buffer.from(computedHex, 'hex');
    const storedBuf = Buffer.from(storedHexHash, 'hex');
    if (computedBuf.length !== storedBuf.length || storedBuf.length === 0) {
      return false;
    }
    return timingSafeEqual(computedBuf, storedBuf);
  }

  formatMaskedKey(keyPrefix: string): string {
    return `${keyPrefix}_${'•'.repeat(16)}`;
  }
}
