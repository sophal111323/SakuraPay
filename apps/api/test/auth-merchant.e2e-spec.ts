import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AdminRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureNestApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.module';
import { PasswordService } from '../src/common/security/password.service';
import { SessionService } from '../src/modules/auth/session.service';

describe('Phase 3 Auth, RBAC, Merchant Lifecycle & API Keys (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let passwordService: PasswordService;
  let sessionService: SessionService;

  const runId = randomUUID().slice(0, 8);
  const merchantAEmail = `owner-a-${runId}@mekong.kh`;
  const merchantBEmail = `owner-b-${runId}@angkor.kh`;
  const viewerAEmail = `viewer-a-${runId}@mekong.kh`;
  const adminEmail = `compliance-${runId}@sakurapay.kh`;
  const strongPassword = 'Sakura#Merchant2026!';
  const adminPassword = 'Sakura#AdminGov2026!';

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
    sessionService = app.get(SessionService);

    // Seed an isolated AdminUser for governance tests
    const adminHash = await passwordService.hashPassword(adminPassword);
    await prisma.adminUser.create({
      data: {
        email: adminEmail,
        fullName: 'Compliance Officer',
        passwordHash: adminHash,
        role: AdminRole.SUPER_ADMIN,
      },
    });
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('registers merchants in PENDING state, rejects weak passwords & duplicates, and enforces login checks', async () => {
    // Weak password rejected
    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Weak User',
        businessName: 'Weak Co',
        email: `weak-${runId}@mekong.kh`,
        password: 'short',
      })
      .expect(400);

    // Register Merchant A
    const regA = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Sokha Chan',
        businessName: 'Mekong Digital Store',
        email: merchantAEmail,
        phone: '+85512345678',
        password: strongPassword,
      })
      .expect(201);

    expect(regA.body.success).toBe(true);
    expect(regA.body.data.merchant.status).toBe('PENDING');
    expect(regA.body.data.merchant.role).toBe('OWNER');
    expect(regA.body.data.tokens.accessToken).toBeDefined();

    // Duplicate email rejected with 409 CONFLICT
    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Duplicate',
        businessName: 'Dup Co',
        email: merchantAEmail,
        password: strongPassword,
      })
      .expect(409);

    // Wrong password & unknown email both return uniform 401
    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/login')
      .send({ email: merchantAEmail, password: 'WrongPassword#123' })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/login')
      .send({ email: `nobody-${runId}@mekong.kh`, password: strongPassword })
      .expect(401);
  });

  it('rotates refresh tokens, detects refresh-token replay attacks, and revokes access token JTI immediately on logout', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/login')
      .send({ email: merchantAEmail, password: strongPassword })
      .expect(200);

    const firstAccess = loginRes.body.data.tokens.accessToken as string;
    const firstRefresh = loginRes.body.data.tokens.refreshToken as string;

    // Rotate once -> succeeds
    const rotatedRes = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/refresh')
      .send({ refreshToken: firstRefresh })
      .expect(200);

    const secondRefresh = rotatedRes.body.data.refreshToken as string;
    expect(secondRefresh).not.toBe(firstRefresh);

    // Replaying firstRefresh MUST revoke the entire session & return 401
    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/refresh')
      .send({ refreshToken: firstRefresh })
      .expect(401);

    // Even secondRefresh is now invalidated because session was compromised!
    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/refresh')
      .send({ refreshToken: secondRefresh })
      .expect(401);

    // Fresh login -> test instant JTI revocation on logout
    const freshLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/login')
      .send({ email: merchantAEmail, password: strongPassword })
      .expect(200);

    const activeJwt = freshLogin.body.data.tokens.accessToken as string;

    await request(app.getHttpServer())
      .get('/api/v1/auth/merchant/me')
      .set('Authorization', `Bearer ${activeJwt}`)
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/logout')
      .set('Authorization', `Bearer ${activeJwt}`)
      .expect(200);

    // Same unexpired JWT must now be rejected immediately
    await request(app.getHttpServer())
      .get('/api/v1/auth/merchant/me')
      .set('Authorization', `Bearer ${activeJwt}`)
      .expect(401);

    void firstAccess;
  });

  it('supports single-use password reset and revokes prior sessions', async () => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: merchantAEmail },
    });
    const resetToken = await sessionService.createPasswordResetToken(user.id);
    const updatedPassword = 'Sakura#ResetPass2026!';

    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/reset-password')
      .send({ token: resetToken, newPassword: updatedPassword })
      .expect(200);

    // Single-use token cannot be reused
    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/reset-password')
      .send({ token: resetToken, newPassword: strongPassword })
      .expect(400);

    // Restore original password for subsequent tests
    const restoreToken = await sessionService.createPasswordResetToken(user.id);
    await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/reset-password')
      .send({ token: restoreToken, newPassword: strongPassword })
      .expect(200);
  });

  it('enforces Merchant vs Admin realm isolation, RBAC roles, Merchant approval states, API keys, and cross-tenant IDOR protection', async () => {
    // Register Merchant B for cross-tenant isolation verification
    const regB = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/register')
      .send({
        fullName: 'Bora Sok',
        businessName: 'Angkor Game Top-Up',
        email: merchantBEmail,
        password: strongPassword,
      })
      .expect(201);
    const tokenB = regB.body.data.tokens.accessToken as string;

    // Login Merchant A Owner
    const loginA = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/login')
      .send({ email: merchantAEmail, password: strongPassword })
      .expect(200);
    const tokenA = loginA.body.data.tokens.accessToken as string;
    const merchantAId = loginA.body.data.merchant.id as string;

    // Login Admin
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/admin/auth/login')
      .send({ email: adminEmail, password: adminPassword })
      .expect(200);
    const adminToken = adminLogin.body.data.tokens.accessToken as string;

    // 1. Cross-realm JWT isolation
    await request(app.getHttpServer())
      .get('/api/v1/admin/merchants')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/auth/merchant/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(401);

    // 2. PENDING Merchant A can create TEST API key, but LIVE API key is blocked (403)
    const testKeyRes = await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Sandbox Key', environment: 'TEST' })
      .expect(201);

    expect(testKeyRes.body.data.plainTextKey).toMatch(/^sk_test_/);

    await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Blocked Live Key', environment: 'LIVE' })
      .expect(403);

    // 3. Admin approves Merchant A (PENDING -> ACTIVE) and logs AuditLog
    const approveRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/merchants/${merchantAId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ACTIVE', reason: 'Verified Cambodia business registration' })
      .expect(200);
    expect(approveRes.body.data.status).toBe('ACTIVE');

    // 4. ACTIVE Merchant A can now generate LIVE API key
    const liveKeyRes = await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Production Server Key', environment: 'LIVE' })
      .expect(201);

    const liveKeyId = liveKeyRes.body.data.id as string;
    const rawLiveKey = liveKeyRes.body.data.plainTextKey as string;
    expect(rawLiveKey).toMatch(/^sk_live_/);

    // 5. List keys NEVER exposes plainTextKey or keyHash
    const listKeysRes = await request(app.getHttpServer())
      .get('/api/v1/api-keys')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    const serializedList = JSON.stringify(listKeysRes.body);
    expect(serializedList).not.toContain(rawLiveKey);
    expect(serializedList).not.toContain('keyHash');
    expect(serializedList).toContain('••••');

    // 6. Programmable endpoints authenticate via raw API key & update lastUsedAt
    const profileViaApiKey = await request(app.getHttpServer())
      .get('/api/v1/merchant/profile')
      .set('Authorization', `Bearer ${rawLiveKey}`)
      .expect(200);
    expect(profileViaApiKey.body.data.id).toBe(merchantAId);

    await request(app.getHttpServer())
      .get('/api/v1/merchant/settings')
      .set('X-API-Key', rawLiveKey)
      .expect(200);

    const updatedKeyRecord = await prisma.apiKey.findUniqueOrThrow({
      where: { id: liveKeyId },
    });
    expect(updatedKeyRecord.lastUsedAt).not.toBeNull();

    // 7. RBAC: VIEWER member can read profile/keys, blocked (403) from mutating
    await request(app.getHttpServer())
      .post('/api/v1/merchant/members')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        email: viewerAEmail,
        fullName: 'Read Only Viewer',
        password: strongPassword,
        role: 'VIEWER',
      })
      .expect(201);

    const viewerLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/merchant/login')
      .send({ email: viewerAEmail, password: strongPassword })
      .expect(200);
    const viewerToken = viewerLogin.body.data.tokens.accessToken as string;

    await request(app.getHttpServer())
      .get('/api/v1/api-keys')
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ name: 'Unauthorized Key', environment: 'TEST' })
      .expect(403);

    await request(app.getHttpServer())
      .patch('/api/v1/merchant/profile')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ businessName: 'Unauthorized Rename' })
      .expect(403);

    // 8. Cross-Tenant Isolation (IDOR): Merchant B cannot rotate or delete Merchant A's key
    await request(app.getHttpServer())
      .post(`/api/v1/api-keys/${liveKeyId}/rotate`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/api/v1/api-keys/${liveKeyId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    // 9. Key Rotation by Merchant A atomically revokes old key and activates new key
    const rotateRes = await request(app.getHttpServer())
      .post(`/api/v1/api-keys/${liveKeyId}/rotate`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    const rotatedKeyId = rotateRes.body.data.id as string;
    const rotatedRawKey = rotateRes.body.data.plainTextKey as string;

    await request(app.getHttpServer())
      .get('/api/v1/merchant/profile')
      .set('Authorization', `Bearer ${rawLiveKey}`)
      .expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/merchant/profile')
      .set('Authorization', `Bearer ${rotatedRawKey}`)
      .expect(200);

    // 10. Revoking key immediately blocks access
    await request(app.getHttpServer())
      .delete(`/api/v1/api-keys/${rotatedKeyId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/merchant/profile')
      .set('Authorization', `Bearer ${rotatedRawKey}`)
      .expect(401);

    // 11. Suspending Merchant A blocks even active TEST keys immediately
    const rawTestKey = testKeyRes.body.data.plainTextKey as string;
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/merchants/${merchantAId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED', reason: 'Risk hold test' })
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/merchant/profile')
      .set('Authorization', `Bearer ${rawTestKey}`)
      .expect(403);
  });
});
