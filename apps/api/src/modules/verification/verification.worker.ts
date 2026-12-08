import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { AuditActorType, PaymentProviderType, PaymentStatus, type Payment } from '@prisma/client';
import { SAKURAPAY_QUEUES } from '@sakurapay/shared';
import { type Job, Worker } from 'bullmq';
import { PrismaService } from '../../common/prisma/prisma.module';
import { RedisService } from '../../common/redis/redis.module';
import { AuditService } from '../audit/audit.module';
import { PaymentsService } from '../payments/payments.service';
import { VerificationService } from './verification.service';

export interface VerificationJobData {
  readonly paymentId: string;
  readonly simulateTransientError?: boolean;
}

export interface ExpiryJobData {
  readonly paymentId: string;
}

const JOB_TIMEOUT_MS = 15_000;
const WORKER_CONCURRENCY = 5;
const PAYWAY_SCAN_INTERVAL_MS = 2000;
const PAYWAY_POLL_MS = 5000;
const PAYWAY_RECONCILE_MS = 60_000;
const PAYWAY_RECONCILIATION_WINDOW_MS = 24 * 60 * 60 * 1000;

export async function withJobTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

@Injectable()
export class VerificationWorkerService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(VerificationWorkerService.name);
  private verificationWorker?: Worker<VerificationJobData>;
  private expiryWorker?: Worker<ExpiryJobData>;
  private isShuttingDown = false;
  private paywayTimer?: NodeJS.Timeout;
  private paywayScan?: Promise<void>;

  constructor(
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
    private readonly verificationService: VerificationService,
    private readonly paymentsService: PaymentsService,
    private readonly auditService: AuditService,
  ) {}

  async onModuleInit(): Promise<void> {
    const conn = this.redis.createBullConnectionOptions();

    this.verificationWorker = new Worker<VerificationJobData>(
      SAKURAPAY_QUEUES.PAYMENT_VERIFICATION,
      async (job: Job<VerificationJobData>) => {
        if (!job.data?.paymentId) {
          return { checked: false, reason: 'Probe job completed' };
        }
        if (job.data.simulateTransientError) {
          throw new Error('Simulated transient upstream verification timeout');
        }
        return withJobTimeout(
          this.verificationService.runAuthorizedStatusCheck(job.data.paymentId),
          JOB_TIMEOUT_MS,
          `VerificationJob(${job.id})`,
        );
      },
      {
        connection: conn,
        concurrency: WORKER_CONCURRENCY,
      },
    );

    this.verificationWorker.on('failed', (job, err) => {
      void this.handleVerificationJobFailure(job, err);
    });

    this.expiryWorker = new Worker<ExpiryJobData>(
      SAKURAPAY_QUEUES.PAYMENT_EXPIRY,
      async (job: Job<ExpiryJobData>) => {
        return withJobTimeout(
          this.processExpiryJob(job.data.paymentId),
          JOB_TIMEOUT_MS,
          `ExpiryJob(${job.id})`,
        );
      },
      {
        connection: conn,
        concurrency: WORKER_CONCURRENCY,
      },
    );

    this.expiryWorker.on('failed', (job, err) => {
      this.logger.error(
        `Expiry job ${job?.id ?? 'unknown'} failed for payment ${job?.data?.paymentId ?? 'unknown'}: ${err.message}`,
      );
    });

    this.paywayTimer = setInterval(() => {
      if (this.paywayScan || this.isShuttingDown) return;
      this.paywayScan = this.pollDuePayWayPayments()
        .catch(() => this.logger.error('Unable to scan due PayWay payments'))
        .finally(() => { this.paywayScan = undefined; });
    }, PAYWAY_SCAN_INTERVAL_MS);
    this.paywayTimer.unref();

    this.logger.log(
      `Started BullMQ workers (${SAKURAPAY_QUEUES.PAYMENT_VERIFICATION}, ${SAKURAPAY_QUEUES.PAYMENT_EXPIRY}) with concurrency=${WORKER_CONCURRENCY}`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    this.isShuttingDown = true;
    clearInterval(this.paywayTimer);
    await this.paywayScan;
    if (this.verificationWorker) {
      await this.verificationWorker.close();
    }
    if (this.expiryWorker) {
      await this.expiryWorker.close();
    }
  }

  async enqueueAuthorizedVerificationCheck(
    data: VerificationJobData,
    options?: { attempts?: number; backoffDelayMs?: number },
  ): Promise<string> {
    const queue = this.redis.getQueue(SAKURAPAY_QUEUES.PAYMENT_VERIFICATION);
    if (!queue) {
      throw new Error('Payment verification queue is not initialized');
    }

    const job = await queue.add('verify-payment-status', data, {
      attempts: options?.attempts ?? 4,
      backoff: {
        type: 'exponential',
        delay: options?.backoffDelayMs ?? 1000,
      },
    });
    return job.id!;
  }

  async getQueueTelemetry() {
    const verificationQueue = this.redis.getQueue(
      SAKURAPAY_QUEUES.PAYMENT_VERIFICATION,
    );
    const dlqQueue = this.redis.getQueue(SAKURAPAY_QUEUES.VERIFICATION_DLQ);
    const expiryQueue = this.redis.getQueue(SAKURAPAY_QUEUES.PAYMENT_EXPIRY);

    const [verificationCounts, dlqCounts, expiryCounts] = await Promise.all([
      verificationQueue?.getJobCounts(
        'waiting',
        'active',
        'completed',
        'failed',
        'delayed',
      ) ?? {},
      dlqQueue?.getJobCounts('waiting', 'completed', 'failed') ?? {},
      expiryQueue?.getJobCounts('waiting', 'active', 'delayed', 'failed') ?? {},
    ]);

    return {
      workerConcurrency: WORKER_CONCURRENCY,
      jobTimeoutMs: JOB_TIMEOUT_MS,
      queues: {
        paymentVerification: verificationCounts,
        verificationDeadLetter: dlqCounts,
        paymentExpiry: expiryCounts,
      },
    };
  }

  private async pollDuePayWayPayments(): Promise<void> {
    const now = new Date();
    const due = await this.prisma.payment.findMany({
      where: {
        provider: PaymentProviderType.ABA_OFFICIAL_API,
        nextVerificationAt: { lte: now },
      },
      orderBy: { nextVerificationAt: 'asc' },
      take: WORKER_CONCURRENCY,
    });
    await Promise.all(due.map((payment) => this.pollPayWayPayment(payment, now)));
  }

  private async pollPayWayPayment(payment: Payment, now: Date): Promise<void> {
    const { id, status, expiresAt, nextVerificationAt } = payment;
    const eligible = status === PaymentStatus.CREATING || status === PaymentStatus.PENDING ||
      ((status === PaymentStatus.EXPIRED || status === PaymentStatus.CANCELLED) &&
        expiresAt !== null &&
        now.getTime() - expiresAt.getTime() < PAYWAY_RECONCILIATION_WINDOW_MS);
    const lease = new Date(now.getTime() + JOB_TIMEOUT_MS + 5000);
    const claim = await this.prisma.payment.updateMany({
      where: { id, status, nextVerificationAt },
      data: { nextVerificationAt: eligible ? lease : null },
    });
    if (!eligible || claim.count !== 1) return;

    if (status === PaymentStatus.PENDING) {
      await this.paymentsService.expireOverduePaymentIfNeeded(payment);
    }
    let interval = status === PaymentStatus.PENDING ? PAYWAY_POLL_MS : PAYWAY_RECONCILE_MS;
    let continuePolling = true;
    try {
      if (status === PaymentStatus.CREATING) {
        await this.paymentsService.transitionPaymentState({
          paymentId: id,
          toStatus: PaymentStatus.FAILED,
          reason: 'PayWay checkout creation did not finish',
        });
        continuePolling = false;
        return;
      }
      const result = await this.verificationService.runAuthorizedStatusCheck(id);
      if (!result.checked) {
        this.logger.warn('PayWay status unavailable for ' + payment.publicId + '. ' + result.reason);
        interval = Math.max(interval, 15_000);
      }
      continuePolling = !result.approvalObserved &&
        result.status !== PaymentStatus.FAILED &&
        result.status !== PaymentStatus.PAID &&
        result.status !== PaymentStatus.REVIEW_REQUIRED;
    } catch {
      this.logger.warn('PayWay verification will retry for ' + payment.publicId);
      interval = Math.max(interval, 15_000);
    } finally {
      await this.prisma.payment.updateMany({
        where: { id, nextVerificationAt: lease },
        data: { nextVerificationAt: continuePolling ? new Date(Date.now() + interval) : null },
      });
    }
  }

  private async processExpiryJob(
    paymentId: string,
  ): Promise<{ expired: boolean }> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
    });
    if (!payment || payment.status !== PaymentStatus.PENDING) {
      return { expired: false };
    }
    const refreshed =
      await this.paymentsService.expireOverduePaymentIfNeeded(payment);
    return { expired: refreshed.status === PaymentStatus.EXPIRED };
  }

  private async handleVerificationJobFailure(
    job: Job<VerificationJobData> | undefined,
    err: Error,
  ): Promise<void> {
    if (!job || this.isShuttingDown) return;
    const maxAttempts = job.opts.attempts ?? 1;
    if (job.attemptsMade < maxAttempts) {
      this.logger.warn(
        `Verification job ${job.id} failed attempt ${job.attemptsMade}/${maxAttempts}: ${err.message}`,
      );
      return;
    }

    this.logger.error(
      `Verification job ${job.id} exhausted all ${maxAttempts} attempts; routing to DLQ`,
    );

    const dlq = this.redis.getQueue(SAKURAPAY_QUEUES.VERIFICATION_DLQ);
    if (dlq) {
      await dlq.add('dead-letter-verification', {
        originalJobId: job.id,
        paymentId: job.data.paymentId,
        attemptsMade: job.attemptsMade,
        failedReason: err.message,
        failedAt: new Date().toISOString(),
      });
    }

    await this.auditService
      .record({
        actorType: AuditActorType.SYSTEM,
        action: 'worker.verification.dead_letter',
        entityType: 'Payment',
        entityId: job.data.paymentId,
        metadata: {
          jobId: job.id ?? null,
          attemptsMade: job.attemptsMade,
          error: err.message,
        },
      })
      .catch(() => undefined);
  }
}
