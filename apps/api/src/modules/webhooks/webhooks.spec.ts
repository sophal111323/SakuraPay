import {
  assertSafeWebhookUrl,
  isPrivateOrReservedIp,
} from '../../common/security/ssrf-guard';
import {
  buildWebhookSignatureHeader,
  generateWebhookSigningSecret,
  verifySakuraPayWebhookSignature,
} from './webhook-signer.util';

describe('Phase 7 Webhook Security & Signing Primitives', () => {
  describe('SSRF Guard', () => {
    it('blocks loopback, RFC1918 private, cloud metadata, CGNAT, and IPv6 local addresses', () => {
      const blockedIps = [
        '127.0.0.1',
        '::1',
        '::ffff:127.0.0.1',
        '0.0.0.0',
        '10.0.0.1',
        '172.16.0.1',
        '172.31.255.254',
        '192.168.1.50',
        '169.254.169.254',
        '100.64.0.1',
        'fc00::1',
        'fe80::1',
        '2001::1',
        '2001:db8::1',
        '192.0.2.1',
        '198.51.100.1',
        '203.0.113.1',
      ];
      for (const ip of blockedIps) {
        expect(isPrivateOrReservedIp(ip)).toBe(true);
      }

      expect(isPrivateOrReservedIp('1.1.1.1')).toBe(false);
      expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
    });

    it('rejects HTTP in production, non-HTTP schemes, localhost, and blocked infra ports', async () => {
      await expect(
        assertSafeWebhookUrl('http://8.8.8.8/hook', { requireHttps: true }),
      ).rejects.toThrow();

      await expect(
        assertSafeWebhookUrl('ftp://8.8.8.8/hook', { requireHttps: false }),
      ).rejects.toThrow();

      await expect(
        assertSafeWebhookUrl('https://localhost/hook', { requireHttps: false }),
      ).rejects.toThrow();

      await expect(
        assertSafeWebhookUrl('https://169.254.169.254/latest/meta-data/', {
          requireHttps: false,
        }),
      ).rejects.toThrow();

      await expect(
        assertSafeWebhookUrl('http://127.0.0.1:5433/hook', {
          requireHttps: false,
          allowEphemeralLoopbackForTest: true,
        }),
      ).rejects.toThrow();

      const validPublic = await assertSafeWebhookUrl('https://1.1.1.1/hook', {
        requireHttps: true,
      });
      expect(validPublic.hostname).toBe('1.1.1.1');
    });
  });

  describe('HMAC-SHA256 Webhook Signer', () => {
    it('signs and verifies payloads and rejects tampered bodies or stale timestamps', () => {
      const secret = generateWebhookSigningSecret();
      expect(secret.startsWith('whsec_')).toBe(true);

      const now = 1795860000;
      const body = JSON.stringify({
        id: 'evt_123',
        type: 'payment.completed',
        data: { amount: '5.00' },
      });
      const header = buildWebhookSignatureHeader(secret, now, body);

      expect(
        verifySakuraPayWebhookSignature({
          rawBody: body,
          signatureHeader: header,
          signingSecret: secret,
          nowUnixSeconds: now + 30,
        }),
      ).toBe(true);

      // Tampered amount rejected
      expect(
        verifySakuraPayWebhookSignature({
          rawBody: body.replace('5.00', '500.00'),
          signatureHeader: header,
          signingSecret: secret,
          nowUnixSeconds: now + 30,
        }),
      ).toBe(false);

      // Stale replay (> 5 min) rejected
      expect(
        verifySakuraPayWebhookSignature({
          rawBody: body,
          signatureHeader: header,
          signingSecret: secret,
          nowUnixSeconds: now + 600,
        }),
      ).toBe(false);

      // Dual-secret grace rotation verifies against both new and previous secret
      const prevSecret = generateWebhookSigningSecret();
      const dualHeader = buildWebhookSignatureHeader(secret, now, body, prevSecret);
      expect(
        verifySakuraPayWebhookSignature({
          rawBody: body,
          signatureHeader: dualHeader,
          signingSecret: secret,
          nowUnixSeconds: now + 10,
        }),
      ).toBe(true);
      expect(
        verifySakuraPayWebhookSignature({
          rawBody: body,
          signatureHeader: dualHeader,
          signingSecret: prevSecret,
          nowUnixSeconds: now + 10,
        }),
      ).toBe(true);
    });
  });
});
