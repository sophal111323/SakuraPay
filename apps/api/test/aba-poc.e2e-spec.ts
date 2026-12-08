import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AdminRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureNestApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.module';
import { PasswordService } from '../src/common/security/password.service';
import { AbaStaticCheckoutError, AbaStaticCheckoutService } from '../src/modules/providers/aba-static-checkout.service';

describe('Phase 4 ABA Static Link PoC & Encrypted Provider Config (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let passwordService: PasswordService;

  const runId = randomUUID().slice(0, 8);
  const merchantAEmail = `aba-poc-a-${runId}@mekong.kh`;
  const merchantBEmail = `aba-poc-b-${runId}@angkor.kh`;
  const adminEmail = `aba-admin-${runId}@sakurapay.kh`;
  const password = 'Sakura#Merchant2026!';
  const rawAbaUrl = 'https://link.payway.com.kh/ABAPAYid418966O';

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

    await prisma.adminUser.create({
      data: {
        email: adminEmail,
        fullName: 'PoC Compliance Admin',
        passwordHash: await passwordService.hashPassword(password),
        role: AdminRole.SUPER_ADMIN,
      },
    });
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('validates candidate links, encrypts stored ABA config with AES-256-GCM, masks responses, enforces ACTIVE status for LIVE, and isolates tenants', async () => {
    // Register Merchant A & Merchant B
    const regA = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Sokha Chan',
        businessName: 'Mekong Store PoC',
        email: merchantAEmail,
        password,
      })
      .expect(201);
    const tokenA = regA.body.data.tokens.accessToken as string;
    const merchantAId = regA.body.data.merchant.id as string;

    const regB = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Dara Sok',
        businessName: 'Angkor Store PoC',
        email: merchantBEmail,
        password,
      })
      .expect(201);
    const tokenB = regB.body.data.tokens.accessToken as string;

    // 1. Candidate dry-run test rejects query-param injection without saving
    const badCandidate = await request(app.getHttpServer())
      .post('/api/v1/merchant/aba-settings/test')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        environment: 'TEST',
        candidateMerchantLinkUrl: `${rawAbaUrl}?amount=10.00`,
      })
      .expect(200);

    expect(badCandidate.body.data.valid).toBe(false);
    expect(badCandidate.body.data.errors[0]).toMatch(/Query strings/i);

    // 2. Saving an unsupported link returns 400 UNSUPPORTED_ABA_LINK_FORMAT
    const badSave = await request(app.getHttpServer())
      .put('/api/v1/merchant/aba-settings')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        environment: 'TEST',
        merchantLinkUrl: 'https://t.me/fake_aba_link',
      })
      .expect(400);
    expect(badSave.body.error.code).toBe('UNSUPPORTED_ABA_LINK_FORMAT');

    // 3. PENDING merchant cannot enable a LIVE ABA Static Link (403)
    await request(app.getHttpServer())
      .put('/api/v1/merchant/aba-settings')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        environment: 'LIVE',
        merchantLinkUrl: rawAbaUrl,
        isEnabled: true,
      })
      .expect(403);

    // 4. PENDING merchant CAN configure TEST ABA Static Link
    const savedTest = await request(app.getHttpServer())
      .put('/api/v1/merchant/aba-settings')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        environment: 'TEST',
        merchantLinkUrl: rawAbaUrl,
        merchantDisplayLabel: 'Phnom Penh Counter',
      })
      .expect(200);

    const settingId = savedTest.body.data.setting.id as string;
    expect(savedTest.body.data.setting.connectionStatus).toBe(
      'VALID_UNVERIFIABLE',
    );
    expect(savedTest.body.data.setting.verificationCapability).toBe(
      'NONE_STATIC',
    );

    // Ensure full raw token NEVER appears in API response
    const serializedSave = JSON.stringify(savedTest.body);
    expect(serializedSave).not.toContain('ABAPAYid418966O');
    expect(serializedSave).not.toContain('encryptedConfig');
    expect(serializedSave).toContain('ABAPAYid••••66O');

    // 5. Verify raw DB row stores AES-256-GCM ciphertext and NOT plaintext URL
    const rawDbRow = await prisma.merchantPaymentSetting.findUniqueOrThrow({
      where: { id: settingId },
    });
    expect(rawDbRow.encryptedConfig.startsWith('v1:')).toBe(true);
    expect(rawDbRow.encryptedConfig).not.toContain('ABAPAYid418966O');

    // 6. Stored encrypted configuration round-trip test confirms decryption & explicit unsupported status probe
    const storedTest = await request(app.getHttpServer())
      .post('/api/v1/merchant/aba-settings/test')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ environment: 'TEST' })
      .expect(200);

    expect(storedTest.body.data.encryptionVerified).toBe(true);
    expect(storedTest.body.data.statusProbe.supported).toBe(false);
    expect(JSON.stringify(storedTest.body)).not.toContain('ABAPAYid418966O');

    const createTestKey = async (token: string) => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/api-keys')
        .set('Authorization', 'Bearer ' + token)
        .send({ name: 'Static checkout test', environment: 'TEST' })
        .expect(201);
      return response.body.data.plainTextKey as string;
    };
    const [keyA, keyB] = await Promise.all([createTestKey(tokenA), createTestKey(tokenB)]);
    const order = { amount: 5, currency: 'USD', reference: 'STATIC-KHQR-' + runId };
    const submit = (key: string) => request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', 'Bearer ' + key)
      .set('Idempotency-Key', order.reference);

    await request(app.getHttpServer()).post('/api/v1/payments').send(order).expect(401);
    await submit(keyB).send(order).expect(400);
    await submit(keyA).send({ ...order, reference: 'bad reference' }).expect(400);
    await submit(keyA).send({ ...order, reference_id: 'DIFFERENT-ORDER' }).expect(400);
    await submit(keyA).send({ ...order, provider: 'ABA_OFFICIAL_API' }).expect(400);

    const checkout = jest.spyOn(app.get(AbaStaticCheckoutService), 'create').mockRejectedValue(
      new AbaStaticCheckoutError('ABA_STATIC_KHQR_UNAVAILABLE', 'Checkout fixture failure.'),
    );
    const failed = await submit(keyA).send(order).expect(502);
    const failedReplay = await submit(keyA).send(order).expect(502);
    expect(failedReplay.body).toEqual(failed.body);
    expect(failed.body).toMatchObject({ success: false, error: { code: 'ABA_STATIC_KHQR_UNAVAILABLE' } });
    expect(failed.body).not.toHaveProperty('qr_string');
    expect(JSON.stringify(failed.body)).not.toContain(rawAbaUrl);
    expect(checkout).toHaveBeenCalledTimes(1);
    expect(await prisma.payment.count({ where: { referenceId: order.reference, status: 'FAILED' } })).toBe(1);

    const nextOrder = { amount: order.amount, currency: order.currency, reference_id: order.reference + '-second' };
    const fixture = {
      qrString: 'provider-checkout-result-for-this-local-contract-test',
      qrImage: 'data:image/png;base64,Y29udHJhY3QtdGVzdA==',
      expiresAt: new Date(Date.now() + 60_000),
      browserSessionId: randomUUID(),
      bankOrigin: 'https://link.payway.com.kh',
    };
    checkout.mockResolvedValue(fixture);
    const create = () => request(app.getHttpServer()).post('/api/v1/payments')
      .set('Authorization', 'Bearer ' + keyA)
      .set('Idempotency-Key', nextOrder.reference_id)
      .send(nextOrder);
    const concurrent = await Promise.all([create(), create()]);
    expect(concurrent.map((reply) => reply.status)).toContain(201);
    expect(concurrent.every((reply) => [201, 409].includes(reply.status))).toBe(true);
    const replay = await create().expect(201);
    expect(replay.body.data).toMatchObject({
      provider: 'ABA_STATIC_LINK', status: 'PENDING', qr_string: fixture.qrString,
      qr_image: fixture.qrImage, verification_capability: 'NONE_STATIC',
    });
    expect(checkout).toHaveBeenCalledTimes(2);
    await request(app.getHttpServer()).post('/api/v1/payments/' + replay.body.data.payment_id + '/cancel')
      .set('Authorization', 'Bearer ' + keyA)
      .expect(409);
    await prisma.payment.update({
      where: { id: replay.body.data.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await create().expect(409).expect(({ body }) => {
      expect(body.error.code).toBe('ABA_STATIC_KHQR_INACTIVE');
    });
    await request(app.getHttpServer()).get('/api/v1/payments/' + replay.body.data.payment_id)
      .set('Authorization', 'Bearer ' + keyA)
      .expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ status: 'EXPIRED', qr_string: null }));
    expect(await prisma.paymentEvent.count({
      where: { paymentId: replay.body.data.id, toStatus: 'PAID' },
    })).toBe(0);

    const priorRedirect = { amount: 1, currency: 'USD', reference_id: order.reference + '-legacy' };
    const legacyRequest = (token: string) => request(app.getHttpServer()).post('/api/v1/payments')
      .set('Authorization', 'Bearer ' + token)
      .set('Idempotency-Key', priorRedirect.reference_id)
      .send(priorRedirect);
    const original = await legacyRequest(tokenA).expect(201);
    const legacyReplay = await legacyRequest(keyA).expect(201);
    expect(legacyReplay.body.data).toEqual(original.body.data);
    expect(legacyReplay.body.data.qr_string).toBeNull();
    expect(checkout).toHaveBeenCalledTimes(2);

    // 7. Cross-tenant isolation: Merchant B cannot disable Merchant A's ABA setting (404)
    await request(app.getHttpServer())
      .patch(`/api/v1/merchant/aba-settings/${settingId}/toggle`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ isEnabled: false })
      .expect(404);

    // 8. Merchant A disables & re-enables TEST setting
    const disabledRes = await request(app.getHttpServer())
      .patch(`/api/v1/merchant/aba-settings/${settingId}/toggle`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ isEnabled: false })
      .expect(200);
    expect(disabledRes.body.data.connectionStatus).toBe('DISABLED');

    // 9. Admin approves Merchant A -> Merchant A can now save LIVE ABA Link
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/admin/auth/login')
      .send({ email: adminEmail, password })
      .expect(200);
    const adminToken = adminLogin.body.data.tokens.accessToken as string;

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/merchants/${merchantAId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ACTIVE' })
      .expect(200);

    const savedLive = await request(app.getHttpServer())
      .put('/api/v1/merchant/aba-settings')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        environment: 'LIVE',
        merchantLinkUrl: rawAbaUrl,
        isEnabled: true,
      })
      .expect(200);
    await request(app.getHttpServer()).post('/api/v1/payments')
      .set('Authorization', 'Bearer ' + tokenA)
      .send({ amount: 1, currency: 'USD', environment: 'LIVE', reference: 'BLOCKED-LIVE-' + runId })
      .expect(503)
      .expect(({ body }) => expect(body.error.code).toBe('ABA_STATIC_VERIFICATION_UNAVAILABLE'));

    expect(savedLive.body.data.setting.environment).toBe('LIVE');
    expect(savedLive.body.data.setting.connectionStatus).toBe(
      'VALID_UNVERIFIABLE',
    );
  });
});
