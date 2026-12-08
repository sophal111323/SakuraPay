import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AdminRole, PaymentProviderType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureNestApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.module';
import { PasswordService } from '../src/common/security/password.service';
import { MockPaymentProvider } from '../src/modules/providers/mock-payment.provider';
import { VerificationWorkerService } from '../src/modules/verification/verification.worker';

describe('Phase 6 Payment Verification, Anti-Replay, Tamper & BullMQ DLQ (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let passwordService: PasswordService;
  let workerService: VerificationWorkerService;

  const runId = randomUUID().slice(0, 8);
  const merchantEmail = `ver-merch-${runId}@mekong.kh`;
  const adminEmail = `ver-admin-${runId}@sakurapay.kh`;
  const password = 'Sakura#Merchant2026!';
  const mockSigningSecret = `mock_whsec_ver_${runId}_secret_2026`;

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
    passwordService = app.get(PasswordService);
    workerService = app.get(VerificationWorkerService);

    await prisma.adminUser.create({
      data: {
        email: adminEmail,
        fullName: 'Queue Monitor Admin',
        passwordHash: await passwordService.hashPassword(password),
        role: AdminRole.SUPER_ADMIN,
      },
    });
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  function sendSignedMockCallback(
    ingressToken: string,
    payload: Record<string, unknown>,
    overrides?: { secret?: string; timestampMs?: string },
  ) {
    const rawStr = JSON.stringify(payload);
    const ts = overrides?.timestampMs ?? String(Date.now());
    const sig = MockPaymentProvider.computeSignature(
      overrides?.secret ?? mockSigningSecret,
      ts,
      rawStr,
    );

    return request(app.getHttpServer())
      .post(`/api/v1/callbacks/mock/${ingressToken}`)
      .set('Content-Type', 'application/json')
      .set('X-Mock-Timestamp', ts)
      .set('X-Mock-Signature', sig)
      .send(rawStr);
  }

  it('verifies authentic callbacks, blocks forged signatures & replays, routes wrong amount/currency/unknown/late payments to REVIEW_REQUIRED, rejects static callbacks, and routes exhausted BullMQ jobs to DLQ', async () => {
    // Setup Merchant + MockProvider + ABA Static Link + API key
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Sokha Chan',
        businessName: 'Mekong Verification Co',
        email: merchantEmail,
        password,
      })
      .expect(201);
    const merchantJwt = reg.body.data.tokens.accessToken as string;
    const merchantId = reg.body.data.merchant.id as string;

    await request(app.getHttpServer())
      .put('/api/v1/merchant/mock-provider')
      .set('Authorization', `Bearer ${merchantJwt}`)
      .send({ signingSecret: mockSigningSecret, isEnabled: true })
      .expect(200);

    await request(app.getHttpServer())
      .put('/api/v1/merchant/aba-settings')
      .set('Authorization', `Bearer ${merchantJwt}`)
      .send({
        environment: 'TEST',
        merchantLinkUrl: 'https://link.payway.com.kh/ABAPAYid418966O',
        isEnabled: true,
      })
      .expect(200);

    const keyRes = await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${merchantJwt}`)
      .send({ name: 'Verification Test Key', environment: 'TEST' })
      .expect(201);
    const apiKey = keyRes.body.data.plainTextKey as string;

    const mockSetting = await prisma.merchantPaymentSetting.findUniqueOrThrow({
      where: {
        merchantId_environment_provider: {
          merchantId,
          environment: 'TEST',
          provider: PaymentProviderType.MOCK,
        },
      },
    });
    const abaSetting = await prisma.merchantPaymentSetting.findUniqueOrThrow({
      where: {
        merchantId_environment_provider: {
          merchantId,
          environment: 'TEST',
          provider: PaymentProviderType.ABA_STATIC_LINK,
        },
      },
    });

    const createTestMockPayment = async (refSuffix: string, amount = 15.0) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${apiKey}`)
        .send({
          amount,
          currency: 'USD',
          reference_id: `VER-${runId}-${refSuffix}`,
          provider: 'MOCK',
        })
        .expect(201);
      return res.body.data as {
        id: string;
        payment_id: string;
        provider_reference: string;
      };
    };

    // 1. Forged signature & stale timestamp MUST be rejected (401) and recorded
    const payValid = await createTestMockPayment('VALID', 15.0);

    await sendSignedMockCallback(
      mockSetting.webhookIngressToken!,
      {
        eventId: `evt-bad-sig-${runId}`,
        paymentId: payValid.payment_id,
        status: 'PAID',
        amount: '15.00',
        currency: 'USD',
      },
      { secret: 'wrong_forged_attacker_secret_key_000' },
    ).expect(401);

    await sendSignedMockCallback(
      mockSetting.webhookIngressToken!,
      {
        eventId: `evt-stale-ts-${runId}`,
        paymentId: payValid.payment_id,
        status: 'PAID',
        amount: '15.00',
        currency: 'USD',
      },
      { timestampMs: String(Date.now() - 10 * 60_000) },
    ).expect(401);

    // Confirm payment is STILL PENDING after spoof attempts
    const stillPending = await request(app.getHttpServer())
      .get(`/api/v1/payments/${payValid.payment_id}`)
      .set('Authorization', `Bearer ${apiKey}`)
      .expect(200);
    expect(stillPending.body.data.status).toBe('PENDING');

    // 2. Valid signed PAID callback transitions PENDING -> PAID atomically
    const validEventId = `evt-paid-${runId}-1`;
    const verPaidRes = await sendSignedMockCallback(
      mockSetting.webhookIngressToken!,
      {
        eventId: validEventId,
        paymentId: payValid.payment_id,
        providerReference: payValid.provider_reference,
        status: 'PAID',
        amount: '15.00',
        currency: 'USD',
      },
    ).expect(200);

    expect(verPaidRes.body.data).toMatchObject({
      duplicate: false,
      paymentId: payValid.payment_id,
      status: 'PAID',
      outcome: 'VERIFIED_PAID',
    });

    // 3. Duplicate replay (same eventId AND second distinct eventId) ignored safely
    const replaySameId = await sendSignedMockCallback(
      mockSetting.webhookIngressToken!,
      {
        eventId: validEventId,
        paymentId: payValid.payment_id,
        status: 'PAID',
        amount: '15.00',
        currency: 'USD',
      },
    ).expect(200);
    expect(replaySameId.body.data.duplicate).toBe(true);
    expect(replaySameId.body.data.outcome).toBe('DUPLICATE_IGNORED');

    const replayNewEventOnPaid = await sendSignedMockCallback(
      mockSetting.webhookIngressToken!,
      {
        eventId: `evt-paid-${runId}-2`,
        paymentId: payValid.payment_id,
        status: 'PAID',
        amount: '15.00',
        currency: 'USD',
      },
    ).expect(200);
    expect(replayNewEventOnPaid.body.data.duplicate).toBe(true);

    // Ensure only ONE payment.completed event was emitted into Outbox
    const completedEvents = await prisma.paymentEvent.findMany({
      where: { paymentId: payValid.id, eventType: 'payment.completed' },
    });
    expect(completedEvents).toHaveLength(1);

    // Verify merchant can inspect verification audit trail
    const verTrail = await request(app.getHttpServer())
      .get(`/api/v1/payments/${payValid.payment_id}/verifications`)
      .set('Authorization', `Bearer ${apiKey}`)
      .expect(200);
    expect(verTrail.body.data.length).toBeGreaterThanOrEqual(3);

    // 4. Wrong Amount -> REVIEW_REQUIRED (NEVER PAID)
    const payWrongAmt = await createTestMockPayment('WRONG-AMT', 25.0);
    const wrongAmtRes = await sendSignedMockCallback(
      mockSetting.webhookIngressToken!,
      {
        eventId: `evt-wrong-amt-${runId}`,
        paymentId: payWrongAmt.payment_id,
        status: 'PAID',
        amount: '2.50',
        currency: 'USD',
      },
    ).expect(200);
    expect(wrongAmtRes.body.data.status).toBe('REVIEW_REQUIRED');
    expect(wrongAmtRes.body.data.outcome).toBe('MISMATCH_REVIEW');

    // 5. Wrong Currency -> REVIEW_REQUIRED (NEVER PAID)
    const payWrongCur = await createTestMockPayment('WRONG-CUR', 25.0);
    const wrongCurRes = await sendSignedMockCallback(
      mockSetting.webhookIngressToken!,
      {
        eventId: `evt-wrong-cur-${runId}`,
        paymentId: payWrongCur.payment_id,
        status: 'PAID',
        amount: '25.00',
        currency: 'KHR',
      },
    ).expect(200);
    expect(wrongCurRes.body.data.status).toBe('REVIEW_REQUIRED');
    expect(wrongCurRes.body.data.outcome).toBe('MISMATCH_REVIEW');

    // 6. Unknown provider status -> REVIEW_REQUIRED
    const payUnknown = await createTestMockPayment('UNKNOWN-ST', 10.0);
    const unknownRes = await sendSignedMockCallback(
      mockSetting.webhookIngressToken!,
      {
        eventId: `evt-unknown-${runId}`,
        paymentId: payUnknown.payment_id,
        status: 'MYSTERY_STATE_XYZ',
        amount: '10.00',
        currency: 'USD',
      },
    ).expect(200);
    expect(unknownRes.body.data.status).toBe('REVIEW_REQUIRED');

    // 7. Late payment arriving after expiry -> EXPIRED -> REVIEW_REQUIRED (LATE_PAYMENT_REVIEW)
    const payLate = await createTestMockPayment('LATE', 12.0);
    await prisma.payment.update({
      where: { id: payLate.id },
      data: { expiresAt: new Date(Date.now() - 10_000) },
    });

    const lateRes = await sendSignedMockCallback(
      mockSetting.webhookIngressToken!,
      {
        eventId: `evt-late-${runId}`,
        paymentId: payLate.payment_id,
        status: 'PAID',
        amount: '12.00',
        currency: 'USD',
      },
    ).expect(200);
    expect(lateRes.body.data.status).toBe('REVIEW_REQUIRED');
    expect(lateRes.body.data.outcome).toBe('LATE_PAYMENT_REVIEW');

    // 8. ABA Static Link callback endpoint rejects unverified callbacks (422)
    await request(app.getHttpServer())
      .post(`/api/v1/callbacks/aba/${abaSetting.webhookIngressToken!}`)
      .send({ status: 'PAID' })
      .expect(422);

    // 9. BullMQ retry exhaustion -> Dead-Letter Queue + Admin telemetry
    await workerService.enqueueAuthorizedVerificationCheck(
      {
        paymentId: payValid.id,
        simulateTransientError: true,
      },
      { attempts: 2, backoffDelayMs: 50 },
    );

    // Wait briefly for 2 retries (50ms exponential backoff) to move to DLQ
    let dlqWaiting = 0;
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/admin/auth/login')
      .send({ email: adminEmail, password })
      .expect(200);
    const adminJwt = adminLogin.body.data.tokens.accessToken as string;

    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 120));
      const telemetryRes = await request(app.getHttpServer())
        .get('/api/v1/admin/queues/verification')
        .set('Authorization', `Bearer ${adminJwt}`)
        .expect(200);
      dlqWaiting =
        telemetryRes.body.data.queues.verificationDeadLetter.waiting ?? 0;
      if (dlqWaiting >= 1) break;
    }

    expect(dlqWaiting).toBeGreaterThanOrEqual(1);
  });
});
