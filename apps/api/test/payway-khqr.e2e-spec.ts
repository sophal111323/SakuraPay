import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { type AddressInfo } from 'node:net';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureNestApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.module';
import { VerificationService } from '../src/modules/verification/verification.service';
import { verifySakuraPayWebhookSignature } from '../src/modules/webhooks/webhook-signer.util';

// Public KHQR Guideline sample from PayWay, with fresh test timestamps and CRC.
const specimen =
  '00020101021230510016abaakhppxxx@abaa01151250212145328460208ABA Bank52045987';

function documentedQr(currency: 'USD' | 'KHR', amount: string): string {
  const now = Date.now();
  const data = specimen + (currency === 'USD' ? '5303840' : '5303116') +
    '54' + String(amount.length).padStart(2, '0') + amount +
    '5802KH5925OLD ME 25 CHAR WINNER IP26010Phnom Penh62570115MC-REF-KH-1500068340010PAYWAY@ABA0208104514230604A227' +
    '99340013' + now + '0113' + (now + 180000) + '6304';
  let checksum = 0xffff;
  for (const byte of Buffer.from(data)) {
    checksum ^= byte << 8;
    for (let i = 0; i < 8; i += 1) {
      checksum = ((checksum << 1) ^ ((checksum & 0x8000) ? 0x1021 : 0)) & 0xffff;
    }
  }
  return data + checksum.toString(16).toUpperCase().padStart(4, '0');
}

