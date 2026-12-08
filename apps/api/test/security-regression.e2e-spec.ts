import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AdminRole,
  BrowserMonitorSessionStatus,
  Currency,
  GatewayEnvironment,
  MerchantStatus,
  PaymentProviderType,
  PaymentStatus,
  PaymentVerificationStatus,
} from '@prisma/client';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureNestApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.module';
import { PasswordService } from '../src/common/security/password.service';
import { computeHotp } from '../src/modules/auth/totp.util';
import { PaymentVerificationService } from '../src/modules/monitoring/payment-verification.service';
import { AbaStaticCheckoutService } from '../src/modules/providers/aba-static-checkout.service';
import { verifySakuraPayWebhookSignature } from '../src/modules/webhooks/webhook-signer.util';
import { WebhookWorkerService } from '../src/modules/webhooks/webhook.worker';

describe('Phase 4 Comprehensive Security Regression Suite (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let passwordService: PasswordService;
  let paymentVerificationService: PaymentVerificationService;
  let webhookWorker: WebhookWorkerService;

  let redirectServer: Server;
  let redirectUrl = '';
  let webhookServer: Server;
  let webhookUrl = '';
  const capturedWebhooks: Array<{ rawBody: string; sig: string }> = [];

  const runId = randomUUID().slice(0, 8);
  const password = 'Sakura#SecReg2026!';
  const adminEmail = `sec-adm-${runId}@sakurapay.kh`;
  let adminToken = '';

  beforeAll(async () => {
    redirectServer = createServer((_req, res) => {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
    });
    await new Promise<void>((resolve) =>
      redirectServer.listen(0, '127.0.0.1', () => {
        const addr = redirectServer.address();
        if (addr && typeof addr === 'object') {
          redirectUrl = `http://127.0.0.1:${addr.port}/redirect`;
        }
        resolve();
      }),
    );

    webhookServer = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      capturedWebhooks.push({
        rawBody: Buffer.concat(chunks).toString('utf8'),
        sig: String(req.headers['x-sakurapay-signature'] ?? ''),
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
    await new Promise<void>((resolve) =>
      webhookServer.listen(0, '127.0.0.1', () => {
        const addr = webhookServer.address();
        if (addr && typeof addr === 'object') {
          webhookUrl = `http://127.0.0.1:${addr.port}/hook`;
        }
        resolve();
      }),
    );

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
    paymentVerificationService = app.get(PaymentVerificationService);
    webhookWorker = app.get(WebhookWorkerService);

    const hash = await passwordService.hashPassword(password);
    await prisma.adminUser.create({
      data: {
        email: adminEmail,
        fullName: 'Security Audit Admin',
        passwordHash: hash,
        role: AdminRole.SUPER_ADMIN,
      },
    });

    const admLogin = await request(app.getHttpServer())
      .post('/api/v1/admin/auth/login')
      .send({ email: adminEmail, password })
      .expect(200);
    adminToken = admLogin.body.data.tokens.accessToken;
  });

  afterAll(async () => {
    if (app) await app.close();
    await new Promise<void>((r) => redirectServer.close(() => r()));
    await new Promise<void>((r) => webhookServer.close(() => r()));
  });

  it('blocks suspended merchant sessions, refresh tokens, and logins immediately', async () => {
    const email = `susp-${runId}@mekong.kh`;
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Susp Check',
        businessName: `Susp Store ${runId}`,
        email,
        password,
      })
      .expect(201);

    const merchantId = reg.body.data.merchant.id as string;
    const accessToken = reg.body.data.tokens.accessToken as string;
    const refreshToken = reg.body.data.tokens.refreshToken as string;

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/merchants/${merchantId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: MerchantStatus.SUSPENDED, reason: 'Fraud hold' })
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/merchant/profile')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/login')
      .send({ email, password })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/refresh')
      .send({ refreshToken })
      .expect(403);
  });

  it('enforces API key scope allowlist, blocks past expiry & expired key rotation, and fails closed', async () => {
    const email = `scopes-${runId}@mekong.kh`;
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Scope Tester',
        businessName: `Scope Store ${runId}`,
        email,
        password,
      })
      .expect(201);
    const jwt = reg.body.data.tokens.accessToken as string;
    const merchantId = reg.body.data.merchant.id as string;

    // Arbitrary scope rejected
    await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${jwt}`)
      .send({ name: 'Evil Scope', environment: 'TEST', scopes: ['admin:*'] })
      .expect(400);

    // Past expiresAt rejected
    await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${jwt}`)
      .send({
        name: 'Already Expired',
        environment: 'TEST',
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
      })
      .expect(400);

    // Read-only API key cannot create payments (missing payments:write scope)
    const readKeyRes = await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${jwt}`)
      .send({
        name: 'Read Only Key',
        environment: 'TEST',
        scopes: ['payments:read'],
      })
      .expect(201);
    const readKey = readKeyRes.body.data.plainTextKey as string;

    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${readKey}`)
      .send({ amount: 5, currency: 'USD', reference_id: `SCOPE-${runId}` })
      .expect(403);

    // Expired key inserted directly cannot be used OR rotated
    const validKeyRes = await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${jwt}`)
      .send({ name: 'Expire Later', environment: 'TEST' })
      .expect(201);
    const keyId = validKeyRes.body.data.id as string;
    const rawExpiredKey = validKeyRes.body.data.plainTextKey as string;

    await prisma.apiKey.update({
      where: { id: keyId, merchantId },
      data: { expiresAt: new Date(Date.now() - 10_000) },
    });

    await request(app.getHttpServer())
      .get('/api/v1/merchant/profile')
      .set('Authorization', `Bearer ${rawExpiredKey}`)
      .expect(401);

    await request(app.getHttpServer())
      .post(`/api/v1/api-keys/${keyId}/rotate`)
      .set('Authorization', `Bearer ${jwt}`)
      .expect(403);
  });

  it('rejects client status tampering, invalid query enums, untrusted URL credentials, and invalid SystemSettings', async () => {
    const email = `tamper-${runId}@mekong.kh`;
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Tamper Tester',
        businessName: `Tamper Store ${runId}`,
        email,
        password,
      })
      .expect(201);
    const jwt = reg.body.data.tokens.accessToken as string;

    await request(app.getHttpServer())
      .put('/api/v1/merchant/mock-provider')
      .set('Authorization', `Bearer ${jwt}`)
      .send({ signingSecret: `mock_whsec_tamper_${runId}_2026`, isEnabled: true })
      .expect(200);

    // Mass assignment / client status manipulation blocked by ValidationPipe
    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${jwt}`)
      .send({
        amount: 10,
        currency: 'USD',
        reference_id: `TAMP-${runId}`,
        status: 'PAID',
      })
      .expect(400);

    // Embedded credentials in return_url & private host in websiteUrl blocked
    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${jwt}`)
      .send({
        amount: 10,
        currency: 'USD',
        reference_id: `CRED-${runId}`,
        return_url: 'https://trusted.example:secret@evil.example/cb',
      })
      .expect(400);

    await request(app.getHttpServer())
      .patch('/api/v1/merchant/profile')
      .set('Authorization', `Bearer ${jwt}`)
      .send({ websiteUrl: 'https://127.0.0.1/admin' })
      .expect(400);

    // Invalid query enum returns 400 (never 500)
    await request(app.getHttpServer())
      .get('/api/v1/payments?status=NOT_A_STATUS')
      .set('Authorization', `Bearer ${jwt}`)
      .expect(400);

    await request(app.getHttpServer())
      .get('/api/v1/webhooks?environment=STAGING')
      .set('Authorization', `Bearer ${jwt}`)
      .expect(400);

    // Invalid SystemSetting schema rejected by Zod
    await request(app.getHttpServer())
      .put('/api/v1/admin/system-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ key: 'platform.payment_default_ttl_seconds', value: -50 })
      .expect(400);
  });

  it('blocks browser approval on untrusted download_receipt host, tran_id mismatch, and overdue late settlement', async () => {
    const email = `browsersec-${runId}@mekong.kh`;
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Browser Sec',
        businessName: `Browser Sec ${runId}`,
        email,
        password,
      })
      .expect(201);
    const merchantId = reg.body.data.merchant.id as string;

    const payment = await prisma.payment.create({
      data: {
        publicId: `PAY-SEC-${runId.toUpperCase()}`,
        merchantId,
        environment: GatewayEnvironment.TEST,
        provider: PaymentProviderType.ABA_STATIC_LINK,
        referenceId: `BRSEC-${runId}`,
        amount: '5.00',
        currency: Currency.USD,
        status: PaymentStatus.PENDING,
        verificationStatus: PaymentVerificationStatus.PENDING,
        expiresAt: new Date(Date.now() + 300_000),
      },
    });
    const browserSessionId = `bsess-${runId}`;
    await prisma.paymentMonitorSession.create({
      data: {
        paymentId: payment.id,
        merchantId,
        browserSessionId,
        status: BrowserMonitorSessionStatus.MONITORING,
        targetOrigin: 'https://link.payway.com.kh',
        observedTranId: `ABA-ORIG-${runId}`,
        observedAmount: '5.00',
        observedCurrency: Currency.USD,
      },
    });

    // 1. Untrusted download_receipt host MUST NOT mark PAID
    const evilReceiptRes = await paymentVerificationService.verifyObservedAbaResponse({
      paymentId: payment.id,
      browserSessionId,
      responseUrl: 'https://link.payway.com.kh/api/pw-app/v1/payment-link/check-payment-status',
      httpStatus: 200,
      rawBody: JSON.stringify({
        data: { action: 'approved', download_receipt: 'https://evil-attacker.example/receipt' },
        status: { code: '00', message: 'Success', tran_id: '' },
      }),
      observedAt: new Date().toISOString(),
    });
    expect(evilReceiptRes.paymentStatus).toBe(PaymentStatus.PENDING);

    // 2. Conflicting tran_id MUST NOT correlate to PAID
    const mismatchTranRes = await paymentVerificationService.verifyObservedAbaResponse({
      paymentId: payment.id,
      browserSessionId,
      responseUrl: 'https://link.payway.com.kh/api/pw-app/v1/payment-link/check-payment-status',
      httpStatus: 200,
      rawBody: JSON.stringify({
        data: {
          action: 'approved',
          download_receipt: 'https://checkout.payway.com.kh/api/v3/download-receipt/ok',
        },
        status: { code: '00', message: 'Success', tran_id: 'ABA-DIFFERENT-999' },
      }),
      observedAt: new Date().toISOString(),
    });
    expect(mismatchTranRes.paymentStatus).toBe(PaymentStatus.PENDING);

    // 3. Overdue payment with valid proof routes to REVIEW_REQUIRED (LATE_PAYMENT_REVIEW), never PAID
    await prisma.payment.update({
      where: { id: payment.id },
      data: { expiresAt: new Date(Date.now() - 5_000) },
    });
    const lateRes = await paymentVerificationService.verifyObservedAbaResponse({
      paymentId: payment.id,
      browserSessionId,
      responseUrl: 'https://link.payway.com.kh/api/pw-app/v1/payment-link/check-payment-status',
      httpStatus: 200,
      rawBody: JSON.stringify({
        data: {
          action: 'approved',
          download_receipt: 'https://checkout.payway.com.kh/api/v3/download-receipt/ok',
        },
        status: { code: '00', message: 'Success', tran_id: `ABA-ORIG-${runId}` },
      }),
      observedAt: new Date().toISOString(),
    });
    expect(lateRes.paymentStatus).toBe(PaymentStatus.REVIEW_REQUIRED);
    expect(lateRes.reason).toBe('LATE_PAYMENT_REVIEW_REQUIRED');
  });

  it('supports dual-secret webhook grace rotation, blocks 3xx SSRF redirects, and rejects duplicate endpoints', async () => {
    const email = `whrot-${runId}@mekong.kh`;
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Webhook Grace',
        businessName: `Webhook Grace ${runId}`,
        email,
        password,
      })
      .expect(201);
    const jwt = reg.body.data.tokens.accessToken as string;

    const createRes = await request(app.getHttpServer())
      .post('/api/v1/webhooks')
      .set('Authorization', `Bearer ${jwt}`)
      .send({ environment: 'TEST', url: webhookUrl, subscribed_events: ['payment.completed'] })
      .expect(201);
    const epId = createRes.body.data.id as string;
    const oldSecret = createRes.body.data.signingSecret as string;

    // Duplicate URL rejected with 409
    await request(app.getHttpServer())
      .post('/api/v1/webhooks')
      .set('Authorization', `Bearer ${jwt}`)
      .send({ environment: 'TEST', url: webhookUrl })
      .expect(409);

    // Redirect endpoint does not follow 302 to metadata IP
    const redirEp = await request(app.getHttpServer())
      .post('/api/v1/webhooks')
      .set('Authorization', `Bearer ${jwt}`)
      .send({ environment: 'TEST', url: redirectUrl })
      .expect(201);
    const pingRes = await request(app.getHttpServer())
      .post(`/api/v1/webhooks/${redirEp.body.data.id}/test`)
      .set('Authorization', `Bearer ${jwt}`)
      .expect(200);
    expect(pingRes.body.data.ok).toBe(false);
    expect(pingRes.body.data.httpStatus).toBe(302);

    // Rotate secret -> outbox delivery verifies with BOTH oldSecret and newSecret
    const rotRes = await request(app.getHttpServer())
      .post(`/api/v1/webhooks/${epId}/rotate-secret`)
      .set('Authorization', `Bearer ${jwt}`)
      .expect(200);
    const newSecret = rotRes.body.data.signingSecret as string;

    await request(app.getHttpServer())
      .put('/api/v1/merchant/mock-provider')
      .set('Authorization', `Bearer ${jwt}`)
      .send({ signingSecret: `mock_whsec_gr_${runId}_2026`, isEnabled: true })
      .expect(200);

    const payRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${jwt}`)
      .send({ amount: 3.0, currency: 'USD', reference_id: `WHGR-${runId}`, provider: 'MOCK' })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/merchant/mock-provider/simulate-callback')
      .set('Authorization', `Bearer ${jwt}`)
      .send({ paymentId: payRes.body.data.payment_id, status: 'PAID' })
      .expect(200);

    capturedWebhooks.length = 0;
    await webhookWorker.flushPendingOutbox({ maxAttempts: 2, backoffDelayMs: 25 });
    for (let i = 0; i < 20; i++) {
      if (capturedWebhooks.length > 0) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(capturedWebhooks.length).toBeGreaterThan(0);
    const latest = capturedWebhooks[0]!;
    expect(
      verifySakuraPayWebhookSignature({
        rawBody: latest.rawBody,
        signatureHeader: latest.sig,
        signingSecret: oldSecret,
      }),
    ).toBe(true);
    expect(
      verifySakuraPayWebhookSignature({
        rawBody: latest.rawBody,
        signatureHeader: latest.sig,
        signingSecret: newSecret,
      }),
    ).toBe(true);
  });

  it('enforces per-account brute-force lockout and Admin TOTP MFA enrollment & login enforcement', async () => {
    const mfaEmail = `mfa-adm-${runId}@sakurapay.kh`;
    const hash = await passwordService.hashPassword(password);
    await prisma.adminUser.create({
      data: {
        email: mfaEmail,
        fullName: 'MFA Admin',
        passwordHash: hash,
        role: AdminRole.COMPLIANCE,
      },
    });

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/admin/auth/login')
      .send({ email: mfaEmail, password })
      .expect(200);
    const tok = loginRes.body.data.tokens.accessToken as string;

    const enrollRes = await request(app.getHttpServer())
      .post('/api/v1/admin/auth/mfa/enroll')
      .set('Authorization', `Bearer ${tok}`)
      .expect(200);
    const otpauthUri = enrollRes.body.data.otpauthUri as string;
    const secret = new URL(otpauthUri).searchParams.get('secret')!;

    // Wrong TOTP fails enablement
    await request(app.getHttpServer())
      .post('/api/v1/admin/auth/mfa/enable')
      .set('Authorization', `Bearer ${tok}`)
      .send({ totpCode: '000000' })
      .expect(400);

    const validCode = computeHotp(secret, Math.floor(Date.now() / 30_000));
    await request(app.getHttpServer())
      .post('/api/v1/admin/auth/mfa/enable')
      .set('Authorization', `Bearer ${tok}`)
      .send({ totpCode: validCode })
      .expect(200);

    // Login without TOTP fails once MFA is enabled
    await request(app.getHttpServer())
      .post('/api/v1/admin/auth/login')
      .send({ email: mfaEmail, password })
      .expect(401);

    // Login with valid TOTP succeeds
    await request(app.getHttpServer())
      .post('/api/v1/admin/auth/login')
      .send({ email: mfaEmail, password, totpCode: validCode })
      .expect(200);

    // Per-account failed-login lockout after 5 bad attempts -> 429
    const bruteEmail = `brute-${runId}@mekong.kh`;
    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Brute Target',
        businessName: `Brute Store ${runId}`,
        email: bruteEmail,
        password,
      })
      .expect(201);

    for (let i = 0; i < 4; i++) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/merchant/login')
        .send({ email: bruteEmail, password: 'WrongPassword#2026!' })
        .expect(401);
    }
    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/login')
      .send({ email: bruteEmail, password: 'WrongPassword#2026!' })
      .expect(429);

    // Even correct password is blocked while locked
    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/login')
      .send({ email: bruteEmail, password })
      .expect(429);
  });

  it('binds 1:1 ABA static link, display name, and optional key-scoped webhook per API key', async () => {
    const email = `key-aba-${runId}@mekong.kh`;
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Multi Key Owner',
        businessName: `Default Merchant ${runId}`,
        email,
        password,
      })
      .expect(201);
    const token = reg.body.data.tokens.accessToken as string;
    const merchantId = reg.body.data.merchant.id as string;

    // 1. Validation checks: partial pairs / short secret / bad ABA domain rejected
    await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Missing Display Name',
        environment: 'TEST',
        abaStaticLink: 'https://link.payway.com.kh/ABAPAYid111111A',
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Missing Link',
        environment: 'TEST',
        displayName: 'Branch A',
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Secret Without URL',
        environment: 'TEST',
        abaStaticLink: 'https://link.payway.com.kh/ABAPAYid111111A',
        displayName: 'Branch A',
        webhookSecret: 'custom_secret_123456',
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Short Webhook Secret',
        environment: 'TEST',
        abaStaticLink: 'https://link.payway.com.kh/ABAPAYid111111A',
        displayName: 'Branch A',
        webhookUrl,
        webhookSecret: 'short',
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Bad ABA Host',
        environment: 'TEST',
        abaStaticLink: 'https://evil.example/ABAPAYid111111A',
        displayName: 'Branch A',
      })
      .expect(400);

    // 2. Create API Key A with ABA Link A + Display Name A + Webhook URL + custom secret
    const customSecret = `custom_key_whsec_${runId}_2026`;
    const abaLinkA = 'https://link.payway.com.kh/ABAPAYidAAAAAA1';
    const resKeyA = await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Store A Key',
        environment: 'TEST',
        abaStaticLink: abaLinkA,
        displayName: 'Coffee Branch Alpha',
        webhookUrl,
        webhookSecret: customSecret,
      })
      .expect(201);

    const keyA = resKeyA.body.data.plainTextKey as string;
    const keyAId = resKeyA.body.data.id as string;
    expect(resKeyA.body.data.abaDisplayName).toBe('Coffee Branch Alpha');
    expect(resKeyA.body.data.abaMaskedDisplayUrl).toContain('https://link.payway.com.kh/ABAPAYid');
    expect(resKeyA.body.data.abaMaskedDisplayUrl).not.toContain('AAAAAA1');
    expect(resKeyA.body.data.webhookEndpoint).toMatchObject({
      url: webhookUrl,
      signingSecret: customSecret,
    });

    // 3. Create API Key B with ABA Link B + Display Name B + NO webhook
    const abaLinkB = 'https://link.payway.com.kh/ABAPAYidBBBBBB2';
    const resKeyB = await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Store B Key',
        environment: 'TEST',
        abaStaticLink: abaLinkB,
        displayName: 'Bakery Branch Beta',
      })
      .expect(201);

    const keyB = resKeyB.body.data.plainTextKey as string;
    expect(resKeyB.body.data.webhookEndpoint).toBeNull();

    // 4. List keys never exposes encrypted config or webhook secret
    const listRes = await request(app.getHttpServer())
      .get('/api/v1/api-keys')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(JSON.stringify(listRes.body.data)).not.toContain('AAAAAA1');
    expect(JSON.stringify(listRes.body.data)).not.toContain('BBBBBB2');
    expect(JSON.stringify(listRes.body.data)).not.toContain(customSecret);

    // 5. Creating HOSTED_REDIRECT payments with Key A vs Key B isolates ABA targets & checkout display names
    const payA = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${keyA}`)
      .send({
        amount: 4.5,
        currency: 'USD',
        reference_id: `KEY-A-${runId}`,
        checkout_mode: 'HOSTED_REDIRECT',
      })
      .expect(201);
    const payAPublicId = payA.body.data.payment_id as string;

    const payB = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${keyB}`)
      .send({
        amount: 9.0,
        currency: 'USD',
        reference_id: `KEY-B-${runId}`,
        checkout_mode: 'HOSTED_REDIRECT',
      })
      .expect(201);
    const payBPublicId = payB.body.data.payment_id as string;

    const dbPayA = await prisma.payment.findUnique({
      where: { publicId: payAPublicId },
      include: { providerSessions: true },
    });
    const dbPayB = await prisma.payment.findUnique({
      where: { publicId: payBPublicId },
      include: { providerSessions: true },
    });
    expect(dbPayA?.apiKeyId).toBe(keyAId);
    expect(dbPayA?.providerSessions[0]?.targetUrl).toBe(abaLinkA);
    expect(dbPayB?.providerSessions[0]?.targetUrl).toBe(abaLinkB);

    const checkoutA = await request(app.getHttpServer())
      .get(`/api/v1/public/checkout/${payAPublicId}`)
      .expect(200);
    const checkoutB = await request(app.getHttpServer())
      .get(`/api/v1/public/checkout/${payBPublicId}`)
      .expect(200);
    expect(checkoutA.body.data.merchant.business_name).toBe('Coffee Branch Alpha');
    expect(checkoutB.body.data.merchant.business_name).toBe('Bakery Branch Beta');

    // 6. Verify rotating Key A preserves its 1:1 ABA static link & webhook binding
    const rotatedA = await request(app.getHttpServer())
      .post(`/api/v1/api-keys/${keyAId}/rotate`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(rotatedA.body.data.abaDisplayName).toBe('Coffee Branch Alpha');
    expect(rotatedA.body.data.abaMaskedDisplayUrl).toBe(resKeyA.body.data.abaMaskedDisplayUrl);

    // 7. Key-scoped webhook endpoint delivers only for Key A payment events (NOT Key B!)
    await prisma.paymentEvent.updateMany({
      where: { merchantId },
      data: { outboxPublishedAt: null },
    });
    capturedWebhooks.length = 0;
    await webhookWorker.flushPendingOutbox();

    const deliveryA = await prisma.webhookDelivery.findMany({
      where: { paymentEvent: { paymentId: dbPayA!.id } },
    });
    const deliveryB = await prisma.webhookDelivery.findMany({
      where: { paymentEvent: { paymentId: dbPayB!.id } },
    });
    expect(deliveryA.length).toBeGreaterThan(0);
    expect(deliveryB.length).toBe(0);

    // Dispatch Key A's webhook and verify custom HMAC secret matches!
    for (const del of deliveryA) {
      await webhookWorker['processDeliveryJob']({
        data: { webhookDeliveryId: del.id },
        attemptsMade: 0,
        opts: { attempts: 5 },
      } as never);
    }
    expect(capturedWebhooks.length).toBeGreaterThan(0);
    expect(
      verifySakuraPayWebhookSignature({
        signingSecret: customSecret,
        signatureHeader: capturedWebhooks[0]!.sig,
        rawBody: capturedWebhooks[0]!.rawBody,
      }),
    ).toBe(true);

    // 8. LIVE API key for ACTIVE merchant also runs automated ABA Static KHQR + deeplink + monitoring
    await prisma.merchant.update({
      where: { id: merchantId },
      data: { status: MerchantStatus.ACTIVE },
    });
    const resLiveKey = await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Live Branch Key',
        environment: 'LIVE',
        abaStaticLink: 'https://link.payway.com.kh/ABAPAYidLIVE999',
        displayName: 'Live Storefront Branch',
      })
      .expect(201);
    const liveKey = resLiveKey.body.data.plainTextKey as string;
    expect(liveKey).toMatch(/^sk_live_/);

    const checkoutSpy = jest
      .spyOn(app.get(AbaStaticCheckoutService), 'create')
      .mockResolvedValue({
        qrString: '000201010212LIVEKHQRFIXTURE6304ABCD',
        qrImage: 'data:image/png;base64,bGl2ZS1raHFyLWZpeHR1cmU=',
        expiresAt: new Date(Date.now() + 60_000),
        browserSessionId: randomUUID(),
        bankOrigin: 'https://link.payway.com.kh',
        skipStartMonitorEnqueue: true,
      });

    try {
      const livePay = await request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${liveKey}`)
        .set('Idempotency-Key', `live-khqr-${runId}`)
        .send({
          amount: 5.0,
          currency: 'USD',
          reference_id: `LIVE-KHQR-${runId}`,
          return_url: 'https://merchant.example/payment/result',
        })
        .expect(201);

      expect(livePay.body.data).toMatchObject({
        environment: 'LIVE',
        provider: 'ABA_STATIC_LINK',
        status: 'PENDING',
        qr_string: '000201010212LIVEKHQRFIXTURE6304ABCD',
        qr_image: 'data:image/png;base64,bGl2ZS1raHFyLWZpeHR1cmU=',
      });
      expect(livePay.body.data.abapay_deeplink).toContain('abamobilebank://ababank.com?type=payway&qrcode=');
      expect(checkoutSpy).toHaveBeenCalledTimes(1);
    } finally {
      checkoutSpy.mockRestore();
    }
  });
});
