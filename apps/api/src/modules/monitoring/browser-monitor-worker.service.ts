import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BrowserMonitorSessionStatus,
  PaymentProviderType,
  PaymentStatus,
} from '@prisma/client';
import { SAKURAPAY_QUEUES } from '@sakurapay/shared';
import { type Job, Worker } from 'bullmq';
import { createHash, randomUUID } from 'node:crypto';
import { chromium, type Browser, type BrowserContext, type Page, type Response } from 'playwright';
import { toDataURL } from 'qrcode';
import { PrismaService } from '../../common/prisma/prisma.module';
import { RedisService } from '../../common/redis/redis.module';
import { EncryptionService } from '../../common/security/encryption.service';
import type { AppEnv } from '../../config/env.schema';
import { assertValidStateTransition } from '../payments/payment-state-machine';
import { validKhqr } from '../providers/payway-khqr';
import { WebhookWorkerService } from '../webhooks/webhook.worker';
import { AbaResponseParserService } from './aba-response-parser.service';
import { MonitoringQueueService } from './monitoring-queue.service';
import {
  BROWSER_MONITOR_JOB_NAMES,
  type BrowserMonitoringJobData,
  type CleanupBrowserSessionJobData,
  type CreateAbaCheckoutAndMonitorJobData,
  type CreateAbaCheckoutAndMonitorResult,
  type PrewarmAbaLinkJobData,
  type ProcessAbaResponseJobData,
  type ReconcilePaymentJobData,
  type StartPaymentMonitorJobData,
} from './monitoring.types';
import { PaymentVerificationService } from './payment-verification.service';

interface ActiveContextEntry {
  readonly paymentId: string;
  readonly browserSessionId: string;
  readonly context: BrowserContext;
  readonly page: Page;
  readonly timer: NodeJS.Timeout;
  closed: boolean;
}

interface WarmContextEntry {
  readonly linkUrl: string;
  readonly context: BrowserContext;
  readonly page: Page;
  readonly currencyText: string;
  readonly routeState: { submitting: boolean };
  readonly expiresTimer: NodeJS.Timeout;
}

const WARM_CONTEXT_TTL_MS = 300_000;
const WARM_CONTEXTS_PER_LINK = 2;
const MAX_WARM_POOL_SIZE = 12;

