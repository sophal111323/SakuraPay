import { validateEnv } from './env.schema';

const VALID_BASE_ENV = {
  NODE_ENV: 'test',
  PORT: '4000',
  API_PREFIX: 'api/v1',
  ENABLE_SWAGGER: 'false',
  LOG_LEVEL: 'silent',
  MERCHANT_WEB_ORIGIN: 'http://localhost:3000',
  ADMIN_WEB_ORIGIN: 'http://localhost:3002',
  DATABASE_URL: 'postgresql://sakurapay:secret@127.0.0.1:5433/sakurapay_test',
  REDIS_URL: 'redis://127.0.0.1:6379/1',
  JWT_MERCHANT_SECRET: 'merchant_secret_at_least_32_characters_long_123',
  JWT_ADMIN_SECRET: 'admin_secret_distinct_at_least_32_characters_456',
  ENCRYPTION_MASTER_KEY:
    'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
  ENCRYPTION_KEY_VERSION: '1',
  API_KEY_HMAC_PEPPER: 'api_key_pepper_at_least_32_characters_long_789',
};

describe('validateEnv', () => {
  it('accepts a valid cryptographic and infrastructure configuration', () => {
    const parsed = validateEnv(VALID_BASE_ENV);
    expect(parsed.PORT).toBe(4000);
    expect(parsed.ENABLE_SWAGGER).toBe(false);
    expect(parsed.NODE_ENV).toBe('test');
  });

  it('rejects identical merchant and admin JWT secrets', () => {
    expect(() =>
      validateEnv({
        ...VALID_BASE_ENV,
        JWT_ADMIN_SECRET: VALID_BASE_ENV.JWT_MERCHANT_SECRET,
      }),
    ).toThrow(/cryptographically distinct/);
  });

  it('rejects non-64-hex ENCRYPTION_MASTER_KEY', () => {
    expect(() =>
      validateEnv({
        ...VALID_BASE_ENV,
        ENCRYPTION_MASTER_KEY: 'too-short',
      }),
    ).toThrow(/64-character hex/);
  });

  it('forbids all-zero placeholder ENCRYPTION_MASTER_KEY in production', () => {
    expect(() =>
      validateEnv({
        ...VALID_BASE_ENV,
        NODE_ENV: 'production',
        ENCRYPTION_MASTER_KEY: '0'.repeat(64),
      }),
    ).toThrow(/All-zero placeholder/);
  });

  it('rejects invalid DATABASE_URL or REDIS_URL protocols', () => {
    expect(() =>
      validateEnv({
        ...VALID_BASE_ENV,
        DATABASE_URL: 'mysql://localhost:3306/db',
      }),
    ).toThrow(/postgresql:\/\//);

    expect(() =>
      validateEnv({
        ...VALID_BASE_ENV,
        REDIS_URL: 'http://localhost:6379',
      }),
    ).toThrow(/redis:\/\//);
  });
});
