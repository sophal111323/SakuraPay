import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureNestApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.module';

describe('Phase 5 Payment Engine, Idempotency & Multi-Tenant Isolation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const runId = randomUUID().slice(0, 8);
  const merchantAEmail = `pay-a-${runId}@mekong.kh`;
  const merchantBEmail = `pay-b-${runId}@angkor.kh`;
  const password = 'Sakura#Merchant2026!';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication({
      bufferLogs: true,
      bodyParser: false,
    });
    configureNestApp(app);
    await app.init();

    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('creates USD & KHR payments, enforces idempotency & reference uniqueness, handles provider errors, expires overdue sessions, and isolates tenants', async () => {
    // 1. Register Merchant A & Merchant B
    const regA = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Sokha Chan',
        businessName: 'Mekong Game TopUp',
        email: merchantAEmail,
        password,
      })
      .expect(201);
    const jwtA = regA.body.data.tokens.accessToken as string;

    const regB = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Bora Vann',
        businessName: 'Angkor Mart',
        email: merchantBEmail,
        password,
      })
      .expect(201);
    const jwtB = regB.body.data.tokens.accessToken as string;

    // 2. Configure MockProvider & ABA Static Link on Merchant A (TEST), plus API keys
    await request(app.getHttpServer())
      .put('/api/v1/merchant/mock-provider')
      .set('Authorization', `Bearer ${jwtA}`)
      .send({
        signingSecret: 'mock_whsec_test_engine_2026',
        isEnabled: true,
      })
      .expect(200);

    await request(app.getHttpServer())
      .put('/api/v1/merchant/aba-settings')
      .set('Authorization', `Bearer ${jwtA}`)
      .send({
        environment: 'TEST',
        merchantLinkUrl: 'https://link.payway.com.kh/ABAPAYid418966O',
        isEnabled: true,
      })
      .expect(200);

    const keyARes = await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${jwtA}`)
      .send({ name: 'Merchant A Test Key', environment: 'TEST' })
      .expect(201);
    const apiKeyA = keyARes.body.data.plainTextKey as string;

    const keyBRes = await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${jwtB}`)
      .send({ name: 'Merchant B Test Key', environment: 'TEST' })
      .expect(201);
    const apiKeyB = keyBRes.body.data.plainTextKey as string;

    // 3. Reject fractional KHR server-side
    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyA}`)
      .send({
        amount: 2500.5,
        currency: 'KHR',
        reference_id: `BAD-KHR-${runId}`,
      })
      .expect(400);

    // 4. Create USD payment with MockProvider + Idempotency-Key
    const idemKey1 = `idem-${runId}-001`;
    const createMockRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyA}`)
      .set('Idempotency-Key', idemKey1)
      .send({
        amount: 5.0,
        currency: 'USD',
        reference_id: `ORDER-1001-${runId}`,
        description: 'Game Top Up',
        return_url: 'https://merchant.example/payment/result',
        provider: 'MOCK',
      })
      .expect(201);

    const paymentId1 = createMockRes.body.data.payment_id as string;
    expect(paymentId1).toMatch(/^PAY-/);
    expect(createMockRes.body.data.status).toBe('PENDING');
    expect(createMockRes.body.data.amount).toBe(5);
    expect(createMockRes.body.data.amount_decimal).toBe('5.00');
    expect(createMockRes.body.data.qr_string).toContain(paymentId1);
    expect(createMockRes.body.data.checkout_url).toContain(paymentId1);

    // 5. Exact Idempotency-Key replay returns identical payment without duplicating
    const replayRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyA}`)
      .set('Idempotency-Key', idemKey1)
      .send({
        amount: 5.0,
        currency: 'USD',
        reference_id: `ORDER-1001-${runId}`,
        description: 'Game Top Up',
        return_url: 'https://merchant.example/payment/result',
        provider: 'MOCK',
      })
      .expect(201);
    expect(replayRes.body.data.payment_id).toBe(paymentId1);

    // 6. Reusing same Idempotency-Key with modified amount returns 409 CONFLICT
    const mismatchRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyA}`)
      .set('Idempotency-Key', idemKey1)
      .send({
        amount: 10.0,
        currency: 'USD',
        reference_id: `ORDER-1001-${runId}`,
        description: 'Game Top Up',
        return_url: 'https://merchant.example/payment/result',
        provider: 'MOCK',
      })
      .expect(409);
    expect(mismatchRes.body.error.code).toBe('IDEMPOTENCY_KEY_PAYLOAD_MISMATCH');

    // 7. Reusing same reference_id with a different Idempotency-Key returns 409 DUPLICATE_REFERENCE_ID
    const dupRefRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyA}`)
      .set('Idempotency-Key', `idem-${runId}-002`)
      .send({
        amount: 5.0,
        currency: 'USD',
        reference_id: `ORDER-1001-${runId}`,
        provider: 'MOCK',
      })
      .expect(409);
    expect(dupRefRes.body.error.code).toBe('DUPLICATE_REFERENCE_ID');

    // 8. Explicit hosted redirect returns the ABA checkout session.
    const abaPayRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyA}`)
      .send({
        amount: 20000,
        currency: 'KHR',
        reference_id: `ORDER-ABA-${runId}`,
        description: 'Static Link Order',
        provider: 'ABA_STATIC_LINK',
        checkout_mode: 'HOSTED_REDIRECT',
      })
      .expect(201);

    const abaPublicId = abaPayRes.body.data.payment_id as string;
    expect(abaPayRes.body.data.status).toBe('PENDING');
    expect(abaPayRes.body.data.qr_string).toBeNull();
    expect(abaPayRes.body.data.checkout_url).toContain(abaPublicId);

    // Public checkout endpoint exposes safe projection
    const publicCheckout = await request(app.getHttpServer())
      .get(`/api/v1/public/checkout/${abaPublicId}`)
      .expect(200);
    expect(publicCheckout.body.data.merchant.business_name).toBe(
      'Mekong Game TopUp',
    );
    expect(publicCheckout.body.data.qr_string).toBeNull();

    // 9. Provider creation failure sets FAILED and nulls checkout_url, qr_string, expires_at
    await request(app.getHttpServer())
      .put('/api/v1/merchant/mock-provider')
      .set('Authorization', `Bearer ${jwtA}`)
      .send({
        signingSecret: 'mock_whsec_test_engine_2026',
        simulateCreateFailure: true,
        isEnabled: true,
      })
      .expect(200);

    const failedPayRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyA}`)
      .send({
        amount: 7.5,
        currency: 'USD',
        reference_id: `ORDER-FAIL-${runId}`,
        provider: 'MOCK',
      })
      .expect(201);

    expect(failedPayRes.body.data.status).toBe('FAILED');
    expect(failedPayRes.body.data.checkout_url).toBeNull();
    expect(failedPayRes.body.data.qr_string).toBeNull();
    expect(failedPayRes.body.data.expires_at).toBeNull();

    // 10. Query by ID, by reference_id, list, and inspect event/attempt history
    const byRefRes = await request(app.getHttpServer())
      .get(`/api/v1/payments/reference/ORDER-1001-${runId}`)
      .set('Authorization', `Bearer ${apiKeyA}`)
      .expect(200);
    expect(byRefRes.body.data.payment_id).toBe(paymentId1);

    const historyRes = await request(app.getHttpServer())
      .get(`/api/v1/payments/${paymentId1}/events`)
      .set('Authorization', `Bearer ${apiKeyA}`)
      .expect(200);
    expect(historyRes.body.data.attempts).toHaveLength(1);
    expect(historyRes.body.data.events.length).toBeGreaterThanOrEqual(2);

    // 11. Cross-Tenant Isolation: Merchant B cannot read or cancel Merchant A's payments
    await request(app.getHttpServer())
      .get(`/api/v1/payments/${paymentId1}`)
      .set('Authorization', `Bearer ${apiKeyB}`)
      .expect(404);

    await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId1}/cancel`)
      .set('Authorization', `Bearer ${apiKeyB}`)
      .expect(404);

    const listB = await request(app.getHttpServer())
      .get('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyB}`)
      .expect(200);
    expect(listB.body.data.items).toHaveLength(0);

    // 12. Cancel PENDING payment -> CANCELLED; second cancel -> 409 CONFLICT
    const cancelledRes = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId1}/cancel`)
      .set('Authorization', `Bearer ${apiKeyA}`)
      .expect(200);
    expect(cancelledRes.body.data.status).toBe('CANCELLED');

    await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId1}/cancel`)
      .set('Authorization', `Bearer ${apiKeyA}`)
      .expect(409);

    // 13. Overdue PENDING payment automatically transitions to EXPIRED
    await prisma.payment.update({
      where: { publicId: abaPublicId },
      data: { expiresAt: new Date(Date.now() - 5_000) },
    });

    const expiredReadRes = await request(app.getHttpServer())
      .get(`/api/v1/payments/${abaPublicId}`)
      .set('Authorization', `Bearer ${apiKeyA}`)
      .expect(200);
    expect(expiredReadRes.body.data.status).toBe('EXPIRED');

    // 14. Merchant analytics endpoint returns tenant-scoped KPIs & chart series
    const analyticsARes = await request(app.getHttpServer())
      .get('/api/v1/merchant/analytics?environment=TEST')
      .set('Authorization', `Bearer ${jwtA}`)
      .expect(200);
    expect(analyticsARes.body.data.kpis.totalPayments).toBe(3);
    expect(analyticsARes.body.data.kpis.failedPayments).toBe(1);
    expect(analyticsARes.body.data.volumeSeries).toHaveLength(7);

    const analyticsBRes = await request(app.getHttpServer())
      .get('/api/v1/merchant/analytics?environment=TEST')
      .set('Authorization', `Bearer ${jwtB}`)
      .expect(200);
    expect(analyticsBRes.body.data.kpis.totalPayments).toBe(0);
  });
});
