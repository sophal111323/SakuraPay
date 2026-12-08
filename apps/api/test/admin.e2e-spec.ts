import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AdminRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureNestApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.module';
import { PasswordService } from '../src/common/security/password.service';

describe('Phase 10 Admin Governance, RBAC, Redaction & Payment Immutability (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let passwordService: PasswordService;

  const runId = randomUUID().slice(0, 8);
  const superAdminEmail = `super-adm-${runId}@sakurapay.kh`;
  const auditorAdminEmail = `auditor-adm-${runId}@sakurapay.kh`;
  const merchantEmail = `adm-target-${runId}@mekong.kh`;
  const password = 'Sakura#AdminGov2026!';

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

    const hash = await passwordService.hashPassword(password);
    await prisma.adminUser.createMany({
      data: [
        {
          email: superAdminEmail,
          fullName: 'Super Admin',
          passwordHash: hash,
          role: AdminRole.SUPER_ADMIN,
        },
        {
          email: auditorAdminEmail,
          fullName: 'Read-Only Auditor',
          passwordHash: hash,
          role: AdminRole.AUDITOR,
        },
      ],
    });
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('allows audited monitoring & governance, redacts all merchant secrets, enforces AUDITOR RBAC, and prevents admin payment tampering', async () => {
    // Create merchant + ABA config + API key + TEST payment
    const regRes = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Sokha Chan',
        businessName: 'Mekong Monitored Co',
        email: merchantEmail,
        password,
      })
      .expect(201);
    const merchantJwt = regRes.body.data.tokens.accessToken as string;
    const merchantId = regRes.body.data.merchant.id as string;

    await request(app.getHttpServer())
      .put('/api/v1/merchant/aba-settings')
      .set('Authorization', `Bearer ${merchantJwt}`)
      .send({
        environment: 'TEST',
        merchantLinkUrl: 'https://link.payway.com.kh/ABAPAYsecret998877',
      })
      .expect(200);

    await request(app.getHttpServer())
      .put('/api/v1/merchant/mock-provider')
      .set('Authorization', `Bearer ${merchantJwt}`)
      .send({ signingSecret: 'mock_whsec_admin_monitor_test_2026' })
      .expect(200);

    const keyRes = await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${merchantJwt}`)
      .send({ name: 'Monitored Key', environment: 'TEST' })
      .expect(201);
    const keyId = keyRes.body.data.id as string;
    const rawKey = keyRes.body.data.plainTextKey as string;

    const payRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${rawKey}`)
      .send({
        amount: 18.5,
        currency: 'USD',
        reference_id: `ADM-PAY-${runId}`,
        provider: 'MOCK',
      })
      .expect(201);
    const paymentPublicId = payRes.body.data.payment_id as string;

    // Login SUPER_ADMIN & AUDITOR
    const superLogin = await request(app.getHttpServer())
      .post('/api/v1/admin/auth/login')
      .send({ email: superAdminEmail, password })
      .expect(200);
    const superJwt = superLogin.body.data.tokens.accessToken as string;

    const auditorLogin = await request(app.getHttpServer())
      .post('/api/v1/admin/auth/login')
      .send({ email: auditorAdminEmail, password })
      .expect(200);
    const auditorJwt = auditorLogin.body.data.tokens.accessToken as string;

    // 1. Overview & Health & Logs work for AUDITOR
    await request(app.getHttpServer())
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${auditorJwt}`)
      .expect(200);

    const healthRes = await request(app.getHttpServer())
      .get('/api/v1/admin/health')
      .set('Authorization', `Bearer ${auditorJwt}`)
      .expect(200);
    expect(healthRes.body.data.readiness.status).toBe('healthy');

    // 2. Deep merchant inspection redacts raw ABA token, encryptedConfig, and keyHash
    const deepRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/merchants/${merchantId}/details`)
      .set('Authorization', `Bearer ${superJwt}`)
      .expect(200);
    const serializedDeep = JSON.stringify(deepRes.body);
    expect(serializedDeep).not.toContain('ABAPAYsecret998877');
    expect(serializedDeep).not.toContain('encryptedConfig');
    expect(serializedDeep).not.toContain('keyHash');
    expect(serializedDeep).not.toContain(rawKey);

    // 3. Payment inspection works read-only, while mutating payment amount or status is impossible (404)
    const adminPayDetail = await request(app.getHttpServer())
      .get(`/api/v1/admin/payments/${paymentPublicId}`)
      .set('Authorization', `Bearer ${superJwt}`)
      .expect(200);
    expect(adminPayDetail.body.data.payment.amount_decimal).toBe('18.50');

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/payments/${paymentPublicId}`)
      .set('Authorization', `Bearer ${superJwt}`)
      .send({ amount: 0.01, status: 'PAID' })
      .expect(404);

    // 4. AUDITOR is blocked (403) from privileged write actions
    await request(app.getHttpServer())
      .post(`/api/v1/admin/api-keys/${keyId}/revoke`)
      .set('Authorization', `Bearer ${auditorJwt}`)
      .send({ reason: 'Unauthorized attempt' })
      .expect(403);

    await request(app.getHttpServer())
      .put('/api/v1/admin/system-settings')
      .set('Authorization', `Bearer ${auditorJwt}`)
      .send({ key: 'platform.payment_default_ttl_seconds', value: 600 })
      .expect(403);

    // 5. SUPER_ADMIN revokes merchant key & updates system setting -> both recorded in AuditLog
    await request(app.getHttpServer())
      .post(`/api/v1/admin/api-keys/${keyId}/revoke`)
      .set('Authorization', `Bearer ${superJwt}`)
      .send({ reason: 'Security rotation drill' })
      .expect(200);

    await request(app.getHttpServer())
      .put('/api/v1/admin/system-settings')
      .set('Authorization', `Bearer ${superJwt}`)
      .send({ key: 'platform.payment_default_ttl_seconds', value: 900 })
      .expect(200);

    const auditsRes = await request(app.getHttpServer())
      .get('/api/v1/admin/audit-logs?actorType=ADMIN_USER')
      .set('Authorization', `Bearer ${superJwt}`)
      .expect(200);
    const actions = auditsRes.body.data.map((a: { action: string }) => a.action);
    expect(actions).toContain('admin.api_key.revoked');
    expect(actions).toContain('admin.system_setting.updated');
  });
});