@Injectable()
export class BrowserMonitorWorkerService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(BrowserMonitorWorkerService.name);
  private readonly workerId = `bw_${randomUUID().slice(0, 8)}`;
  private readonly activeContexts = new Map<string, ActiveContextEntry>();
  private readonly warmPool = new Map<string, WarmContextEntry[]>();
  private readonly warmingInFlightCounts = new Map<string, number>();
  private worker?: Worker<BrowserMonitoringJobData>;
  private browser?: Promise<Browser>;
  private isShuttingDown = false;
  private readonly concurrency: number;
  private readonly monitorTimeoutMs: number;

  constructor(
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppEnv, true>,
    private readonly parser: AbaResponseParserService,
    private readonly queueService: MonitoringQueueService,
    private readonly verificationService: PaymentVerificationService,
    private readonly webhookWorker: WebhookWorkerService,
    @Optional() private readonly encryption?: EncryptionService,
  ) {
    this.concurrency = this.config.get('BROWSER_MONITOR_CONCURRENCY', {
      infer: true,
    });
    this.monitorTimeoutMs = this.config.get('BROWSER_MONITOR_TIMEOUT_MS', {
      infer: true,
    });
  }

  async onModuleInit(): Promise<void> {
    if (process.env.SAKURAPAY_BROWSER_WORKER !== 'true') {
      return;
    }
    await this.startWorker();
  }

  async startWorker(): Promise<void> {
    if (this.worker) return;
    const conn = this.redis.createBullConnectionOptions();

    this.worker = new Worker<BrowserMonitoringJobData>(
      SAKURAPAY_QUEUES.BROWSER_MONITORING,
      async (job: Job<BrowserMonitoringJobData>) => this.dispatchJob(job),
      {
        connection: conn,
        concurrency: this.concurrency,
        lockDuration: 60_000,
      },
    );

    this.worker.on('failed', (job, err) => {
      void this.handleJobFailure(job, err);
    });

    this.logger.log({
      event: 'browser_monitor_worker_started',
      workerId: this.workerId,
      queue: SAKURAPAY_QUEUES.BROWSER_MONITORING,
      concurrency: this.concurrency,
    });

    // Pre-warm headless Chromium and active ABA links immediately to eliminate cold-start latency
    void this.prewarmActiveAbaLinks().catch(() => undefined);
  }

  async onModuleDestroy(): Promise<void> {
    this.isShuttingDown = true;
    await Promise.all([
      ...[...this.activeContexts.keys()].map((sessionId) =>
        this.closeSessionContext(sessionId, 'WORKER_SHUTDOWN'),
      ),
      ...[...this.warmPool.entries()].flatMap(([linkUrl, entries]) => {
        this.warmPool.delete(linkUrl);
        return entries.map(async (warm) => {
          clearTimeout(warm.expiresTimer);
          await warm.context.close().catch(() => undefined);
        });
      }),
    ]);
    if (this.worker) {
      await this.worker.close();
      this.worker = undefined;
    }
    const browser = await this.browser?.catch(() => undefined);
    await browser?.close().catch(() => undefined);
    this.browser = undefined;
  }

  getTelemetry() {
    return {
      workerId: this.workerId,
      activeContexts: this.activeContexts.size,
      concurrency: this.concurrency,
      isRunning: Boolean(this.worker),
    };
  }

  private async getBrowser(): Promise<Browser> {
    if (!this.browser) {
      const launching = chromium.launch({
        headless: true,
        timeout: 10_000,
        args: [
          '--disable-gpu',
          '--disable-dev-shm-usage',
          '--no-sandbox',
          '--disable-background-timer-throttling',
          '--disable-renderer-backgrounding',
          '--disable-backgrounding-occluded-windows',
        ],
      });
      this.browser = launching;
      void launching.then(
        (browser) => {
          browser.once('disconnected', () => {
            if (this.browser === launching) this.browser = undefined;
          });
        },
        () => {
          if (this.browser === launching) this.browser = undefined;
        },
      );
    }
    return this.browser;
  }

  private async dispatchJob(
    job: Job<BrowserMonitoringJobData>,
  ): Promise<unknown> {
    switch (job.name) {
      case BROWSER_MONITOR_JOB_NAMES.CREATE_ABA_CHECKOUT_AND_MONITOR:
        return this.handleCreateAbaCheckoutAndMonitor(
          job.data as CreateAbaCheckoutAndMonitorJobData,
        );
      case BROWSER_MONITOR_JOB_NAMES.START_PAYMENT_MONITOR:
        return this.handleStartPaymentMonitor(
          job.data as StartPaymentMonitorJobData,
        );
      case BROWSER_MONITOR_JOB_NAMES.PROCESS_ABA_RESPONSE:
        return this.handleProcessAbaResponse(
          job.data as ProcessAbaResponseJobData,
        );
      case BROWSER_MONITOR_JOB_NAMES.RECONCILE_PAYMENT:
        return this.handleReconcilePayment(job.data as ReconcilePaymentJobData);
      case BROWSER_MONITOR_JOB_NAMES.CLEANUP_BROWSER_SESSION:
        return this.handleCleanupSession(
          job.data as CleanupBrowserSessionJobData,
        );
      case BROWSER_MONITOR_JOB_NAMES.DISPATCH_PAYMENT_WEBHOOK:
        return this.webhookWorker.flushPendingOutbox();
      case BROWSER_MONITOR_JOB_NAMES.PREWARM_ABA_LINK: {
        const { linkUrl } = job.data as PrewarmAbaLinkJobData;
        if (typeof linkUrl === 'string' && linkUrl.startsWith('https://link.payway.com.kh/')) {
          await this.replenishWarmContext(linkUrl);
        }
        return { prewarmed: true };
      }
      default:
        this.logger.warn({
          event: 'unknown_browser_monitor_job',
          jobName: job.name,
        });
        return { skipped: true };
    }
  }

  private async prepareIsolatedCheckoutPage(
    linkUrl: string,
    deadlineMs: number,
  ): Promise<{
    context: BrowserContext;
    page: Page;
    currencyText: string;
    routeState: { submitting: boolean };
  }> {
    const CHECKOUT_ORIGIN = 'https://link.payway.com.kh';
    const ASSET_ORIGIN = 'https://pwapp.ababank.com';
    const remaining = () => Math.max(500, deadlineMs - Date.now());
    const browser = await this.getBrowser();
    const context = await browser.newContext({
      serviceWorkers: 'block',
      acceptDownloads: false,
    });
    const page = await context.newPage();
    const routeState = { submitting: false };

    try {
      await context.route('**/*', async (route) => {
        const req = route.request();
        const origin = new URL(req.url()).origin;
        const method = req.method();
        if (
          origin === CHECKOUT_ORIGIN &&
          (method === 'GET' ||
            method === 'HEAD' ||
            (routeState.submitting && method === 'POST'))
        ) {
          await route.continue();
        } else if (
          origin === ASSET_ORIGIN &&
          method === 'GET' &&
          ['script', 'stylesheet'].includes(req.resourceType())
        ) {
          await route.continue();
        } else {
          await route.abort();
        }
      });

      const start = await page.goto(linkUrl, {
        waitUntil: 'domcontentloaded',
        timeout: remaining(),
      });
      if (!start?.ok() || new URL(page.url()).origin !== CHECKOUT_ORIGIN) {
        throw new Error('ABA_STATIC_LINK_UNREACHABLE');
      }

      const amountInput = page.getByPlaceholder(/please input amount/i);
      await amountInput.waitFor({ timeout: remaining() });
      const currencyText = (
        await amountInput.locator('..').innerText({ timeout: remaining() })
      ).trim();

      return { context, page, currencyText, routeState };
    } catch (err) {
      await context.close().catch(() => undefined);
      throw err;
    }
  }

  private totalWarmPoolSize(): number {
    let total = 0;
    for (const entries of this.warmPool.values()) {
      total += entries.length;
    }
    return total;
  }

  private totalWarmingInFlight(): number {
    let total = 0;
    for (const count of this.warmingInFlightCounts.values()) {
      total += count;
    }
    return total;
  }

  private async prewarmActiveAbaLinks(): Promise<void> {
    await this.getBrowser();
    if (!this.encryption || this.isShuttingDown) return;

    const [activeApiKeys, settings] = await Promise.all([
      this.prisma.apiKey
        .findMany({
          where: {
            revokedAt: null,
            abaEncryptedConfig: { not: null },
          },
          select: { abaEncryptedConfig: true },
          orderBy: [{ lastUsedAt: 'desc' }, { createdAt: 'desc' }],
          take: 8,
        })
        .catch(() => []),
      this.prisma.merchantPaymentSetting
        .findMany({
          where: {
            provider: PaymentProviderType.ABA_STATIC_LINK,
            isEnabled: true,
          },
          select: { encryptedConfig: true },
          orderBy: { updatedAt: 'desc' },
          take: 8,
        })
        .catch(() => []),
    ]);

    const uniqueLinks = new Set<string>();
    const encryptedPayloads = [
      ...activeApiKeys.map((row) => row.abaEncryptedConfig).filter((v): v is string => Boolean(v)),
      ...settings.map((row) => row.encryptedConfig),
    ];

    for (const cipher of encryptedPayloads) {
      try {
        const parsed = JSON.parse(
          this.encryption.decryptText(cipher),
        ) as { merchantLinkUrl?: unknown };
        if (typeof parsed.merchantLinkUrl !== 'string') continue;
        const url = new URL(parsed.merchantLinkUrl);
        if (url.origin === 'https://link.payway.com.kh' && url.protocol === 'https:') {
          uniqueLinks.add(parsed.merchantLinkUrl);
        }
      } catch {
        // Ignore invalid or legacy encrypted configs during background boot pre-warm
      }
      if (uniqueLinks.size >= 6) break;
    }

    for (const linkUrl of uniqueLinks) {
      void this.replenishWarmContext(linkUrl);
    }
  }

  private async replenishWarmContext(linkUrl: string): Promise<void> {
    if (this.isShuttingDown) return;

    const currentCount = this.warmPool.get(linkUrl)?.length ?? 0;
    const inFlight = this.warmingInFlightCounts.get(linkUrl) ?? 0;
    const needed = WARM_CONTEXTS_PER_LINK - (currentCount + inFlight);
    if (needed <= 0) return;

    const availableGlobal =
      MAX_WARM_POOL_SIZE - (this.totalWarmPoolSize() + this.totalWarmingInFlight());
    const toSpawn = Math.min(needed, availableGlobal);
    if (toSpawn <= 0) return;

    this.warmingInFlightCounts.set(linkUrl, inFlight + toSpawn);
    await Promise.all(
      Array.from({ length: toSpawn }, () => this.spawnWarmSlot(linkUrl)),
    );
  }

  private async spawnWarmSlot(linkUrl: string): Promise<void> {
    try {
      const prepared = await this.prepareIsolatedCheckoutPage(
        linkUrl,
        Date.now() + 15_000,
      );
      const poolEntries = this.warmPool.get(linkUrl) ?? [];
      if (
        this.isShuttingDown ||
        poolEntries.length >= WARM_CONTEXTS_PER_LINK ||
        this.totalWarmPoolSize() >= MAX_WARM_POOL_SIZE
      ) {
        await prepared.context.close().catch(() => undefined);
        return;
      }

      const entry: WarmContextEntry = {
        linkUrl,
        ...prepared,
        expiresTimer: setTimeout(() => {
          const entries = this.warmPool.get(linkUrl);
          if (!entries) return;
          const idx = entries.indexOf(entry);
          if (idx !== -1) {
            entries.splice(idx, 1);
            if (entries.length === 0) {
              this.warmPool.delete(linkUrl);
            }
            void entry.context.close().catch(() => undefined);
            if (!this.isShuttingDown) {
              void this.replenishWarmContext(linkUrl);
            }
          }
        }, WARM_CONTEXT_TTL_MS),
      };
      entry.expiresTimer.unref();

      poolEntries.push(entry);
      this.warmPool.set(linkUrl, poolEntries);
    } catch {
      // Warm-up failure is non-fatal; live requests fall back to direct navigation
    } finally {
      const remaining = (this.warmingInFlightCounts.get(linkUrl) ?? 1) - 1;
      if (remaining <= 0) {
        this.warmingInFlightCounts.delete(linkUrl);
      } else {
        this.warmingInFlightCounts.set(linkUrl, remaining);
      }
    }
  }

  private async handleCreateAbaCheckoutAndMonitor(
    data: CreateAbaCheckoutAndMonitorJobData,
  ): Promise<CreateAbaCheckoutAndMonitorResult> {
    if (this.isShuttingDown) {
      throw new Error('Worker is shutting down');
    }

    const CHECKOUT_ORIGIN = 'https://link.payway.com.kh';
    const parsedLink = new URL(data.linkUrl);
    if (parsedLink.origin !== CHECKOUT_ORIGIN || parsedLink.protocol !== 'https:') {
      throw new Error('ABA_STATIC_LINK_FORMAT_UNSUPPORTED');
    }

    const setupDeadline = Date.now() + 18_000;
    const remainingSetup = () => Math.max(1000, setupDeadline - Date.now());

    // Claim pre-warmed isolated context atomically if available and healthy
    let claimed: WarmContextEntry | undefined;
    const poolEntries = this.warmPool.get(data.linkUrl);
    while (poolEntries && poolEntries.length > 0) {
      const candidate = poolEntries.shift()!;
      clearTimeout(candidate.expiresTimer);
      if (!candidate.page.isClosed()) {
        claimed = candidate;
        break;
      }
      await candidate.context.close().catch(() => undefined);
    }
    if (poolEntries && poolEntries.length === 0) {
      this.warmPool.delete(data.linkUrl);
    }

    const { context, page, currencyText, routeState } = claimed
      ? claimed
      : await this.prepareIsolatedCheckoutPage(data.linkUrl, setupDeadline);

    // Replenish next warm context asynchronously in background
    void this.replenishWarmContext(data.linkUrl);

    let keepOpenForMonitoring = false;

    try {
      if (currencyText !== data.currency) {
        throw new Error('ABA_STATIC_CURRENCY_MISMATCH');
      }

      const amountInput = page.getByPlaceholder(/please input amount/i);
      await amountInput.fill(data.amountDecimalString, {
        timeout: remainingSetup(),
      });
      let inputVal = await amountInput.inputValue({ timeout: remainingSetup() });
      if (Number(inputVal) !== Number(data.amountDecimalString)) {
        await amountInput.click({ timeout: remainingSetup() });
        await amountInput.fill('', { timeout: remainingSetup() });
        await amountInput.pressSequentially(data.amountDecimalString, {
          timeout: remainingSetup(),
        });
        inputVal = await amountInput.inputValue({ timeout: remainingSetup() });
        if (Number(inputVal) !== Number(data.amountDecimalString)) {
          throw new Error('ABA_STATIC_AMOUNT_MISMATCH');
        }
      }

      const submittedAt = Date.now();
      let capture:
        | {
            qrString: string;
            expiresAt: Date;
            responseUrl: string;
            httpStatus: number;
            rawBody: string;
          }
        | undefined;
      routeState.submitting = true;
      const qrResponsePromise = page.waitForResponse(
        async (candidate) => {
          const req = candidate.request();
          if (
            new URL(candidate.url()).origin !== CHECKOUT_ORIGIN ||
            req.method() !== 'POST' ||
            !['xhr', 'fetch'].includes(req.resourceType()) ||
            !candidate.ok() ||
            !candidate.headers()['content-type']?.includes('application/json')
          ) {
            return false;
          }
          const declaredLength = candidate.headers()['content-length'];
          if (declaredLength && Number(declaredLength) > 262_144) return false;
          const rawBody = await candidate.text().catch(() => '');
          if (!rawBody) return false;
          let body: { qr_string?: unknown; expire_in_sec?: unknown } | null = null;
          try {
            body = JSON.parse(rawBody) as { qr_string?: unknown; expire_in_sec?: unknown };
          } catch {
            return false;
          }
          if (!body || typeof body.qr_string !== 'string') return false;
          const ttl =
            typeof body.expire_in_sec === 'number' ||
            typeof body.expire_in_sec === 'string'
              ? Number(body.expire_in_sec)
              : NaN;
          if (!Number.isSafeInteger(ttl) || ttl <= 0 || ttl > 3600) return false;
          const expiresAt = validKhqr(
            body.qr_string,
            {
              amountDecimalString: data.amountDecimalString,
              currency: data.currency,
            },
            new Date(
              Math.min(
                submittedAt + ttl * 1000,
                new Date(data.expiresAt).getTime(),
              ),
            ),
          );
          if (!expiresAt || expiresAt.getTime() <= Date.now()) return false;
          capture = {
            qrString: body.qr_string,
            expiresAt,
            responseUrl: candidate.url(),
            httpStatus: candidate.status(),
            rawBody,
          };
          return true;
        },
        { timeout: remainingSetup() },
      );

      await Promise.all([
        qrResponsePromise,
        page.getByRole('button', { name: /^continue$/i }).click({
          timeout: remainingSetup(),
        }),
      ]);

      if (!capture || new URL(page.url()).origin !== CHECKOUT_ORIGIN) {
        throw new Error('ABA_STATIC_KHQR_INVALID');
      }

      const qrImagePromise = toDataURL(capture.qrString, {
        type: 'image/png',
        errorCorrectionLevel: 'M',
        margin: 4,
        scale: 5,
      });

      const monitorMs = Math.min(
        this.monitorTimeoutMs,
        Math.max(5000, capture.expiresAt.getTime() - Date.now()),
      );
      const timer = setTimeout(() => {
        void this.handleSessionExpiry(data.paymentId, data.browserSessionId);
      }, monitorMs);
      timer.unref();

      const entry: ActiveContextEntry = {
        paymentId: data.paymentId,
        browserSessionId: data.browserSessionId,
        context,
        page,
        timer,
        closed: false,
      };
      this.activeContexts.set(data.browserSessionId, entry);
      keepOpenForMonitoring = true;

      page.on('response', (response) => {
        void this.onNetworkResponse(entry, response);
      });
      page.once('crash', () => {
        void this.handlePageCrash(entry);
      });
      page.once('close', () => {
        void this.closeSessionContext(
          data.browserSessionId,
          'BROWSER_PAGE_CLOSED',
        );
      });

      const parsedList = this.parser.parseResponse({
        responseUrl: capture.responseUrl,
        httpStatus: capture.httpStatus,
        rawBody: capture.rawBody,
      });

      const listEvidence = {
        listPaymentOptions: parsedList.sanitizedEvidence,
      };

      const [qrImage] = await Promise.all([
        qrImagePromise,
        this.prisma.paymentMonitorSession.upsert({
          where: { browserSessionId: data.browserSessionId },
          create: {
            paymentId: data.paymentId,
            merchantId: data.merchantId,
            browserSessionId: data.browserSessionId,
            workerId: this.workerId,
            status: BrowserMonitorSessionStatus.MONITORING,
            targetOrigin: CHECKOUT_ORIGIN,
            lastEventType: parsedList.classification,
            observedTranId: parsedList.tranId,
            observedAmount: parsedList.amount ?? null,
            observedCurrency: parsedList.currency ?? null,
            sanitizedEvidence: listEvidence as never,
            startedAt: new Date(),
            lastActivityAt: new Date(),
            expiresAt: capture.expiresAt,
          },
          update: {
            workerId: this.workerId,
            status: BrowserMonitorSessionStatus.MONITORING,
            lastEventType: parsedList.classification,
            observedTranId: parsedList.tranId,
            observedAmount: parsedList.amount ?? null,
            observedCurrency: parsedList.currency ?? null,
            sanitizedEvidence: listEvidence as never,
            startedAt: new Date(),
            lastActivityAt: new Date(),
            expiresAt: capture.expiresAt,
          },
        }),
      ]);

      this.logger.log({
        event: 'aba_checkout_created_and_monitoring_active',
        paymentId: data.paymentId,
        browserSessionId: data.browserSessionId,
        expiresAt: capture.expiresAt.toISOString(),
      });

      void this.redis.publishPaymentEvent({
        paymentId: data.paymentId,
        publicPaymentId: data.publicPaymentId,
        merchantId: data.merchantId,
        status: PaymentStatus.PENDING,
        monitoringStatus: BrowserMonitorSessionStatus.MONITORING,
        timestamp: new Date().toISOString(),
      });

      return {
        qrString: capture.qrString,
        qrImage,
        expiresAt: capture.expiresAt.toISOString(),
        browserSessionId: data.browserSessionId,
        bankOrigin: CHECKOUT_ORIGIN,
      };
    } finally {
      if (!keepOpenForMonitoring) {
        await context.close().catch(() => undefined);
      }
    }
  }

  private async handleStartPaymentMonitor(
    data: StartPaymentMonitorJobData,
  ): Promise<{ started: boolean; reason?: string }> {
    if (this.isShuttingDown) {
      throw new Error('Worker is shutting down');
    }

    const payment = await this.prisma.payment.findUnique({
      where: { id: data.paymentId },
      select: { id: true, status: true, expiresAt: true },
    });
    if (!payment || payment.status !== PaymentStatus.PENDING) {
      return { started: false, reason: 'PAYMENT_NOT_PENDING' };
    }

    if (this.activeContexts.has(data.browserSessionId)) {
      return { started: true, reason: 'ALREADY_ACTIVE' };
    }

    const expiresAtMs = new Date(data.expiresAt).getTime();
    const remainingMs = Math.min(
      this.monitorTimeoutMs,
      Math.max(1000, expiresAtMs - Date.now()),
    );

    await this.prisma.paymentMonitorSession.updateMany({
      where: { browserSessionId: data.browserSessionId },
      data: {
        workerId: this.workerId,
        status: BrowserMonitorSessionStatus.INITIALIZING,
        startedAt: new Date(),
        lastActivityAt: new Date(),
      },
    });

    const browser = await this.getBrowser();
    const context = await browser.newContext({
      serviceWorkers: 'block',
      acceptDownloads: false,
    });
    const page = await context.newPage();

    const timer = setTimeout(() => {
      void this.handleSessionExpiry(data.paymentId, data.browserSessionId);
    }, remainingMs);
    timer.unref();

    const entry: ActiveContextEntry = {
      paymentId: data.paymentId,
      browserSessionId: data.browserSessionId,
      context,
      page,
      timer,
      closed: false,
    };
    this.activeContexts.set(data.browserSessionId, entry);

    page.on('response', (response) => {
      void this.onNetworkResponse(entry, response);
    });

    page.once('crash', () => {
      void this.handlePageCrash(entry);
    });

    page.once('close', () => {
      void this.closeSessionContext(
        data.browserSessionId,
        'BROWSER_PAGE_CLOSED',
      );
    });

    try {
      const targetUrl = new URL(data.checkoutUrl);
      if (targetUrl.origin !== data.bankOrigin || targetUrl.protocol !== 'https:') {
        throw new Error('UNTRUSTED_CHECKOUT_ORIGIN');
      }

      const ASSET_ORIGIN = 'https://pwapp.ababank.com';
      await context.route('**/*', async (route) => {
        const req = route.request();
        const reqOrigin = new URL(req.url()).origin;
        const method = req.method();
        if (
          reqOrigin === targetUrl.origin &&
          ['GET', 'HEAD', 'POST'].includes(method)
        ) {
          await route.continue();
        } else if (
          reqOrigin === ASSET_ORIGIN &&
          method === 'GET' &&
          ['script', 'stylesheet'].includes(req.resourceType())
        ) {
          await route.continue();
        } else {
          await route.abort();
        }
      });

      const navResponse = await page.goto(data.checkoutUrl, {
        waitUntil: 'domcontentloaded',
        timeout: Math.min(15_000, remainingMs),
      });

      if (!navResponse || !navResponse.ok()) {
        throw new Error(
          `CHECKOUT_NAVIGATION_FAILED_${navResponse?.status() ?? 'NO_RESPONSE'}`,
        );
      }

      await this.prisma.paymentMonitorSession.updateMany({
        where: {
          browserSessionId: data.browserSessionId,
          completedAt: null,
        },
        data: {
          status: BrowserMonitorSessionStatus.MONITORING,
          lastActivityAt: new Date(),
        },
      });

      return { started: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'MONITOR_START_FAILED';
      await this.closeSessionContext(data.browserSessionId, msg);
      await this.verificationService.handleBrowserSessionTimeoutOrCrash({
        paymentId: data.paymentId,
        browserSessionId: data.browserSessionId,
        status: 'ERROR',
        errorCode: 'BROWSER_MONITOR_START_FAILED',
        errorMessage: msg,
      });
      throw err;
    }
  }

  private async onNetworkResponse(
    entry: ActiveContextEntry,
    response: Response,
  ): Promise<void> {
    if (entry.closed || this.isShuttingDown) return;

    const responseUrl = response.url();
    const endpointCheck = this.parser.isPermittedEndpoint(responseUrl);
    if (!endpointCheck.allowed) return;

    const resourceType = response.request().resourceType();
    if (!['xhr', 'fetch', 'document'].includes(resourceType)) return;

    const contentType = response.headers()['content-type'] ?? '';
    if (!contentType.toLowerCase().includes('application/json')) return;

    const declaredLength = response.headers()['content-length'];
    if (declaredLength && Number(declaredLength) > 262_144) return;

    const rawBody = await response.text().catch(() => '');
    if (!rawBody || rawBody.length > 262_144) return;

    const responseHash = createHash('sha256')
      .update(`${entry.browserSessionId}:${responseUrl}:${response.status()}:${rawBody}`)
      .digest('hex')
      .slice(0, 24);

    await this.queueService.enqueueProcessAbaResponse({
      paymentId: entry.paymentId,
      browserSessionId: entry.browserSessionId,
      responseUrl,
      httpStatus: response.status(),
      rawBody,
      observedAt: new Date().toISOString(),
      responseHash,
    });
  }

  private async handleProcessAbaResponse(data: ProcessAbaResponseJobData) {
    const result = await this.verificationService.verifyObservedAbaResponse({
      paymentId: data.paymentId,
      browserSessionId: data.browserSessionId,
      responseUrl: data.responseUrl,
      httpStatus: data.httpStatus,
      rawBody: data.rawBody,
      observedAt: data.observedAt,
    });

    if (result.shouldCloseBrowserSession) {
      await this.closeSessionContext(data.browserSessionId, result.reason);
    }

    return result;
  }

  private async handleReconcilePayment(data: ReconcilePaymentJobData) {
    const payment = await this.prisma.payment.findUnique({
      where: { id: data.paymentId },
    });
    if (!payment) return { reconciled: false, reason: 'NOT_FOUND' };

    if (
      payment.status === PaymentStatus.PAID ||
      payment.status === PaymentStatus.FAILED ||
      payment.status === PaymentStatus.CANCELLED
    ) {
      return { reconciled: false, reason: `TERMINAL_${payment.status}` };
    }

    if (
      payment.status === PaymentStatus.PENDING &&
      payment.expiresAt &&
      payment.expiresAt.getTime() <= Date.now()
    ) {
      assertValidStateTransition({
        from: payment.status,
        to: PaymentStatus.EXPIRED,
        expectedAmount: payment.amount,
        expectedCurrency: payment.currency,
      });

      const expiredEvent = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.payment.updateMany({
          where: {
            id: payment.id,
            status: PaymentStatus.PENDING,
            lockVersion: payment.lockVersion,
          },
          data: {
            status: PaymentStatus.EXPIRED,
            lockVersion: { increment: 1 },
          },
        });
        if (updated.count === 0) {
          return null;
        }
        return tx.paymentEvent.create({
          data: {
            paymentId: payment.id,
            merchantId: payment.merchantId,
            eventType: 'payment.expired',
            fromStatus: PaymentStatus.PENDING,
            toStatus: PaymentStatus.EXPIRED,
            payload: {
              event: 'payment.expired',
              payment_id: payment.publicId,
              reference_id: payment.referenceId,
              amount: Number(payment.amount.toString()),
              currency: payment.currency,
              status: 'EXPIRED',
            },
          },
        });
      });

      if (!expiredEvent) {
        return {
          reconciled: false,
          reason: 'CONCURRENT_STATE_CHANGE',
        };
      }

      await this.webhookWorker.flushPendingOutbox();
      return {
        reconciled: true,
        status: PaymentStatus.EXPIRED,
        eventId: expiredEvent.id,
      };
    }

    return {
      reconciled: true,
      status: payment.status,
      reason: data.reason,
    };
  }

  private async handleCleanupSession(data: CleanupBrowserSessionJobData) {
    await this.closeSessionContext(data.browserSessionId, data.reason);
    return { cleanedUp: true };
  }

  private async handleSessionExpiry(
    paymentId: string,
    browserSessionId: string,
  ): Promise<void> {
    await this.closeSessionContext(browserSessionId, 'MONITOR_TIMEOUT');
    await this.verificationService.handleBrowserSessionTimeoutOrCrash({
      paymentId,
      browserSessionId,
      status: 'EXPIRED',
      errorCode: 'BROWSER_MONITOR_SESSION_EXPIRED',
      errorMessage: 'Browser monitoring session reached configured timeout.',
    });
  }

  private async handlePageCrash(entry: ActiveContextEntry): Promise<void> {
    await this.closeSessionContext(entry.browserSessionId, 'BROWSER_PAGE_CRASHED');
    await this.verificationService.handleBrowserSessionTimeoutOrCrash({
      paymentId: entry.paymentId,
      browserSessionId: entry.browserSessionId,
      status: 'ERROR',
      errorCode: 'BROWSER_PAGE_CRASHED',
      errorMessage: 'Playwright page crashed during monitoring.',
    });
  }

  private async closeSessionContext(
    browserSessionId: string,
    reason: string,
  ): Promise<void> {
    const entry = this.activeContexts.get(browserSessionId);
    if (entry && !entry.closed) {
      entry.closed = true;
      clearTimeout(entry.timer);
      this.activeContexts.delete(browserSessionId);
      await entry.context.close().catch(() => undefined);
      this.logger.log({
        event: 'browser_monitor_context_closed',
        paymentId: entry.paymentId,
        browserSessionId,
        reason,
      });
    }

    await this.prisma.paymentMonitorSession.updateMany({
      where: {
        browserSessionId,
        completedAt: null,
        status: {
          in: [
            BrowserMonitorSessionStatus.QUEUED,
            BrowserMonitorSessionStatus.INITIALIZING,
            BrowserMonitorSessionStatus.MONITORING,
            BrowserMonitorSessionStatus.WAITING_PAYMENT,
          ],
        },
      },
      data: {
        status: BrowserMonitorSessionStatus.CLOSED,
        completedAt: new Date(),
        lastActivityAt: new Date(),
      },
    });
  }

  private async handleJobFailure(
    job: Job<BrowserMonitoringJobData> | undefined,
    err: Error,
  ): Promise<void> {
    if (!job) return;
    const maxAttempts = job.opts.attempts ?? 3;
    if (job.attemptsMade < maxAttempts) {
      this.logger.warn({
        event: 'browser_monitor_job_retrying',
        jobId: job.id,
        jobName: job.name,
        attempt: job.attemptsMade,
        maxAttempts,
        error: err.message,
      });
      return;
    }

    await this.queueService.moveToDeadLetter({
      originalJobId: job.id,
      jobName: job.name,
      payload: job.data as unknown as Record<string, unknown>,
      errorMessage: err.message,
      attemptsMade: job.attemptsMade,
    });

    this.logger.error({
      event: 'browser_monitor_job_dead_lettered',
      jobId: job.id,
      jobName: job.name,
      error: err.message,
    });
  }
}
