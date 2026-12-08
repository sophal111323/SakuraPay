import { Injectable, Optional, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { SAKURAPAY_QUEUES } from '@sakurapay/shared';
import { QueueEvents } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import { toDataURL } from 'qrcode';
import { RedisService } from '../../common/redis/redis.module';
import {
  BROWSER_MONITOR_JOB_NAMES,
  type CreateAbaCheckoutAndMonitorResult,
} from '../monitoring/monitoring.types';
import type { CreateProviderPaymentInput } from './payment-provider.interface';
import { validKhqr } from './payway-khqr';

const CHECKOUT_ORIGIN = 'https://link.payway.com.kh';
const ASSET_ORIGIN = 'https://pwapp.ababank.com';
const CHECKOUT_TIMEOUT_MS = 16_000;
const MAX_ACTIVE_CHECKOUTS = 3;

export class AbaStaticCheckoutError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

@Injectable()
export class AbaStaticCheckoutService implements OnModuleInit, OnModuleDestroy {
  private active = 0;
  private browser?: Promise<Browser>;
  private queueEvents?: QueueEvents;
  private cachedHasRemoteWorker?: { value: boolean; expiresAt: number };

  constructor(@Optional() private readonly redis?: RedisService) {}

  async onModuleInit(): Promise<void> {
    if (process.env.SAKURAPAY_BROWSER_WORKER === 'true') {
      return;
    }
    const queue = this.redis?.getQueue(SAKURAPAY_QUEUES.BROWSER_MONITORING);
    const queueEvents = this.getQueueEvents();
    if (queue && queueEvents) {
      void queueEvents.waitUntilReady().catch(() => undefined);
      void queue
        .getWorkers()
        .then((workers) => {
          const hasWorker = workers.length > 0;
          this.cachedHasRemoteWorker = {
            value: hasWorker,
            expiresAt: Date.now() + (hasWorker ? 15_000 : 2_000),
          };
        })
        .catch(() => undefined);
    }
  }

  private getBrowser(): Promise<Browser> {
    if (!this.browser) {
      const launching = chromium.launch({
        headless: true,
        timeout: 6500,
        args: ['--disable-gpu', '--disable-dev-shm-usage', '--no-sandbox'],
      });
      this.browser = launching;
      void launching.then((browser) => {
        browser.once('disconnected', () => {
          if (this.browser === launching) this.browser = undefined;
        });
      }, () => {
        if (this.browser === launching) this.browser = undefined;
      });
    }
    return this.browser;
  }

  async onModuleDestroy(): Promise<void> {
    await this.queueEvents?.close().catch(() => undefined);
    const browser = await this.browser?.catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }

  private getQueueEvents(): QueueEvents | null {
    if (!this.redis) return null;
    if (!this.queueEvents) {
      this.queueEvents = new QueueEvents(SAKURAPAY_QUEUES.BROWSER_MONITORING, {
        connection: this.redis.createBullConnectionOptions(),
      });
    }
    return this.queueEvents;
  }

  async create(link: string, input: CreateProviderPaymentInput) {
    if (new URL(link).origin !== CHECKOUT_ORIGIN) {
      throw new AbaStaticCheckoutError('ABA_STATIC_LINK_FORMAT_UNSUPPORTED', 'Unsupported ABA checkout origin.');
    }

    const queue = this.redis?.getQueue(SAKURAPAY_QUEUES.BROWSER_MONITORING);
    const queueEvents = this.getQueueEvents();
    if (queue && queueEvents) {
      const now = Date.now();
      let hasRemoteWorker = false;
      if (
        this.cachedHasRemoteWorker &&
        this.cachedHasRemoteWorker.expiresAt > now
      ) {
        hasRemoteWorker = this.cachedHasRemoteWorker.value;
      } else {
        const activeWorkers = await queue.getWorkers().catch(() => []);
        hasRemoteWorker = activeWorkers.length > 0;
        this.cachedHasRemoteWorker = {
          value: hasRemoteWorker,
          expiresAt: now + (hasRemoteWorker ? 15_000 : 2_000),
        };
      }
      if (hasRemoteWorker) {
        const browserSessionId = randomUUID();
        const job = await queue.add(
          BROWSER_MONITOR_JOB_NAMES.CREATE_ABA_CHECKOUT_AND_MONITOR,
          {
            paymentId: input.paymentId,
            publicPaymentId: input.publicPaymentId,
            merchantId: input.merchantId,
            browserSessionId,
            linkUrl: link,
            amountDecimalString: input.amountDecimalString,
            currency: input.currency,
            expiresAt: input.expiresAt.toISOString(),
          },
          {
            jobId: `create-monitor-${input.paymentId}-${browserSessionId}`,
            attempts: 1,
            removeOnComplete: { count: 1000 },
            removeOnFail: { count: 1000 },
          },
        );
        try {
          const result = (await job.waitUntilFinished(
            queueEvents,
            25_000,
          )) as CreateAbaCheckoutAndMonitorResult;
          return {
            qrString: result.qrString,
            qrImage: result.qrImage,
            expiresAt: new Date(result.expiresAt),
            browserSessionId: result.browserSessionId,
            bankOrigin: result.bankOrigin,
            skipStartMonitorEnqueue: true,
          };
        } catch (err) {
          const code = err instanceof Error ? err.message : 'ABA_STATIC_KHQR_UNAVAILABLE';
          if (code.startsWith('ABA_STATIC_')) {
            throw new AbaStaticCheckoutError(code, 'ABA checkout did not complete.');
          }
          throw new AbaStaticCheckoutError(
            'ABA_STATIC_KHQR_UNAVAILABLE',
            'ABA checkout worker did not return a valid KHQR in time.',
          );
        }
      }
    }
    if (this.active >= MAX_ACTIVE_CHECKOUTS) {
      throw new AbaStaticCheckoutError('ABA_STATIC_CHECKOUT_BUSY', 'ABA checkout capacity is temporarily unavailable.');
    }

    this.active++;
    let context: BrowserContext | undefined;
    const release = async () => {
      await context?.close().catch(() => undefined);
      this.active--;
    };
    const deadline = Date.now() + CHECKOUT_TIMEOUT_MS;
    const remaining = () => Math.max(1, deadline - Date.now());

    try {
      const browser = await this.getBrowser();
      context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
      const page = await context.newPage();

      let submitting = false;
      await context.route('**/*', async (route) => {
        const request = route.request();
        const origin = new URL(request.url()).origin;
        const method = request.method();

        if (origin === CHECKOUT_ORIGIN && (method === 'GET' || method === 'HEAD' || (submitting && method === 'POST'))) {
          await route.continue();
        } else if (origin === ASSET_ORIGIN && method === 'GET' && ['script', 'stylesheet'].includes(request.resourceType())) {
          await route.continue();
        } else {
          await route.abort();
        }
      });

      const start = await page.goto(link, { waitUntil: 'domcontentloaded', timeout: remaining() });
      if (!start?.ok() || new URL(page.url()).origin !== CHECKOUT_ORIGIN) {
        throw new AbaStaticCheckoutError('ABA_STATIC_LINK_UNREACHABLE', 'ABA did not open the configured checkout.');
      }

      const amount = page.getByPlaceholder(/please input amount/i);
      await amount.waitFor({ timeout: remaining() });
      const currencyText = (await amount.locator('..').innerText({ timeout: remaining() })).trim();
      if (currencyText !== input.currency) {
        throw new AbaStaticCheckoutError('ABA_STATIC_CURRENCY_MISMATCH', 'The ABA link currency does not match the payment request.');
      }

      await amount.fill(input.amountDecimalString, { timeout: remaining() });
      let value = await amount.inputValue({ timeout: remaining() });
      if (Number(value) !== Number(input.amountDecimalString)) {
        await amount.click({ timeout: remaining() });
        await amount.fill('', { timeout: remaining() });
        await amount.pressSequentially(input.amountDecimalString, { timeout: remaining() });
        value = await amount.inputValue({ timeout: remaining() });
      }
      if (Number(value) !== Number(input.amountDecimalString)) {
        throw new AbaStaticCheckoutError('ABA_STATIC_AMOUNT_MISMATCH', 'ABA did not accept the requested amount.');
      }

      const submittedAt = Date.now();
      let capture: { qrString: string; expiresAt: Date } | undefined;
      submitting = true;
      const response = page.waitForResponse(async (candidate) => {
        const request = candidate.request();
        if (
          new URL(candidate.url()).origin !== CHECKOUT_ORIGIN ||
          request.method() !== 'POST' ||
          !['xhr', 'fetch'].includes(request.resourceType()) ||
          !candidate.ok() ||
          !candidate.headers()['content-type']?.includes('application/json')
        ) return false;

        const declaredLength = candidate.headers()['content-length'];
        if (declaredLength && Number(declaredLength) > 262_144) return false;
        const body = await candidate.json().catch(() => null) as {
          qr_string?: unknown;
          expire_in_sec?: unknown;
        } | null;
        if (!body || typeof body.qr_string !== 'string') return false;

        const ttl = typeof body.expire_in_sec === 'number' || typeof body.expire_in_sec === 'string'
          ? Number(body.expire_in_sec)
          : NaN;
        if (!Number.isSafeInteger(ttl) || ttl <= 0 || ttl > 3600) return false;

        const expiresAt = validKhqr(body.qr_string, input, new Date(Math.min(
          submittedAt + ttl * 1000,
          input.expiresAt.getTime(),
        )));
        if (!expiresAt || expiresAt.getTime() <= Date.now()) return false;
        capture = { qrString: body.qr_string, expiresAt };
        return true;
      }, { timeout: remaining() });
      await Promise.all([
        response,
        page.getByRole('button', { name: /^continue$/i }).click({ timeout: remaining() }),
      ]);
      if (!capture || new URL(page.url()).origin !== CHECKOUT_ORIGIN) {
        throw new AbaStaticCheckoutError('ABA_STATIC_KHQR_INVALID', 'ABA did not return a matching unexpired KHQR.');
      }
      const qrImage = await toDataURL(capture.qrString, { type: 'image/png', errorCorrectionLevel: 'M', margin: 4, scale: 5 });
      const browserSessionId = randomUUID();
      return { ...capture, qrImage, browserSessionId, bankOrigin: CHECKOUT_ORIGIN };
    } catch (error) {
      if (error instanceof AbaStaticCheckoutError) throw error;
      throw new AbaStaticCheckoutError(
        'ABA_STATIC_KHQR_UNAVAILABLE',
        'ABA checkout did not return a valid KHQR. Confirm Chromium is installed and the merchant link is active.',
      );
    } finally {
      await release();
    }
  }
}
