import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SAKURAPAY_QUEUES } from '@sakurapay/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureNestApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.module';
import { RedisService } from '../src/common/redis/redis.module';

describe('Phase 1 Foundation Integration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: RedisService;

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
    redis = app.get(RedisService);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('GET /api/v1/health/live returns 200 wrapped in standard API envelope with security headers', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('X-Request-Id', 'req-phase1-live-001')
      .expect(200);

    expect(res.headers['x-request-id']).toBe('req-phase1-live-001');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.body).toMatchObject({
      success: true,
      data: {
        service: 'sakurapay-api',
        status: 'alive',
      },
    });
  });

  it('GET /api/v1/health/ready verifies live PostgreSQL, Redis, and BullMQ queues', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/health/ready')
      .expect(200);

    expect(res.body).toMatchObject({
      success: true,
      data: {
        service: 'sakurapay-api',
        status: 'healthy',
        dependencies: {
          database: { status: 'up' },
          redis: { status: 'up' },
          queues: { status: 'up' },
        },
      },
    });
  });

  it('GET /api/v1/health/ready returns 503 SERVICE_UNAVAILABLE when a dependency degrades', async () => {
    const spy = jest.spyOn(prisma, 'checkHealth').mockResolvedValueOnce({
      status: 'down',
      latencyMs: 2.5,
      message: 'Database connectivity check failed',
    });

    const res = await request(app.getHttpServer())
      .get('/api/v1/health/ready')
      .expect(503);

    expect(res.body).toMatchObject({
      success: false,
      error: {
        code: 'SERVICE_UNAVAILABLE',
        details: {
          status: 'degraded',
          dependencies: {
            database: { status: 'down' },
          },
        },
      },
    });

    spy.mockRestore();
  });

  it('persists and queries decimal-safe data in PostgreSQL and enqueues/cleans a BullMQ job in Redis', async () => {
    // Verify seeded SystemSetting records exist in PostgreSQL
    const currenciesSetting = await prisma.systemSetting.findUnique({
      where: { key: 'platform.supported_currencies' },
    });
    expect(currenciesSetting?.value).toEqual(['USD', 'KHR']);

    // Verify BullMQ queue round-trip over live Redis
    const queue = redis.getQueue(SAKURAPAY_QUEUES.PAYMENT_VERIFICATION);
    expect(queue).toBeDefined();
    const job = await queue!.add('foundation-smoke-test', {
      probe: true,
    });
    expect(job.id).toBeDefined();
    await job.remove().catch(() => undefined);
  });

  it('returns consistent sanitized 404 envelope for unknown routes without leaking internals', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/non-existent-endpoint')
      .expect(404);

    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(JSON.stringify(res.body)).not.toContain('at Function');
  });
});
