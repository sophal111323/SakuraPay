import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { AuditActorType, WebhookDeliveryStatus } from '@prisma/client';
import { SAKURAPAY_QUEUES } from '@sakurapay/shared';
import { type Job, Worker } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.module';
import { RedisService } from '../../common/redis/redis.module';
import { EncryptionService } from '../../common/security/encryption.service';
import { AuditService } from '../audit/audit.module';
import {
  buildWebhookSignatureHeader,
  SUPPORTED_WEBHOOK_EVENTS,
} from './webhook-signer.util';
import { WebhooksService } from './webhooks.service';

export interface WebhookDeliveryJobData {
  readonly webhookDeliveryId: string;
}

const OUTBOX_POLL_INTERVAL_MS = 1000;
const WEBHOOK_WORKER_CONCURRENCY = 5;
const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_BACKOFF_DELAY_MS = 2000;

const DISPATCHABLE_EVENT_SET = new Set<string>(SUPPORTED_WEBHOOK_EVENTS);

@Injectable()
export class WebhookWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookWorkerService.name);
  private deliveryWorker?: Worker<WebhookDeliveryJobData>;
  private outboxInterval?: NodeJS.Timeout;
  private isFlushing = false;
  private isShuttingDown = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly encryption: EncryptionService,
    private readonly webhooksService: WebhooksService,
    private readonly auditService: AuditService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.deliveryWorker = new Worker<WebhookDeliveryJobData>(
      SAKURAPAY_QUEUES.WEBHOOK_DELIVERY,
      async (job: Job<WebhookDeliveryJobData>) => {
        if (!job.data?.webhookDeliveryId) {
          return { skipped: true };
        }
        return this.processDeliveryJob(job);
      },
      {
        connection: this.redis.createBullConnectionOptions(),
        concurrency: WEBHOOK_WORKER_CONCURRENCY,
      },
    );

    this.deliveryWorker.on('failed', (job, err) => {
      void this.handleDeliveryJobFailure(job, err);
    });

    this.outboxInterval = setInterval(() => {
      void this.flushPendingOutbox().catch((err) => {
        if (!this.isShuttingDown) {
          this.logger.warn(
            `Outbox poll warning: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      });
    }, OUTBOX_POLL_INTERVAL_MS);
    this.outboxInterval.unref();

    this.logger.log(
      `Started Transactional Outbox relay & ${SAKURAPAY_QUEUES.WEBHOOK_DELIVERY} worker`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    this.isShuttingDown = true;
    if (this.outboxInterval) {
      clearInterval(this.outboxInterval);
    }
    if (this.deliveryWorker) {
      await this.deliveryWorker.close();
    }
  }

  async flushPendingOutbox(options?: {
    maxAttempts?: number;
    backoffDelayMs?: number;
  }): Promise<number> {
    if (this.isFlushing || this.isShuttingDown) return 0;
    this.isFlushing = true;

    try {
      const queue = this.redis.getQueue(SAKURAPAY_QUEUES.WEBHOOK_DELIVERY);
      if (!queue) return 0;

      const preparedDeliveries = await this.prisma.$transaction(async (tx) => {
        const claimedIds = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id
          FROM payment_events
          WHERE outbox_published_at IS NULL
          ORDER BY created_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 50
        `;
        if (claimedIds.length === 0) {
          return [] as Array<{ deliveryId: string; paymentEventId: string }>;
        }

        const pendingEvents = await tx.paymentEvent.findMany({
          where: { id: { in: claimedIds.map((row) => row.id) } },
          include: {
            payment: {
              select: {
                environment: true,
                apiKey: {
                  select: { webhookEndpointId: true },
                },
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        });

        const dispatchJobs: Array<{ deliveryId: string; paymentEventId: string }> =
          [];
        const claimedEventIds = pendingEvents.map((ev) => ev.id);

        for (const event of pendingEvents) {
          if (!DISPATCHABLE_EVENT_SET.has(event.eventType)) {
            continue;
          }

          const keyWebhookId = event.payment.apiKey?.webhookEndpointId ?? null;
          const endpoints = await tx.webhookEndpoint.findMany({
            where: {
              merchantId: event.merchantId,
              environment: event.payment.environment,
              isActive: true,
              deletedAt: null,
              OR: [
                { isKeyScoped: false },
                ...(keyWebhookId ? [{ id: keyWebhookId }] : []),
              ],
            },
          });

          const matchingEndpoints = endpoints.flatMap((endpoint) => {
            const subscriptions = Array.isArray(endpoint.subscribedEvents)
              ? endpoint.subscribedEvents
              : [];
            if (
              subscriptions.includes('*') ||
              subscriptions.includes(event.eventType)
            ) {
              return [{ endpoint, eventType: event.eventType }];
            }
            if (
              event.eventType === 'payment.completed' &&
              subscriptions.includes('payment.paid')
            ) {
              return [{ endpoint, eventType: 'payment.paid' }];
            }
            if (
              event.eventType === 'payment.paid' &&
              subscriptions.includes('payment.completed')
            ) {
              return [{ endpoint, eventType: 'payment.completed' }];
            }
            return [];
          });

          for (const { endpoint, eventType } of matchingEndpoints) {
            const delivery = await tx.webhookDelivery.upsert({
              where: {
                webhookEndpointId_paymentEventId: {
                  webhookEndpointId: endpoint.id,
                  paymentEventId: event.id,
                },
              },
              update: {},
              create: {
                webhookEndpointId: endpoint.id,
                paymentEventId: event.id,
                merchantId: event.merchantId,
                eventType,
                deliveryEventId: `evt_${randomUUID().replace(/-/g, '')}`,
                status: WebhookDeliveryStatus.PENDING,
              },
            });
            if (delivery.status === WebhookDeliveryStatus.PENDING) {
              dispatchJobs.push({
                deliveryId: delivery.id,
                paymentEventId: event.id,
              });
            }
          }
        }

        await tx.paymentEvent.updateMany({
          where: { id: { in: claimedEventIds }, outboxPublishedAt: null },
          data: { outboxPublishedAt: new Date() },
        });

        return dispatchJobs;
      });

      let enqueuedDeliveries = 0;
      const failedEventIds = new Set<string>();
      for (const item of preparedDeliveries) {
        try {
          await queue.add(
            'deliver-merchant-webhook',
            { webhookDeliveryId: item.deliveryId },
            {
              jobId: `whdel-${item.deliveryId}`,
              attempts: options?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
              backoff: {
                type: 'exponential',
                delay: options?.backoffDelayMs ?? DEFAULT_BACKOFF_DELAY_MS,
              },
            },
          );
          enqueuedDeliveries += 1;
        } catch {
          failedEventIds.add(item.paymentEventId);
        }
      }

      if (failedEventIds.size > 0) {
        await this.prisma.paymentEvent.updateMany({
          where: { id: { in: [...failedEventIds] } },
          data: { outboxPublishedAt: null },
        });
      }

      return enqueuedDeliveries;
    } finally {
      this.isFlushing = false;
    }
  }

  async getWebhookQueueTelemetry() {
    const deliveryQueue = this.redis.getQueue(
      SAKURAPAY_QUEUES.WEBHOOK_DELIVERY,
    );
    const dlqQueue = this.redis.getQueue(SAKURAPAY_QUEUES.WEBHOOK_DLQ);

    const [deliveryCounts, dlqCounts] = await Promise.all([
      deliveryQueue?.getJobCounts(
        'waiting',
        'active',
        'completed',
        'failed',
        'delayed',
      ) ?? {},
      dlqQueue?.getJobCounts('waiting', 'completed', 'failed') ?? {},
    ]);

    return {
      workerConcurrency: WEBHOOK_WORKER_CONCURRENCY,
      queues: {
        webhookDelivery: deliveryCounts,
        webhookDeadLetter: dlqCounts,
      },
    };
  }

  private async processDeliveryJob(job: Job<WebhookDeliveryJobData>) {
    const delivery = await this.prisma.webhookDelivery.findUnique({
      where: { id: job.data.webhookDeliveryId },
      include: {
        webhookEndpoint: true,
        paymentEvent: true,
      },
    });

    if (!delivery || delivery.status === WebhookDeliveryStatus.DELIVERED || delivery.status === WebhookDeliveryStatus.DEAD_LETTER) {
      return { delivered: true, alreadyDelivered: true };
    }

    if (
      !delivery.webhookEndpoint.isActive ||
      delivery.webhookEndpoint.deletedAt !== null
    ) {
      await this.prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: WebhookDeliveryStatus.DEAD_LETTER,
          responseExcerpt: 'Endpoint deactivated or deleted before delivery',
        },
      });
      return { delivered: false, deactivated: true };
    }

    const signingSecret = this.encryption.decryptText(
      delivery.webhookEndpoint.encryptedSecret,
    );
    const hasActivePrevious =
      Boolean(delivery.webhookEndpoint.previousEncryptedSecret) &&
      Boolean(delivery.webhookEndpoint.previousSecretExpiresAt) &&
      delivery.webhookEndpoint.previousSecretExpiresAt!.getTime() > Date.now();
    const previousSigningSecret = hasActivePrevious
      ? this.encryption.decryptText(
          delivery.webhookEndpoint.previousEncryptedSecret!,
        )
      : null;
    const timestampUnix = Math.floor(Date.now() / 1000);

    const eventType = delivery.eventType ?? delivery.paymentEvent.eventType;
    const envelopePayload = {
      id: delivery.deliveryEventId,
      type: eventType,
      created_at: delivery.paymentEvent.createdAt.toISOString(),
      data: delivery.paymentEvent.payload,
    };

    const rawBody = JSON.stringify(envelopePayload);
    const signatureHeader = buildWebhookSignatureHeader(
      signingSecret,
      timestampUnix,
      rawBody,
      previousSigningSecret,
    );

    const attemptNumber = job.attemptsMade + 1;
    const maxAttempts = job.opts.attempts ?? DEFAULT_MAX_ATTEMPTS;

    const dispatch = await this.webhooksService.dispatchSignedHttpPost({
      url: delivery.webhookEndpoint.url,
      eventType,
      deliveryEventId: delivery.deliveryEventId,
      timestampUnix,
      signatureHeader,
      rawBody,
    });

    if (dispatch.ok) {
      await this.prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          attemptCount: attemptNumber,
          httpStatus: dispatch.httpStatus,
          responseExcerpt: dispatch.responseExcerpt,
          status: WebhookDeliveryStatus.DELIVERED,
          deliveredAt: new Date(),
          nextRetryAt: null,
        },
      });
      return { delivered: true, httpStatus: dispatch.httpStatus };
    }

    const isFinalAttempt = attemptNumber >= maxAttempts;
    const backoffDelay =
      typeof job.opts.backoff === 'object' && job.opts.backoff.delay
        ? job.opts.backoff.delay * Math.pow(2, attemptNumber - 1)
        : DEFAULT_BACKOFF_DELAY_MS;

    await this.prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        attemptCount: attemptNumber,
        httpStatus: dispatch.httpStatus,
        responseExcerpt: dispatch.responseExcerpt,
        status: isFinalAttempt
          ? WebhookDeliveryStatus.DEAD_LETTER
          : WebhookDeliveryStatus.RETRYING,
        nextRetryAt: isFinalAttempt
          ? null
          : new Date(Date.now() + backoffDelay),
      },
    });

    throw new Error(
      `Webhook endpoint returned ${dispatch.httpStatus ?? 'NETWORK_ERROR'}`,
    );
  }

  private async handleDeliveryJobFailure(
    job: Job<WebhookDeliveryJobData> | undefined,
    err: Error,
  ): Promise<void> {
    if (!job || this.isShuttingDown) return;
    const maxAttempts = job.opts.attempts ?? DEFAULT_MAX_ATTEMPTS;
    if (job.attemptsMade < maxAttempts) return;

    const dlq = this.redis.getQueue(SAKURAPAY_QUEUES.WEBHOOK_DLQ);
    if (dlq) {
      await dlq.add('dead-letter-webhook', {
        originalJobId: job.id,
        webhookDeliveryId: job.data.webhookDeliveryId,
        attemptsMade: job.attemptsMade,
        failedReason: err.message,
        failedAt: new Date().toISOString(),
      });
    }

    await this.auditService
      .record({
        actorType: AuditActorType.SYSTEM,
        action: 'worker.webhook.dead_letter',
        entityType: 'WebhookDelivery',
        entityId: job.data.webhookDeliveryId,
        metadata: {
          jobId: job.id ?? null,
          attemptsMade: job.attemptsMade,
          error: err.message,
        },
      })
      .catch(() => undefined);
  }
}
