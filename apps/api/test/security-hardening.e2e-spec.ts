import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureNestApp } from '../src/bootstrap';

describe('Phase 11 Security Hardening: Rate Limits, CORS, Payload Caps, DTO Whitelisting & Race Guards (e2e)', () => {
  let app: INestApplication;
  const runId = randomUUID().slice(0, 8);
  const password = 'Sakura#SecurityTest2026!';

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
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('enforces Helmet CSP, X-Content-Type-Options, and strict CORS allowlist', async () => {
    const allowedRes = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('Origin', 'http://localhost:3000')
      .expect(200);

    expect(allowedRes.headers['access-control-allow-origin']).toBe(
      'http://localhost:3000',
    );
    expect(allowedRes.headers['x-content-type-options']).toBe('nosniff');
    expect(allowedRes.headers['content-security-policy']).toContain(
      "frame-ancestors 'none'",
    );

    // Untrusted origin must NOT receive Access-Control-Allow-Origin
    const blockedRes = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('Origin', 'https://evil-phishing.example')
      .expect(500);
    expect(blockedRes.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects oversized JSON payloads (> 256kb) and non-whitelisted DTO properties', async () => {
    const oversizedPayload = {
      email: 'attacker@example.com',
      password: 'x'.repeat(300 * 1024),
    };

    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/login')
      .send(oversizedPayload)
      .expect(413);

    // Non-whitelisted property injection attempt (e.g. status: 'ACTIVE' on registration)
    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Inject Attempt',
        businessName: 'Inject Co',
        email: `inject-${runId}@mekong.kh`,
        password,
        status: 'ACTIVE',
        role: 'OWNER',
      })
      .expect(400);
  });

  it('prevents duplicate payments under concurrent identical Idempotency-Key requests', async () => {
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Race Tester',
        businessName: 'Concurrency Co',
        email: `race-${runId}@mekong.kh`,
        password,
      })
      .expect(201);
    const jwt = reg.body.data.tokens.accessToken as string;

    await request(app.getHttpServer())
      .put('/api/v1/merchant/mock-provider')
      .set('Authorization', `Bearer ${jwt}`)
      .send({
        signingSecret: `mock_whsec_race_${runId}_2026`,
        isEnabled: true,
      })
      .expect(200);

    const idemKey = `concurrent-idem-${runId}`;
    const body = {
      amount: 10.0,
      currency: 'USD',
      reference_id: `RACE-ORD-${runId}`,
      provider: 'MOCK',
    };

    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${jwt}`)
        .set('Idempotency-Key', idemKey)
        .send(body),
      request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${jwt}`)
        .set('Idempotency-Key', idemKey)
        .send(body),
    ]);

    const statuses = [r1.status, r2.status].sort();
    // Either one acquired (201) and one got in-flight lock (409) OR one finished and the second replayed (201, 201)
    expect([
      [201, 201].toString(),
      [201, 409].toString(),
    ]).toContain(statuses.toString());

    const listRes = await request(app.getHttpServer())
      .get('/api/v1/payments?environment=TEST')
      .set('Authorization', `Bearer ${jwt}`)
      .expect(200);
    expect(listRes.body.data.items).toHaveLength(1);
  });

  it('enforces per-route rate limiting (429 Too Many Requests) on forgot-password', async () => {
    // forgot-password is throttled to 5 requests per 60s
    let hit429 = false;
    for (let i = 0; i < 8; i++) {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/merchant/forgot-password')
        .send({ email: `ratelimit-${i}-${runId}@mekong.kh` });
      if (res.status === 429) {
        hit429 = true;
        expect(res.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
        break;
      }
    }
    expect(hit429).toBe(true);
  });
});
