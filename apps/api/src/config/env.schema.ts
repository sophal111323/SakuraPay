import { z } from 'zod';

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    API_PREFIX: z.string().min(1).default('api/v1'),
    ENABLE_SWAGGER: z
      .enum(['true', 'false'])
      .default('true')
      .transform((val) => val === 'true'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    MERCHANT_WEB_ORIGIN: z.string().url().default('http://localhost:3000'),
    ADMIN_WEB_ORIGIN: z.string().url().default('http://localhost:3002'),
    DATABASE_URL: z
      .string()
      .min(1, 'DATABASE_URL is required')
      .refine(
        (url) =>
          url.startsWith('postgresql://') || url.startsWith('postgres://'),
        'DATABASE_URL must use postgresql:// or postgres:// protocol',
      ),
    REDIS_URL: z
      .string()
      .min(1, 'REDIS_URL is required')
      .refine(
        (url) => url.startsWith('redis://') || url.startsWith('rediss://'),
        'REDIS_URL must use redis:// or rediss:// protocol',
      ),
    JWT_MERCHANT_SECRET: z
      .string()
      .min(32, 'JWT_MERCHANT_SECRET must be at least 32 characters'),
    JWT_ADMIN_SECRET: z
      .string()
      .min(32, 'JWT_ADMIN_SECRET must be at least 32 characters'),
    ENCRYPTION_MASTER_KEY: z
      .string()
      .regex(
        /^[0-9a-fA-F]{64}$/,
        'ENCRYPTION_MASTER_KEY must be a 64-character hex string (32 bytes)',
      ),
    ENCRYPTION_KEY_VERSION: z.coerce.number().int().positive().default(1),
    ENCRYPTION_PREVIOUS_KEYS: z
      .string()
      .optional()
      .refine(
        (raw) =>
          !raw ||
          raw
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean)
            .every((entry) => /^[1-9]\d*:[0-9a-fA-F]{64}$/.test(entry)),
        'ENCRYPTION_PREVIOUS_KEYS must be comma-separated <version>:<64-hex-key> entries',
      ),
    API_KEY_HMAC_PEPPER: z
      .string()
      .min(32, 'API_KEY_HMAC_PEPPER must be at least 32 characters'),
    BROWSER_MONITOR_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(6),
    BROWSER_MONITOR_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(5000)
      .max(900000)
      .default(900000),
    ABA_ALLOWED_RESPONSE_HOSTS: z
      .string()
      .default('link.payway.com.kh,pay.ababank.com'),
    ABA_STATUS_ENDPOINT_PATTERNS: z
      .string()
      .default('/api/,/check,/status,/qr,/transaction,/checkout'),
    ABA_REQUIRE_AUTHORIZED_TRAN_ID: z
      .enum(['true', 'false'])
      .default('true')
      .transform((val) => val === 'true'),
    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
    GOOGLE_REDIRECT_URI: z.string().url().optional(),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
    ADMIN_REQUIRE_MFA: z
      .enum(['true', 'false'])
      .default('false')
      .transform((val) => val === 'true'),
  })
  .refine((env) => env.JWT_MERCHANT_SECRET !== env.JWT_ADMIN_SECRET, {
    message:
      'JWT_MERCHANT_SECRET and JWT_ADMIN_SECRET must be cryptographically distinct',
    path: ['JWT_ADMIN_SECRET'],
  })
  .refine(
    (env) =>
      env.NODE_ENV !== 'production' ||
      env.ENCRYPTION_MASTER_KEY !== '0'.repeat(64),
    {
      message:
        'All-zero placeholder ENCRYPTION_MASTER_KEY is forbidden in production',
      path: ['ENCRYPTION_MASTER_KEY'],
    },
  );

export type AppEnv = z.infer<typeof envSchema>;

export function validateEnv(rawEnv: Record<string, unknown>): AppEnv {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(
      `SakuraPay environment validation failed:\n${formatted}`,
    );
  }
  return parsed.data;
}
