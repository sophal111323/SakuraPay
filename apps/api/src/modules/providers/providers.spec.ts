import { ConfigService } from '@nestjs/config';
import {
  Currency,
  GatewayEnvironment,
  LinkFormatType,
  PaymentStatus,
  ProviderConnectionStatus,
  VerificationCapability,
} from '@prisma/client';
import type { AppEnv } from '../../config/env.schema';
import { AbaOfficialApiProvider } from './aba-official-api.provider';
import { AbaStaticLinkProvider } from './aba-static-link.provider';
import { AbaStaticCheckoutService } from './aba-static-checkout.service';
import { MockPaymentProvider } from './mock-payment.provider';

const MOCK_ENV = {
  get: (key: keyof AppEnv) => (key === 'NODE_ENV' ? 'test' : undefined),
} as unknown as ConfigService<AppEnv, true>;

describe('Phase 4 Payment Providers & ABA Static Link PoC', () => {
  const abaProvider = new AbaStaticLinkProvider({} as AbaStaticCheckoutService);
  const mockProvider = new MockPaymentProvider(MOCK_ENV);
  const officialProvider = new AbaOfficialApiProvider();

  it('validates authorized link.payway.com.kh and pay.ababank.com formats and masks sensitive tokens', () => {
    const paywayRes = abaProvider.validateConfiguration(
      { merchantLinkUrl: 'https://link.payway.com.kh/ABAPAYid418966O' },
      GatewayEnvironment.LIVE,
    );

    expect(paywayRes.valid).toBe(true);
    expect(paywayRes.linkFormat).toBe(LinkFormatType.PAYWAY_STATIC_LINK);
    expect(paywayRes.maskedDisplayUrl).toBe(
      'https://link.payway.com.kh/ABAPAYid••••66O',
    );
    expect(paywayRes.connectionStatus).toBe(
      ProviderConnectionStatus.VALID_UNVERIFIABLE,
    );
    expect(paywayRes.capabilities.supportsDynamicAmount).toBe(false);
    expect(paywayRes.capabilities.supportsAutomatedStatusQuery).toBe(false);
    expect(paywayRes.capabilities.verificationCapability).toBe(
      VerificationCapability.NONE_STATIC,
    );

    const dynamicDomainRes = abaProvider.validateConfiguration(
      { merchantLinkUrl: 'https://pay.ababank.com/oRF8/hb0jpppa' },
      GatewayEnvironment.TEST,
    );
    expect(dynamicDomainRes.valid).toBe(true);
    expect(dynamicDomainRes.linkFormat).toBe(LinkFormatType.ABA_DYNAMIC_LINK);
    expect(dynamicDomainRes.maskedDisplayUrl).toBe(
      'https://pay.ababank.com/oRF8/hb••••pa',
    );
  });

  it('rejects insecure HTTP, unofficial domains, ports, credentials, and query-param amount injection', () => {
    const invalidUrls = [
      'http://link.payway.com.kh/ABAPAYid418966O',
      'https://link.payway.com.kh/ABAPAYid418966O?amount=5.00',
      'https://link.payway.com.kh:8443/ABAPAYid418966O',
      'https://user:pass@link.payway.com.kh/ABAPAYid418966O',
      'https://t.me/abapayment',
      'https://ababank.com/en/business',
      'https://link.payway.com.kh/SHORT',
    ];

    for (const url of invalidUrls) {
      const res = abaProvider.validateConfiguration(
        { merchantLinkUrl: url },
        GatewayEnvironment.TEST,
      );
      expect(res.valid).toBe(false);
      expect(res.connectionStatus).toBe(ProviderConnectionStatus.INVALID);
      expect(res.errors.length).toBeGreaterThan(0);
    }
  });

  it('never fabricates QR strings, undocumented status polls, or PAID transitions in AbaStaticLinkProvider', async () => {
    const created = await abaProvider.createPayment(
      {
        paymentId: '00000000-0000-4000-8000-000000000001',
        publicPaymentId: 'PAY-10001',
        merchantId: '00000000-0000-4000-8000-000000000002',
        environment: GatewayEnvironment.LIVE,
        referenceId: 'ORDER-1001',
        amountDecimalString: '5.00',
        currency: Currency.USD,
        hostedCheckoutBaseUrl: 'http://localhost:3000',
        expiresAt: new Date(Date.now() + 900_000),
      },
      { merchantLinkUrl: 'https://link.payway.com.kh/ABAPAYid418966O' },
    );

    expect(created.accepted).toBe(true);
    expect(created.initialStatus).toBe(PaymentStatus.PENDING);
    expect(created.qrString).toBeNull();
    expect(created.checkoutUrl).toBe('http://localhost:3000/checkout/PAY-10001');
    // Exact static URL preserved without undocumented query-param tampering
    expect(created.targetRedirectUrl).toBe(
      'https://link.payway.com.kh/ABAPAYid418966O',
    );

    const status = await abaProvider.getPaymentStatus(
      { publicPaymentId: 'PAY-10001', environment: GatewayEnvironment.LIVE },
      { merchantLinkUrl: 'https://link.payway.com.kh/ABAPAYid418966O' },
    );
    expect(status.supported).toBe(false);
    expect(status.normalizedStatus).toBeNull();

    const verified = await abaProvider.verifyNotification(
      {
        rawBody: Buffer.from('{}'),
        headers: {},
        parsedBody: { status: 'PAID' },
        environment: GatewayEnvironment.LIVE,
      },
      { merchantLinkUrl: 'https://link.payway.com.kh/ABAPAYid418966O' },
    );
    expect(verified.supported).toBe(false);
    expect(verified.signatureValid).toBe(false);

    // Even if rawProviderStatus claims PAID, static adapter maps to REVIEW_REQUIRED
    expect(abaProvider.normalizeProviderStatus('PAID')).toBe(
      PaymentStatus.REVIEW_REQUIRED,
    );
  });

  it('forbids MockPaymentProvider in LIVE mode and verifies HMAC-SHA256 callbacks in TEST mode', async () => {
    const liveValidation = mockProvider.validateConfiguration(
      { signingSecret: 'mock_secret_at_least_16_chars' },
      GatewayEnvironment.LIVE,
    );
    expect(liveValidation.valid).toBe(false);

    const secret = 'mock_secret_at_least_16_chars';
    const created = await mockProvider.createPayment(
      {
        paymentId: '00000000-0000-4000-8000-000000000003',
        publicPaymentId: 'PAY-10002',
        merchantId: '00000000-0000-4000-8000-000000000002',
        environment: GatewayEnvironment.TEST,
        referenceId: 'ORDER-1002',
        amountDecimalString: '12.50',
        currency: Currency.USD,
        hostedCheckoutBaseUrl: 'http://localhost:3000',
        expiresAt: new Date(Date.now() + 900_000),
      },
      { signingSecret: secret },
    );

    expect(created.accepted).toBe(true);
    expect(created.qrString).toContain('PAY-10002');

    const payloadObj = {
      eventId: 'evt-mock-1',
      paymentId: 'PAY-10002',
      providerReference: created.providerReference,
      status: 'PAID',
      amount: '12.50',
      currency: 'USD',
    };
    const rawBody = Buffer.from(JSON.stringify(payloadObj), 'utf8');
    const ts = String(Date.now());
    const sig = MockPaymentProvider.computeSignature(secret, ts, rawBody);

    const verified = await mockProvider.verifyNotification(
      {
        rawBody,
        headers: { 'x-mock-signature': sig, 'x-mock-timestamp': ts },
        parsedBody: payloadObj,
        environment: GatewayEnvironment.TEST,
      },
      { signingSecret: secret },
    );
    expect(verified.signatureValid).toBe(true);
    expect(verified.normalizedStatus).toBe(PaymentStatus.PAID);

    // Tampered signature rejected
    const badVerified = await mockProvider.verifyNotification(
      {
        rawBody,
        headers: {
          'x-mock-signature': '0'.repeat(64),
          'x-mock-timestamp': ts,
        },
        parsedBody: payloadObj,
        environment: GatewayEnvironment.TEST,
      },
      { signingSecret: secret },
    );
    expect(badVerified.signatureValid).toBe(false);

    expect(officialProvider.validateConfiguration({
      paywayMerchantId: 'm1',
      paywayApiKey: '',
    }).valid).toBe(false);
  });
});
