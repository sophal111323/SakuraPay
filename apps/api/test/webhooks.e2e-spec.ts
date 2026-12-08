import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AdminRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureNestApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.module';
import { PasswordService } from '../src/common/security/password.service';
import { verifySakuraPayWebhookSignature } from '../src/modules/webhooks/webhook-signer.util';
import { WebhookWorkerService } from '../src/modules/webhooks/webhook.worker';

interface CapturedWebhookRequest {
  readonly eventType: string;
  readonly deliveryId: string;
  readonly signatureHeader: string;
  readonly rawBody: string;
}

describe('Phase 7 Webhook Engine, Outbox, HMAC-SHA256, SSRF & Retries (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let passwordService: PasswordService;
  let webhookWorker: WebhookWorkerService;
  let receiverServer: Server;
  let receiverBaseUrl = '';
  let shouldFailReceiver = false;
  const capturedWebhooks: CapturedWebhookRequest[] = [];

  const runId = randomUUID().slice(0, 8);
  const merchantAEmail = `wh-a-${runId}@mekong.kh`;
  const merchantBEmail = `wh-b-${runId}@angkor.kh`;
  const adminEmail = `wh-admin-${runId}@sakurapay.kh`;
  const password = 'Sakura#Merchant2026!';

  beforeAll(async () => {
    receiverServer = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        if (shouldFailReceiver) {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end('Upstream merchant server failure');
          return;
        }
        capturedWebhooks.push({
          eventType: String(req.headers['x-sakurapay-event'] ?? ''),
          deliveryId: String(req.headers['x-sakurapay-delivery-id'] ?? ''),
          signatureHeader: String(req.headers['x-sakurapay-signature'] ?? ''),
          rawBody,
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ received: true }));
      });
    });

    await new Promise<void>((resolve) => {
      receiverServer.listen(0, '127.0.0.1', () => resolve());
    });
    const port = (receiverServer.address() as AddressInfo).port;
    receiverBaseUrl = `http://127.0.0.1:${port}`;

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
    webhookWorker = app.get(WebhookWorkerService);

    await prisma.adminUser.create({
      data: {
        email: adminEmail,
        fullName: 'Webhook Admin',
        passwordHash: await passwordService.hashPassword(password),
        role: AdminRole.SUPER_ADMIN,
      },
    });
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    await new Promise<void>((resolve) => receiverServer.close(() => resolve()));
  });

  it('blocks SSRF URLs, encrypts & rotates secrets, delivers signed Outbox events only after verified state changes, retries failures to DLQ, and isolates tenants', async () => {
    // 1. Register Merchant A & Merchant B
    const regA = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Sokha Chan',
        businessName: 'Mekong Webhooks Co',
        email: merchantAEmail,
        password,
      })
      .expect(201);
    const jwtA = regA.body.data.tokens.accessToken as string;

    const regB = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Dara Vann',
        businessName: 'Angkor Webhooks Co',
        email: merchantBEmail,
        password,
      })
      .expect(201);
    const jwtB = regB.body.data.tokens.accessToken as string;

    await request(app.getHttpServer())
      .put('/api/v1/merchant/mock-provider')
      .set('Authorization', `Bearer ${jwtA}`)
      .send({
        signingSecret: `mock_whsec_${runId}_sandbox_secret`,
        isEnabled: true,
      })
      .expect(200);

    const apiKeyRes = await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${jwtA}`)
      .send({ name: 'Webhook Test Key', environment: 'TEST' })
      .expect(201);
    const apiKeyA = apiKeyRes.body.data.plainTextKey as string;

    // 2. SSRF Protection: block metadata IP, RFC1918, localhost, and DB port
    const ssrfTargets = [
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.15/webhook',
      'http://localhost:6379/webhook',
      'http://127.0.0.1:5433/webhook',
      'ftp://merchant.example/webhook',
    ];
    for (const badUrl of ssrfTargets) {
      const badRes = await request(app.getHttpServer())
        .post('/api/v1/webhooks')
        .set('Authorization', `Bearer ${apiKeyA}`)
        .send({ url: badUrl })
        .expect(400);
      expect(badRes.body.error.code).toBe('SSRF_TARGET_BLOCKED');
    }

    // 3. Register valid webhook endpoint -> signingSecret returned ONCE & encrypted at rest
    const createEpRes = await request(app.getHttpServer())
      .post('/api/v1/webhooks')
      .set('Authorization', `Bearer ${apiKeyA}`)
      .send({
        url: `${receiverBaseUrl}/sakurapay-events`,
        subscribed_events: [
          'payment.created',
          'payment.pending',
          'payment.completed',
        ],
      })
      .expect(201);

    const endpointId = createEpRes.body.data.id as string;
    const initialSecret = createEpRes.body.data.signingSecret as string;
    expect(initialSecret.startsWith('whsec_')).toBe(true);

    // List endpoints MUST NOT expose signingSecret or encryptedSecret
    const listEpRes = await request(app.getHttpServer())
      .get('/api/v1/webhooks')
      .set('Authorization', `Bearer ${apiKeyA}`)
      .expect(200);
    expect(JSON.stringify(listEpRes.body)).not.toContain(initialSecret);
    expect(JSON.stringify(listEpRes.body)).not.toContain('encryptedSecret');

    const rawEndpointRow = await prisma.webhookEndpoint.findUniqueOrThrow({
      where: { id: endpointId },
    });
    expect(rawEndpointRow.encryptedSecret.startsWith('v1:')).toBe(true);

    // 4. Developer test ping tool delivers signed webhook.test & verifies HMAC
    const pingRes = await request(app.getHttpServer())
      .post(`/api/v1/webhooks/${endpointId}/test`)
      .set('Authorization', `Bearer ${jwtA}`)
      .expect(200);
    expect(pingRes.body.data.ok).toBe(true);
    expect(pingRes.body.data.httpStatus).toBe(200);

    const testCapture = capturedWebhooks.find(
      (c) => c.eventType === 'webhook.test',
    );
    expect(testCapture).toBeDefined();
    expect(
      verifySakuraPayWebhookSignature({
        rawBody: testCapture!.rawBody,
        signatureHeader: testCapture!.signatureHeader,
        signingSecret: initialSecret,
      }),
    ).toBe(true);

    // 5. Rotate signing secret -> new secret active & verified
    const rotateRes = await request(app.getHttpServer())
      .post(`/api/v1/webhooks/${endpointId}/rotate-secret`)
      .set('Authorization', `Bearer ${jwtA}`)
      .expect(200);
    const rotatedSecret = rotateRes.body.data.signingSecret as string;
    expect(rotatedSecret).not.toBe(initialSecret);
    expect(rotateRes.body.data.secretVersion).toBe(2);

    // 6. Create PENDING payment -> Outbox dispatches payment.created & payment.pending ONLY (never payment.completed!)
    capturedWebhooks.length = 0;
    const payRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyA}`)
      .send({
        amount: 9.99,
        currency: 'USD',
        reference_id: `WH-ORD-${runId}-1`,
        provider: 'MOCK',
      })
      .expect(201);
    const paymentId = payRes.body.data.payment_id as string;

    await webhookWorker.flushPendingOutbox({
      maxAttempts: 3,
      backoffDelayMs: 50,
    });

    for (let i = 0; i < 20; i++) {
      if (capturedWebhooks.length >= 2) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const pendingEventsReceived = capturedWebhooks.map((c) => c.eventType);
    expect(pendingEventsReceived).toContain('payment.created');
    expect(pendingEventsReceived).toContain('payment.pending');
    expect(pendingEventsReceived).not.toContain('payment.completed');

    // Verify rotated HMAC-SHA256 signature on delivered payment.pending webhook
    const pendingCapture = capturedWebhooks.find(
      (c) => c.eventType === 'payment.pending',
    )!;
    expect(
      verifySakuraPayWebhookSignature({
        rawBody: pendingCapture.rawBody,
        signatureHeader: pendingCapture.signatureHeader,
        signingSecret: rotatedSecret,
      }),
    ).toBe(true);

    // 7. Complete payment via verified callback -> Outbox dispatches payment.completed!
    await request(app.getHttpServer())
      .post('/api/v1/merchant/mock-provider/simulate-callback')
      .set('Authorization', `Bearer ${jwtA}`)
      .send({ paymentId, status: 'PAID' })
      .expect(200);

    await webhookWorker.flushPendingOutbox({
      maxAttempts: 3,
      backoffDelayMs: 50,
    });

    for (let i = 0; i < 20; i++) {
      if (capturedWebhooks.some((c) => c.eventType === 'payment.completed')) {
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    const completedCapture = capturedWebhooks.find(
      (c) => c.eventType === 'payment.completed',
    );
    expect(completedCapture).toBeDefined();
    expect(
      verifySakuraPayWebhookSignature({
        rawBody: completedCapture!.rawBody,
        signatureHeader: completedCapture!.signatureHeader,
        signingSecret: rotatedSecret,
      }),
    ).toBe(true);

    // Delivery history logs show DELIVERED
    const deliveriesRes = await request(app.getHttpServer())
      .get(`/api/v1/webhooks/${endpointId}/deliveries`)
      .set('Authorization', `Bearer ${apiKeyA}`)
      .expect(200);
    expect(
      deliveriesRes.body.data.some(
        (d: { status: string }) => d.status === 'DELIVERED',
      ),
    ).toBe(true);

    // 8. Retry exhaustion -> DEAD_LETTER status & webhook-dead-letter queue
    shouldFailReceiver = true;
    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyA}`)
      .send({
        amount: 4.0,
        currency: 'USD',
        reference_id: `WH-FAIL-${runId}`,
        provider: 'MOCK',
      })
      .expect(201);

    await webhookWorker.flushPendingOutbox({
      maxAttempts: 2,
      backoffDelayMs: 50,
    });

    let sawDeadLetter = false;
    for (let i = 0; i < 25; i++) {
      await new Promise((r) => setTimeout(r, 120));
      const logs = await request(app.getHttpServer())
        .get('/api/v1/webhooks/deliveries?status=DEAD_LETTER')
        .set('Authorization', `Bearer ${apiKeyA}`)
        .expect(200);
      if (logs.body.data.length > 0) {
        sawDeadLetter = true;
        break;
      }
    }
    expect(sawDeadLetter).toBe(true);
    shouldFailReceiver = false;

    // 9. Cross-Tenant Isolation & Soft Delete
    await request(app.getHttpServer())
      .delete(`/api/v1/webhooks/${endpointId}`)
      .set('Authorization', `Bearer ${jwtB}`)
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/api/v1/webhooks/${endpointId}`)
      .set('Authorization', `Bearer ${apiKeyA}`)
      .expect(200);

    const afterDeleteList = await request(app.getHttpServer())
      .get('/api/v1/webhooks')
      .set('Authorization', `Bearer ${apiKeyA}`)
      .expect(200);
    expect(afterDeleteList.body.data).toHaveLength(0);
  });
});
