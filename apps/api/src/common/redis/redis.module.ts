import {
  Global,
  Injectable,
  Logger,
  Module,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type DependencyHealthCheck,
  SAKURAPAY_QUEUES,
} from '@sakurapay/shared';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import type { AppEnv } from '../../config/env.schema';

const PAYMENT_EVENTS_CHANNEL = 'sakurapay:payment-events';

export interface PaymentRealtimeEvent {
  readonly paymentId: string;
  readonly publicPaymentId?: string;
  readonly merchantId: string;
  readonly status?: string;
  readonly verificationStatus?: string;
  readonly monitoringStatus?: string;
  readonly timestamp: string;
}

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis;
  private subscriber?: Redis;
  private subscriberPromise?: Promise<Redis>;
  private readonly eventListeners = new Set<(event: PaymentRealtimeEvent) => void>();
  private readonly queues: Map<string, Queue> = new Map();
  private readonly redisUrl: string;

  constructor(private readonly configService: ConfigService<AppEnv, true>) {
    this.redisUrl = this.configService.get('REDIS_URL', { infer: true });
    this.client = new Redis(this.redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      lazyConnect: true,
    });

    this.client.on('error', (err) => {
      this.logger.warn(`Redis client warning: ${err.message}`);
    });
  }

  async onModuleInit(): Promise<void> {
    await this.client.connect();
    this.logger.log('Connected to Redis server');

    for (const queueName of Object.values(SAKURAPAY_QUEUES)) {
      const queue = new Queue(queueName, {
        connection: this.createBullConnectionOptions(),
        defaultJobOptions: {
          removeOnComplete: { count: 1000 },
          removeOnFail: { count: 5000 },
        },
      });
      this.queues.set(queueName, queue);
    }
    this.logger.log(
      `Registered ${this.queues.size} BullMQ foundational queues`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    for (const queue of this.queues.values()) {
      await queue.close();
    }
    this.queues.clear();

    if (this.subscriber && this.subscriber.status !== 'end') {
      await this.subscriber.quit().catch(() => undefined);
    }
    this.eventListeners.clear();

    if (this.client.status !== 'end') {
      await this.client.quit();
    }
    this.logger.log('Closed Redis and BullMQ connections');
  }

  async publishPaymentEvent(event: PaymentRealtimeEvent): Promise<void> {
    if (this.client.status !== 'ready') return;
    try {
      await this.client.publish(PAYMENT_EVENTS_CHANNEL, JSON.stringify(event));
    } catch (err) {
      this.logger.warn(
        `Failed to publish payment realtime event: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  onPaymentEvent(listener: (event: PaymentRealtimeEvent) => void): () => void {
    this.eventListeners.add(listener);
    void this.ensureSubscriber().catch(() => undefined);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  private async ensureSubscriber(): Promise<Redis> {
    if (this.subscriber && this.subscriber.status === 'ready') {
      return this.subscriber;
    }
    if (!this.subscriberPromise) {
      this.subscriberPromise = (async () => {
        const sub = new Redis(this.redisUrl, {
          maxRetriesPerRequest: null,
          enableReadyCheck: true,
          lazyConnect: true,
        });
        sub.on('error', (err) => {
          this.logger.warn(`Redis subscriber warning: ${err.message}`);
        });
        sub.on('message', (_channel, message) => {
          try {
            const parsed = JSON.parse(message) as PaymentRealtimeEvent;
            for (const listener of this.eventListeners) {
              try {
                listener(parsed);
              } catch {
                // Isolate listener failures
              }
            }
          } catch {
            // Ignore malformed messages
          }
        });
        await sub.connect();
        await sub.subscribe(PAYMENT_EVENTS_CHANNEL);
        this.subscriber = sub;
        return sub;
      })().catch((err) => {
        this.subscriberPromise = undefined;
        throw err;
      });
    }
    return this.subscriberPromise;
  }

  getClient(): Redis {
    return this.client;
  }

  getQueue(name: string): Queue | undefined {
    return this.queues.get(name);
  }

  createBullConnectionOptions(): {
    host: string;
    port: number;
    password?: string;
    username?: string;
    db?: number;
    tls?: Record<string, unknown>;
    maxRetriesPerRequest: null;
  } {
    const parsed = new URL(this.redisUrl);
    const dbSegment = parsed.pathname.replace('/', '');
    const db = dbSegment ? Number.parseInt(dbSegment, 10) : 0;

    return {
      host: parsed.hostname,
      port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
      ...(parsed.username
        ? { username: decodeURIComponent(parsed.username) }
        : {}),
      ...(parsed.password
        ? { password: decodeURIComponent(parsed.password) }
        : {}),
      ...(Number.isFinite(db) ? { db } : {}),
      ...(parsed.protocol === 'rediss:' ? { tls: {} } : {}),
      maxRetriesPerRequest: null,
    };
  }

  async checkRedisHealth(): Promise<DependencyHealthCheck> {
    const start = performance.now();
    try {
      const pong = await this.client.ping();
      if (pong !== 'PONG') {
        return {
          status: 'down',
          latencyMs: Math.round((performance.now() - start) * 100) / 100,
          message: 'Unexpected Redis PING response',
        };
      }
      return {
        status: 'up',
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
      };
    } catch {
      return {
        status: 'down',
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        message: 'Redis connectivity check failed',
      };
    }
  }

  async checkQueuesHealth(): Promise<DependencyHealthCheck> {
    const start = performance.now();
    try {
      await Promise.all(
        Array.from(this.queues.values()).map((q) => q.getJobCounts('waiting')),
      );
      return {
        status: 'up',
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
      };
    } catch {
      return {
        status: 'down',
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        message: 'BullMQ queue health check failed',
      };
    }
  }
}

@Global()
@Module({
  providers: [RedisService],
  exports: [RedisService],
})
export class RedisModule {}
