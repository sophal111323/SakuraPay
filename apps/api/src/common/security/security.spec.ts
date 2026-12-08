import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '../../config/env.schema';
import { ApiKeyCryptoService } from './api-key-crypto.service';
import { EncryptionService } from './encryption.service';
import { JwtTokenService } from './jwt-token.service';
import { PasswordService } from './password.service';
import {
  buildOtpAuthUri,
  computeHotp,
  generateTotpSecret,
  verifyTotpCode,
} from '../../modules/auth/totp.util';

const MOCK_CONFIG = {
  get: (key: keyof AppEnv) => {
    const map: Partial<Record<keyof AppEnv, unknown>> = {
      JWT_MERCHANT_SECRET:
        'unit_test_merchant_jwt_secret_at_least_32_chars_long_111',
      JWT_ADMIN_SECRET:
        'unit_test_admin_jwt_secret_distinct_at_least_32_chars_222',
      ENCRYPTION_MASTER_KEY:
        '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      ENCRYPTION_KEY_VERSION: 1,
      API_KEY_HMAC_PEPPER:
        'unit_test_api_key_pepper_at_least_32_characters_long_333',
    };
    return map[key];
  },
} as unknown as ConfigService<AppEnv, true>;

describe('Phase 3 Cryptographic & Token Primitives', () => {
  it('hashes and verifies passwords with Argon2id and rejects wrong/null inputs', async () => {
    const passwordService = new PasswordService();
    await passwordService.onModuleInit();

    const hash = await passwordService.hashPassword('Sakura#StrongPass2026!');
    expect(hash).toContain('$argon2id$');
    expect(
      await passwordService.verifyPassword('Sakura#StrongPass2026!', hash),
    ).toBe(true);
    expect(await passwordService.verifyPassword('WrongPassword!1', hash)).toBe(
      false,
    );
    expect(
      await passwordService.verifyPassword('Sakura#StrongPass2026!', null),
    ).toBe(false);
  });

  it('signs and enforces strict Merchant vs Admin JWT secret & audience isolation', () => {
    const jwt = new JwtTokenService(MOCK_CONFIG);

    const merchantToken = jwt.signMerchantAccessToken({
      userId: 'usr-1',
      merchantId: 'mrc-1',
      role: 'OWNER',
      sessionId: 'sess-1',
    });

    const verifiedMerchant = jwt.verifyMerchantAccessToken(merchantToken.token);
    expect(verifiedMerchant.sub).toBe('usr-1');
    expect(verifiedMerchant.merchantId).toBe('mrc-1');

    // Merchant token MUST fail Admin verification
    expect(() => jwt.verifyAdminAccessToken(merchantToken.token)).toThrow();

    // Admin token MUST fail Merchant verification
    const adminToken = jwt.signAdminAccessToken({
      adminUserId: 'adm-1',
      role: 'SUPER_ADMIN',
      sessionId: 'sess-adm-1',
    });
    expect(() => jwt.verifyMerchantAccessToken(adminToken.token)).toThrow();

    // Expired token MUST fail
    const expired = jwt.signMerchantAccessToken({
      userId: 'usr-1',
      merchantId: 'mrc-1',
      role: 'OWNER',
      sessionId: 'sess-1',
      ttlSeconds: -5,
    });
    expect(() => jwt.verifyMerchantAccessToken(expired.token)).toThrow(
      /expired/,
    );
  });

  it('generates, parses, hashes, constant-time verifies, and masks LIVE & TEST API keys', () => {
    const apiKeyCrypto = new ApiKeyCryptoService(MOCK_CONFIG);

    const liveKey = apiKeyCrypto.generateKeyMaterial('LIVE');
    expect(liveKey.plainTextKey.startsWith('sk_live_')).toBe(true);
    expect(liveKey.keyHash).not.toContain(liveKey.plainTextKey);

    const parsed = apiKeyCrypto.parseRawApiKey(liveKey.plainTextKey);
    expect(parsed).toEqual({
      keyPrefix: liveKey.keyPrefix,
      environment: 'LIVE',
    });

    expect(
      apiKeyCrypto.verifyRawKey(liveKey.plainTextKey, liveKey.keyHash),
    ).toBe(true);
    expect(
      apiKeyCrypto.verifyRawKey(`${liveKey.plainTextKey}x`, liveKey.keyHash),
    ).toBe(false);
    expect(apiKeyCrypto.formatMaskedKey(liveKey.keyPrefix)).toContain('••••');
  });

  it('encrypts and decrypts sensitive configurations with AES-256-GCM and rejects tampering', () => {
    const enc = new EncryptionService(MOCK_CONFIG);
    const plain = JSON.stringify({
      abaUrl: 'https://link.payway.com.kh/ABAPAYid123456',
    });

    const cipherA = enc.encryptText(plain);
    const cipherB = enc.encryptText(plain);
    // Random 96-bit nonce ensures distinct ciphertexts for identical plaintexts
    expect(cipherA).not.toBe(cipherB);
    expect(enc.decryptText(cipherA)).toBe(plain);

    // Flipping last hex nibble of ciphertext must fail GCM authentication tag check
    const tampered =
      cipherA.slice(0, -1) + (cipherA.endsWith('0') ? '1' : '0');
    expect(() => enc.decryptText(tampered)).toThrow();

    // Tampering envelope key version header must fail GCM AAD authentication
    expect(() => enc.decryptText(cipherA.replace(/^v1:/, 'v2:'))).toThrow();

    // Key rotation: v2 service with ENCRYPTION_PREVIOUS_KEYS can decrypt v1 ciphertexts
    const rotatedConfig = {
      get: (key: keyof AppEnv) => {
        if (key === 'ENCRYPTION_MASTER_KEY') {
          return 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
        }
        if (key === 'ENCRYPTION_KEY_VERSION') return 2;
        if (key === 'ENCRYPTION_PREVIOUS_KEYS') {
          return '1:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
        }
        return MOCK_CONFIG.get(key);
      },
    } as unknown as ConfigService<AppEnv, true>;
    const rotatedEnc = new EncryptionService(rotatedConfig);
    expect(rotatedEnc.decryptText(cipherA)).toBe(plain);
    const cipherV2 = rotatedEnc.encryptText(plain);
    expect(cipherV2.startsWith('v2:')).toBe(true);
    expect(rotatedEnc.decryptText(cipherV2)).toBe(plain);
  });

  it('generates and verifies RFC 6238 6-digit TOTP codes for admin MFA', () => {
    const secret = generateTotpSecret();
    const uri = buildOtpAuthUri({
      issuer: 'SakuraPay Admin',
      accountEmail: 'admin@sakurapay.kh',
      secretBase32: secret,
    });
    expect(uri).toContain(`secret=${secret}`);

    const nowMs = 1796630000_000;
    const code = computeHotp(secret, Math.floor(nowMs / 30_000));
    expect(verifyTotpCode(secret, code, nowMs)).toBe(true);
    expect(verifyTotpCode(secret, '000000', nowMs)).toBe(false);
    expect(verifyTotpCode(secret, code, nowMs + 120_000)).toBe(false);
  });
});
