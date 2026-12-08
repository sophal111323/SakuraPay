import { PrismaService } from '../../common/prisma/prisma.module';
import { RedisService } from '../../common/redis/redis.module';
import { HealthService } from './health.module';

describe('HealthService', () => {
  const createMockServices = (overrides?: {
    db?: 'up' | 'down';
    redis?: 'up' | 'down';
    queues?: 'up' | 'down';
  }) => {
    const prisma = {
      checkHealth: jest.fn().mockResolvedValue({
        status: overrides?.db ?? 'up',
        latencyMs: 1.2,
      }),
    } as unknown as PrismaService;

    const redis = {
      checkRedisHealth: jest.fn().mockResolvedValue({
        status: overrides?.redis ?? 'up',
        latencyMs: 0.5,
      }),
      checkQueuesHealth: jest.fn().mockResolvedValue({
        status: overrides?.queues ?? 'up',
        latencyMs: 0.8,
      }),
    } as unknown as RedisService;

    return { prisma, redis, service: new HealthService(prisma, redis) };
  };

  it('reports alive status on liveness check', () => {
    const { service } = createMockServices();
    const live = service.getLiveness();
    expect(live.status).toBe('alive');
    expect(live.service).toBe('sakurapay-api');
  });

  it('reports healthy when Postgres, Redis, and BullMQ queues are all up', async () => {
    const { service } = createMockServices();
    const readiness = await service.getReadiness();
    expect(readiness.status).toBe('healthy');
    expect(readiness.dependencies.database.status).toBe('up');
    expect(readiness.dependencies.redis.status).toBe('up');
    expect(readiness.dependencies.queues.status).toBe('up');
  });

  it('reports degraded when any backing dependency is down', async () => {
    const { service } = createMockServices({ redis: 'down' });
    const readiness = await service.getReadiness();
    expect(readiness.status).toBe('degraded');
    expect(readiness.dependencies.redis.status).toBe('down');
  });
});
