import pino from 'pino';
import { Writable } from 'node:stream';
import { REDACTED_LOG_PATHS, redactCallbackPath } from './logger.config';

describe('Structured Logger Redaction', () => {
  it('redacts callback ingress tokens while keeping the route identifiable', () => {
    expect(redactCallbackPath('/api/v1/callbacks/mock/secret')).toBe('/api/v1/callbacks/mock/[REDACTED]');
    expect(redactCallbackPath('/api/v1/payments/PAY-123')).toBe('/api/v1/payments/PAY-123');
  });

  it('redacts authorization headers, API keys, passwords, and encrypted configs', () => {
    const chunks: string[] = [];
    const sink = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk.toString());
        callback();
      },
    });

    const logger = pino(
      {
        redact: {
          paths: REDACTED_LOG_PATHS,
          censor: '[REDACTED]',
        },
      },
      sink,
    );

    logger.info(
      {
        req: {
          headers: {
            authorization: 'Bearer sk_live_super_secret_token',
            'x-api-key': 'sk_test_raw_api_key_value',
            cookie: 'session=secret_cookie',
          },
        },
        payload: {
          password: 'PlainTextPassword!123',
          encryptedConfig: 'ciphertext_blob_xyz',
          signingSecret: 'whsec_secret_12345',
          safeField: 'ORD-1001',
        },
      },
      'Test log line',
    );

    const output = chunks.join('');
    expect(output).not.toContain('sk_live_super_secret_token');
    expect(output).not.toContain('sk_test_raw_api_key_value');
    expect(output).not.toContain('secret_cookie');
    expect(output).not.toContain('PlainTextPassword!123');
    expect(output).not.toContain('ciphertext_blob_xyz');
    expect(output).not.toContain('whsec_secret_12345');
    expect(output).toContain('[REDACTED]');
    expect(output).toContain('ORD-1001');
  });
});
