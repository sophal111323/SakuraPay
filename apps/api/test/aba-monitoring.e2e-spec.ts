import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  BrowserMonitorSessionStatus,
  PaymentStatus,
  PaymentVerificationStatus,
} from '@prisma/client';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureNestApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.module';
import { PaymentVerificationService } from '../src/modules/monitoring/payment-verification.service';
import { AbaStaticCheckoutService } from '../src/modules/providers/aba-static-checkout.service';
import { WebhookWorkerService } from '../src/modules/webhooks/webhook.worker';

const ORIGIN = 'https://link.payway.com.kh';

describe('Automated Browser Monitoring Engine (E2E)', () => {
  let app: INestApplication;
  let db: PrismaService;
  let verificationService: PaymentVerificationService;
  let webhookWorker: WebhookWorkerService;
  let checkoutMock: jest.SpyInstance;
  let owner: string;
  let outsider: string;
  let webhookServer: Server;
  let webhookUrl: string;
  const receivedWebhooks: Array<{ headers: Record<string, string | string[] | undefined>; body: string }> = [];
  const run = randomUUID().slice(0, 8);

  async function register(suffix: string) {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Browser Monitor E2E',
        businessName: `Monitor E2E ${suffix}`,
        email: `${run}${suffix}@example.com`,
        password: 'Sakura#MonitorE2E2026',
      })
      .expect(201);
    return `Bearer ${response.body.data.tokens.accessToken}`;
  }

  beforeAll(async () => {
    webhookServer = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        receivedWebhooks.push({
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
        res.statusCode = 200;
        res.end('ok');
      });
    });
    await new Promise<void>((resolve) => webhookServer.listen(0, '127.0.0.1', resolve));
    const addr = webhookServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    webhookUrl = `http://127.0.0.1:${port}/webhook`;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false, bufferLogs: true });
    configureNestApp(app);
    await app.init();

    db = app.get(PrismaService);
    verificationService = app.get(PaymentVerificationService);
    webhookWorker = app.get(WebhookWorkerService);

    checkoutMock = jest
      .spyOn(app.get(AbaStaticCheckoutService), 'create')
      .mockImplementation(async (_link, input) => ({
        qrString: `000201010212MOCKKHQR${input.publicPaymentId}`,
        qrImage: 'data:image/png;base64,AAAA',
        expiresAt: new Date(Date.now() + 180_000),
        browserSessionId: randomUUID(),
        bankOrigin: ORIGIN,
      }));

    [owner, outsider] = await Promise.all([register('owner'), register('outsider')]);

    await request(app.getHttpServer())
      .put('/api/v1/merchant/aba-settings')
      .set('Authorization', owner)
      .send({
        environment: 'TEST',
        merchantLinkUrl: `${ORIGIN}/ABAPAYmonitorE2E`,
      })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/webhooks')
      .set('Authorization', owner)
      .send({
        environment: 'TEST',
        url: webhookUrl,
        subscribed_events: ['payment.paid', 'payment.failed', 'payment.expired'],
      })
      .expect(201);
  });

  afterAll(async () => {
    checkoutMock?.mockRestore();
    if (app) await app.close();
    await new Promise<void>((resolve) => webhookServer.close(() => resolve()));
  });

  async function createStaticPayment(suffix: string) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', owner)
      .send({
        amount: 5.0,
        currency: 'USD',
        reference: `${run}-${suffix}`,
      })
      .expect(201);
    return res.body.data as {
      id: string;
      payment_id: string;
      browser_session_id: string;
      status: string;
    };
  }

  it('1 & 2. creates payment with queued browser monitor session and isolates cross-merchant access', async () => {
    const created = await createStaticPayment('init');
    expect(created.status).toBe('PENDING');
    expect(created.browser_session_id).toBeTruthy();

    const monitorRes = await request(app.getHttpServer())
      .get(`/api/v1/payments/${created.payment_id}/monitoring`)
      .set('Authorization', owner)
      .expect(200);

    expect(monitorRes.body.data).toMatchObject({
      payment_id: created.payment_id,
      payment_status: 'PENDING',
      verification_status: 'PENDING',
      monitoring_status: BrowserMonitorSessionStatus.QUEUED,
    });

    await request(app.getHttpServer())
      .get(`/api/v1/payments/${created.payment_id}/monitoring`)
      .set('Authorization', outsider)
      .expect(404);
  });

  it('4, 5 & 13. keeps payment PENDING on malformed JSON and unverified action=approved with empty tran_id', async () => {
    const created = await createStaticPayment('unverified');

    const badJson = await verificationService.verifyObservedAbaResponse({
      paymentId: created.id,
      browserSessionId: created.browser_session_id,
      responseUrl: `${ORIGIN}/api/check`,
      httpStatus: 200,
      rawBody: 'not-json',
      observedAt: new Date().toISOString(),
    });
    expect(badJson.paymentStatus).toBe(PaymentStatus.PENDING);

    const unverified = await verificationService.verifyObservedAbaResponse({
      paymentId: created.id,
      browserSessionId: created.browser_session_id,
      responseUrl: `${ORIGIN}/api/checkout`,
      httpStatus: 200,
      rawBody: JSON.stringify({
        data: { action: 'approved' },
        status: { code: '00', message: 'Success', tran_id: '' },
      }),
      observedAt: new Date().toISOString(),
    });
    expect(unverified.paymentStatus).toBe(PaymentStatus.PENDING);
    expect(unverified.verificationStatus).toBe(PaymentVerificationStatus.UNKNOWN);
  });

  it('6, 10, 14 & 16. verifies valid ABA paid response, prevents duplicates, updates GET /payments/:id, and delivers signed payment.paid webhook once', async () => {
    const created = await createStaticPayment('paid');
    const tranId = `ABA-E2E-${randomUUID().slice(0, 8)}`;

    const verified = await verificationService.verifyObservedAbaResponse({
      paymentId: created.id,
      browserSessionId: created.browser_session_id,
      responseUrl: `${ORIGIN}/api/transaction/status`,
      httpStatus: 200,
      rawBody: JSON.stringify({
        verified: true,
        data: {
          action: 'approved',
          payment_status: 'PAID',
          amount: '5.00',
          currency: 'USD',
        },
        status: { code: '00', message: 'Success', tran_id: tranId },
      }),
      observedAt: new Date().toISOString(),
    });
    expect(verified.paymentStatus).toBe(PaymentStatus.PAID);
    expect(verified.shouldCloseBrowserSession).toBe(true);

    const duplicate = await verificationService.verifyObservedAbaResponse({
      paymentId: created.id,
      browserSessionId: created.browser_session_id,
      responseUrl: `${ORIGIN}/api/transaction/status`,
      httpStatus: 200,
      rawBody: JSON.stringify({
        verified: true,
        data: { payment_status: 'PAID', amount: '5.00', currency: 'USD' },
        status: { code: '00', tran_id: tranId },
      }),
      observedAt: new Date().toISOString(),
    });
    expect(duplicate.duplicate).toBe(true);

    const statusReply = await request(app.getHttpServer())
      .get(`/api/v1/payments/${created.payment_id}`)
      .set('Authorization', owner)
      .expect(200);
    expect(statusReply.body.data).toMatchObject({
      payment_id: created.payment_id,
      status: 'PAID',
      aba_tran_id: tranId,
    });
    expect(statusReply.body.data.paid_at).toBeTruthy();

    await webhookWorker.flushPendingOutbox();
    await new Promise((r) => setTimeout(r, 600));

    const matchingHooks = receivedWebhooks.filter((w) => {
      const parsed = JSON.parse(w.body) as { type?: string; data?: { payment_id?: string } };
      return parsed.type === 'payment.paid' && parsed.data?.payment_id === created.payment_id;
    });
    expect(matchingHooks.length).toBe(1);
    expect(matchingHooks[0]!.headers['x-sakurapay-signature']).toBeTruthy();
  });

  it('11. rejects amount mismatch and marks verification MISMATCH', async () => {
    const created = await createStaticPayment('mismatch');
    const res = await verificationService.verifyObservedAbaResponse({
      paymentId: created.id,
      browserSessionId: created.browser_session_id,
      responseUrl: `${ORIGIN}/api/transaction/status`,
      httpStatus: 200,
      rawBody: JSON.stringify({
        verified: true,
        data: { payment_status: 'PAID', amount: '1.00', currency: 'USD' },
        status: { code: '00', tran_id: `ABA-MIS-${randomUUID().slice(0, 8)}` },
      }),
      observedAt: new Date().toISOString(),
    });
    expect(res.paymentStatus).toBe(PaymentStatus.REVIEW_REQUIRED);
    expect(res.verificationStatus).toBe(PaymentVerificationStatus.MISMATCH);
    expect(res.reason).toBe('AMOUNT_MISMATCH');
  });
});
