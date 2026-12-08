import { Injectable, Logger } from '@nestjs/common';
import { SAKURAPAY_QUEUES } from '@sakurapay/shared';
import { createHash } from 'node:crypto';
import { RedisService } from '../../common/redis/redis.module';
import {
  BROWSER_MONITOR_JOB_NAMES,
  type CleanupBrowserSessionJobData,
  type DispatchPaymentWebhookJobData,
  type PrewarmAbaLinkJobData,
  type ProcessAbaResponseJobData,
  type ReconcilePaymentJobData,
  type StartPaymentMonitorJobData,
} from './monitoring.types';

const DEFAULT_ATTEMPTS = 3;
const DEFAULT_BACKOFF_MS = 2000;

@Injectable()
export class MonitoringQueueService {
  private readonly logger = new Logger(MonitoringQueueService.name);

  constructor(private readonly redis: RedisService) {}

  async enqueueStartPaymentMonitor(
    data: StartPaymentMonitorJobData,
  ): Promise<{ enqueued: boolean; jobId: string }> {
    const jobId = `monitor-${data.paymentId}-${data.browserSessionId}`;
    const queue = this.redis.getQueue(SAKURAPAY_QUEUES.BROWSER_MONITORING);
    if (!queue) {
      this.logger.warn({
        event: 'browser_monitoring_queue_unavailable',
        paymentId: data.paymentId,
        browserSessionId: data.browserSessionId,
      });
      return { enqueued: false, jobId };
    }

    await queue.add(BROWSER_MONITOR_JOB_NAMES.START_PAYMENT_MONITOR, data, {
      jobId,
      attempts: DEFAULT_ATTEMPTS,
      backoff: { type: 'exponential', delay: DEFAULT_BACKOFF_MS },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 2000 },
    });
    return { enqueued: true, jobId };
  }

  async enqueueProcessAbaResponse(
    data: ProcessAbaResponseJobData,
  ): Promise<{ enqueued: boolean; jobId: string }> {
    const hash =
      data.responseHash ??
      createHash('sha256')
        .update(
          `${data.browserSessionId}:${data.responseUrl}:${data.httpStatus}:${data.rawBody}`,
        )
        .digest('hex')
        .slice(0, 24);
    const jobId = `aba-resp-${data.browserSessionId}-${hash}`;
    const queue = this.redis.getQueue(SAKURAPAY_QUEUES.BROWSER_MONITORING);
    if (!queue) {
      return { enqueued: false, jobId };
    }

    await queue.add(
      BROWSER_MONITOR_JOB_NAMES.PROCESS_ABA_RESPONSE,
      { ...data, responseHash: hash },
      {
        jobId,
        attempts: 5,
        backoff: { type: 'exponential', delay: 1500 },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 2000 },
      },
    );
    return { enqueued: true, jobId };
  }

  async enqueueReconcilePayment(
    data: ReconcilePaymentJobData,
    delayMs = 5000,
  ): Promise<{ enqueued: boolean; jobId: string }> {
    const jobId = `reconcile-${data.paymentId}`;
    const queue = this.redis.getQueue(SAKURAPAY_QUEUES.BROWSER_MONITORING);
    if (!queue) {
      return { enqueued: false, jobId };
    }

    await queue.add(BROWSER_MONITOR_JOB_NAMES.RECONCILE_PAYMENT, data, {
      jobId,
      delay: delayMs,
      attempts: DEFAULT_ATTEMPTS,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 2000 },
    });
    return { enqueued: true, jobId };
  }

  async enqueueCleanupBrowserSession(
    data: CleanupBrowserSessionJobData,
  ): Promise<{ enqueued: boolean; jobId: string }> {
    const jobId = `cleanup-${data.browserSessionId}`;
    const queue = this.redis.getQueue(SAKURAPAY_QUEUES.BROWSER_MONITORING);
    if (!queue) {
      return { enqueued: false, jobId };
    }

    await queue.add(BROWSER_MONITOR_JOB_NAMES.CLEANUP_BROWSER_SESSION, data, {
      jobId,
      attempts: DEFAULT_ATTEMPTS,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 2000 },
    });
    return { enqueued: true, jobId };
  }

  async enqueueDispatchPaymentWebhook(
    data: DispatchPaymentWebhookJobData,
  ): Promise<{ enqueued: boolean; jobId: string }> {
    const jobId = `dispatch-wh-${data.paymentEventId}`;
    const queue = this.redis.getQueue(SAKURAPAY_QUEUES.BROWSER_MONITORING);
    if (!queue) {
      return { enqueued: false, jobId };
    }

    await queue.add(BROWSER_MONITOR_JOB_NAMES.DISPATCH_PAYMENT_WEBHOOK, data, {
      jobId,
      attempts: 5,
      backoff: { type: 'exponential', delay: DEFAULT_BACKOFF_MS },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 2000 },
    });
    return { enqueued: true, jobId };
  }

  async enqueuePrewarmAbaLink(linkUrl: string): Promise<void> {
    const queue = this.redis.getQueue(SAKURAPAY_QUEUES.BROWSER_MONITORING);
    if (!queue) return;
    const hash = createHash('sha256').update(linkUrl).digest('hex').slice(0, 16);
    await queue.add(
      BROWSER_MONITOR_JOB_NAMES.PREWARM_ABA_LINK,
      { linkUrl } satisfies PrewarmAbaLinkJobData,
      {
        jobId: `prewarm-${hash}`,
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  }

  async moveToDeadLetter(params: {
    originalJobId?: string;
    jobName: string;
    payload: Record<string, unknown>;
    errorMessage: string;
    attemptsMade: number;
  }): Promise<void> {
    const dlq = this.redis.getQueue(SAKURAPAY_QUEUES.BROWSER_MONITORING_DLQ);
    if (!dlq) return;
    await dlq.add(
      'DEAD_LETTER',
      {
        ...params,
        failedAt: new Date().toISOString(),
      },
      {
        removeOnComplete: false,
        removeOnFail: false,
      },
    );
  }

  async getTelemetry() {
    const queue = this.redis.getQueue(SAKURAPAY_QUEUES.BROWSER_MONITORING);
    const dlq = this.redis.getQueue(SAKURAPAY_QUEUES.BROWSER_MONITORING_DLQ);
    if (!queue || !dlq) {
      return {
        available: false,
        browserMonitoring: null,
        deadLetter: null,
      };
    }

    const [mainCounts, dlqCounts] = await Promise.all([
      queue.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed'),
      dlq.getJobCounts('waiting', 'completed', 'failed'),
    ]);

    return {
      available: true,
      browserMonitoring: mainCounts,
      deadLetter: dlqCounts,
    };
  }
}
