import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';
import type { AppEnv } from '../../config/env.schema';

export const REDACTED_LOG_PATHS: string[] = [
  'req.headers.authorization',
  'req.headers["x-api-key"]',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.*.password',
  '*.newPassword',
  '*.*.newPassword',
  '*.passwordHash',
  '*.password_hash',
  '*.*.passwordHash',
  '*.apiKey',
  '*.*.apiKey',
  '*.plainTextKey',
  '*.*.plainTextKey',
  '*.paywayApiKey',
  '*.api_key',
  '*.keyHash',
  '*.key_hash',
  '*.secret',
  '*.*.secret',
  '*.signingSecret',
  '*.*.signingSecret',
  '*.encryptedConfig',
  '*.encrypted_config',
  '*.encryptedSecret',
  '*.encrypted_secret',
  '*.totpEncryptedSecret',
  '*.totpCode',
  '*.*.totpCode',
  '*.otpauthUri',
  '*.accessToken',
  '*.*.accessToken',
  '*.refreshToken',
  '*.*.refreshToken',
  '*.csrfToken',
  '*.*.csrfToken',
  '*.codeVerifier',
  '*.*.codeVerifier',
  '*.rawBody',
  '*.hash',
  'err.config.headers.authorization',
  'err.config.headers["x-api-key"]',
  'err.response.headers.authorization',
];

export function redactCallbackPath(path: string): string {
  return path
    .replace(/(\/callbacks\/[^/?]+\/)[^/?]+/i, '$1[REDACTED]')
    .replace(/([?&](?:code|state|token|apiKey|secret)=)[^&#]*/gi, '$1[REDACTED]');
}

export function buildPinoLoggerParams(
  env: Pick<AppEnv, 'NODE_ENV' | 'LOG_LEVEL'>,
): Params {
  const isPretty = env.NODE_ENV === 'development';

  return {
    pinoHttp: {
      level: env.LOG_LEVEL,
      serializers: {
        req: (request: { url?: string }) => ({
          ...request,
          ...(request.url ? { url: redactCallbackPath(request.url) } : {}),
        }),
      },
      redact: {
        paths: REDACTED_LOG_PATHS,
        censor: '[REDACTED]',
      },
      genReqId: (req: IncomingMessage, res: ServerResponse) => {
        const incomingHeader = req.headers['x-request-id'];
        const existingId = Array.isArray(incomingHeader)
          ? incomingHeader[0]
          : incomingHeader;
        const safeId =
          existingId && /^[a-zA-Z0-9_-]{8,128}$/.test(existingId)
            ? existingId
            : randomUUID();
        res.setHeader('X-Request-Id', safeId);
        return safeId;
      },
      customProps: () => ({
        service: 'sakurapay-api',
        environment: env.NODE_ENV,
      }),
      transport: isPretty
        ? {
            target: 'pino-pretty',
            options: {
              singleLine: true,
              colorize: true,
              translateTime: 'SYS:standard',
            },
          }
        : undefined,
    },
  };
}