describe('ABA PayWay adapter with local provider contract fixtures', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const outletId = 'sandbox-outlet-fixture';
  const key = 'only-for-the-local-contract-fixture';
  const fallbackFetch = globalThis.fetch.bind(globalThis);
  const charges = new Map<string, { amount: number; currency: 'USD' | 'KHR' }>();
  const approvals = new Map<string, { amount: number; reference: string }>();
  const deliveries: { raw: string; signature: string }[] = [];
  let corruptNextQr = false;
  let mismatchedCloseReference = false;
  const receiver = createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => { raw += chunk; });
    req.on('end', () => {
      deliveries.push({ raw, signature: String(req.headers['x-sakurapay-signature']) });
      res.end('received');
    });
  });

  beforeAll(async () => {
    await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false, bufferLogs: true });
    configureNestApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname !== 'checkout-sandbox.payway.com.kh') {
        if (url.hostname === 'checkout.payway.com.kh') throw new Error('Live PayWay request during test');
        return fallbackFetch(input, init);
      }
      const body = JSON.parse(String(init?.body)) as {
        req_time: string; merchant_id: string; tran_id: string; amount: number;
        purchase_type: string; payment_option: string; currency: 'USD' | 'KHR';
        lifetime: number; qr_image_template: string; hash: string;
      };
      const creating = url.pathname.endsWith('/generate-qr');
      const fields = [body.req_time, body.merchant_id, body.tran_id];
      if (creating) fields.push(String(body.amount), body.purchase_type, body.payment_option,
        body.currency, String(body.lifetime), body.qr_image_template);
      const signature = createHmac('sha512', key).update(fields.join('')).digest('base64');
      if (body.merchant_id !== outletId || signature !== body.hash) {
        return Response.json({ status: { code: 'INVALID_FIXTURE_SIGNATURE' } });
      }
      if (creating) {
        charges.set(body.tran_id, { amount: body.amount, currency: body.currency });
        const qr = documentedQr(body.currency, String(body.amount));
        const qrString = corruptNextQr ? qr.slice(0, -4) + 'XXXX' : qr;
        corruptNextQr = false;
        return Response.json({ qrString, amount: body.amount, currency: body.currency, status: { code: '0' } });
      }
      if (url.pathname.endsWith('/close-transaction')) {
        return Response.json({ status: { code: '00', tran_id: mismatchedCloseReference ? 'wrong-reference' : body.tran_id } });
      }
      if (!url.pathname.endsWith('/check-transaction-2')) throw new Error('Unexpected PayWay path');
      const approved = approvals.get(body.tran_id);
      return Response.json({
        status: { code: '00', tran_id: approved?.reference ?? body.tran_id },
        data: {
          payment_status: approved ? 'APPROVED' : 'PENDING',
          payment_status_code: approved ? 0 : 1,
          payment_amount: approved?.amount,
          payment_currency: charges.get(body.tran_id)?.currency,
        },
      });
    });
  });

  afterAll(async () => {
    if (app) await app.close();
    jest.restoreAllMocks();
    await new Promise<void>((resolve) => receiver.close(() => resolve()));
  });

  it('creates dynamic QR, rejects mismatched approval evidence, and delivers one signed paid webhook', async () => {
    const run = randomUUID().slice(0, 8);
    const register = async (suffix: string) => {
      const result = await request(app.getHttpServer()).post('/api/v1/auth/merchant/register').send({
        fullName: 'PayWay Fixture',
        businessName: 'PayWay Contract Shop ' + suffix,
        email: run + suffix + '@example.com',
        password: 'Sakura#ContractFixture2026',
      }).expect(201);
      return 'Bearer ' + result.body.data.tokens.accessToken;
    };
    const merchant = await register('merchant');
    const outsider = await register('outsider');
    const setup = await request(app.getHttpServer()).put('/api/v1/merchant/payway-settings')
      .set('Authorization', merchant)
      .send({ environment: 'TEST', paywayMerchantId: outletId, paywayApiKey: key }).expect(200);
    expect(JSON.stringify(setup.body)).not.toContain(key);
    expect(setup.body.data.verificationCapability).toBe('API_POLL');

    await request(app.getHttpServer()).get('/api/v1/merchant/payway-settings')
      .set('Authorization', outsider).expect(200).expect(({ body }) => expect(body.data).toEqual([]));
    await request(app.getHttpServer()).put('/api/v1/merchant/payway-settings')
      .set('Authorization', merchant)
      .send({ environment: 'TEST', paywayMerchantId: 'other-outlet', paywayApiKey: key }).expect(409);

    const readOnly = await request(app.getHttpServer()).post('/api/v1/api-keys')
      .set('Authorization', merchant).send({ name: 'Read only', environment: 'TEST', scopes: ['payments:read'] }).expect(201);
    await request(app.getHttpServer()).post('/api/v1/payments')
      .set('Authorization', 'Bearer ' + readOnly.body.data.plainTextKey)
      .send({ amount: 5, currency: 'USD', reference_id: run + 'forbidden' }).expect(403);

    const endpoint = await request(app.getHttpServer()).post('/api/v1/webhooks')
      .set('Authorization', merchant)
      .send({ url: 'http://127.0.0.1:' + (receiver.address() as AddressInfo).port, subscribed_events: ['payment.paid'] })
      .expect(201);

    const create = async (reference: string, amount: number, currency: 'USD' | 'KHR') => {
      const result = await request(app.getHttpServer()).post('/api/v1/payments')
        .set('Authorization', merchant).send({ amount, currency, reference_id: run + reference }).expect(201);
      return result.body.data as { id: string; status: string; provider_reference: string; payment_id: string; qr_string: string };
    };
    const concurrentReference = run + '-concurrent';
    const submit = () => request(app.getHttpServer()).post('/api/v1/payments')
      .set('Authorization', merchant).set('Idempotency-Key', concurrentReference)
      .send({ amount: 5, currency: 'USD', reference_id: concurrentReference });
    const concurrent = await Promise.all([submit(), submit()]);
    expect(concurrent.some((response) => response.status === 201)).toBe(true);
    expect(concurrent.every((response) => [201, 409].includes(response.status))).toBe(true);
    const replay = await submit().expect(201);
    expect(await prisma.payment.count({ where: { referenceId: concurrentReference } })).toBe(1);
    expect(replay.body.data.id).toBe(concurrent.find((response) => response.status === 201)?.body.data.id);

    const cancelled = await create('cancelled', 5, 'USD');
    const cancel = () => request(app.getHttpServer()).post('/api/v1/payments/' + cancelled.payment_id + '/cancel')
      .set('Authorization', merchant);
    mismatchedCloseReference = true;
    await cancel().expect(409);
    mismatchedCloseReference = false;
    await cancel().expect(200).expect(({ body }) => expect(body.data.status).toBe('CANCELLED'));

    const primary = await create('principal', 5, 'USD');
    const mismatch = await create('mismatch', 1500, 'KHR');
    const late = await create('late', 8, 'USD');
    expect(mismatch.qr_string).toContain('530311654041500');
    corruptNextQr = true;
    expect((await create('corrupt', 12, 'USD')).status).toBe('FAILED');
    expect(primary.status).toBe('PENDING');
    expect(primary.qr_string).toContain('530384054015');
    await request(app.getHttpServer()).get('/api/v1/payments/' + primary.payment_id)
      .set('Authorization', outsider).expect(404);

    const verifier = app.get(VerificationService);
    approvals.set(primary.provider_reference, { amount: 5, reference: 'wrong-reference' });
    expect((await verifier.runAuthorizedStatusCheck(primary.id)).checked).toBe(false);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: primary.id } })).status).toBe('PENDING');
    expect(deliveries).toHaveLength(0);

    approvals.set(mismatch.provider_reference, { amount: 1400, reference: mismatch.provider_reference });
    expect((await verifier.runAuthorizedStatusCheck(mismatch.id)).status).toBe('REVIEW_REQUIRED');
    await prisma.payment.update({ where: { id: late.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    approvals.set(late.provider_reference, { amount: 8, reference: late.provider_reference });
    expect((await verifier.runAuthorizedStatusCheck(late.id)).status).toBe('REVIEW_REQUIRED');
    expect(deliveries).toHaveLength(0);

    approvals.set(primary.provider_reference, { amount: 5, reference: primary.provider_reference });
    for (let i = 0; i < 60 && deliveries.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const paid = await prisma.payment.findUniqueOrThrow({ where: { id: primary.id } });
    expect(paid.status).toBe('PAID');
    expect(paid.paidAt).toBeInstanceOf(Date);
    expect((await verifier.runAuthorizedStatusCheck(primary.id)).checked).toBe(false);
    expect(await prisma.paymentVerification.count({ where: { paymentId: primary.id } })).toBe(1);
    expect(deliveries).toHaveLength(1);
    const [delivery] = deliveries;
    if (!delivery) throw new Error('Settlement webhook not delivered');
    expect(JSON.parse(delivery.raw)).toMatchObject({
      type: 'payment.paid',
      data: { payment_id: primary.payment_id, status: 'PAID', paid_at: paid.paidAt?.toISOString() },
    });
    expect(verifySakuraPayWebhookSignature({
      rawBody: delivery.raw, signatureHeader: delivery.signature, signingSecret: endpoint.body.data.signingSecret,
    })).toBe(true);
  });
});
