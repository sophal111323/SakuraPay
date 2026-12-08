import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  AuditActorType,
  BrowserMonitorSessionStatus,
  PaymentStatus,
  PaymentVerificationStatus,
  Prisma,
  VerificationOutcome,
  VerificationSource,
} from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.module';
import { RedisService } from '../../common/redis/redis.module';
import { decimalsExactlyEqual } from '../payments/money.util';
import {
  assertValidStateTransition,
  canTransitionPaymentStatus,
} from '../payments/payment-state-machine';
import { AbaResponseParserService } from './aba-response-parser.service';
import { MonitoringQueueService } from './monitoring-queue.service';
import type { ParsedAbaResponse } from './monitoring.types';

export interface VerifyBrowserResponseInput {
  readonly paymentId: string;
  readonly browserSessionId: string;
  readonly responseUrl: string;
  readonly httpStatus: number;
  readonly rawBody: string;
  readonly observedAt: string;
}

export interface BrowserVerificationResult {
  readonly processed: boolean;
  readonly duplicate: boolean;
  readonly paymentId: string;
  readonly paymentStatus: PaymentStatus;
  readonly verificationStatus: PaymentVerificationStatus;
  readonly sessionStatus: BrowserMonitorSessionStatus;
  readonly reason: string;
  readonly shouldCloseBrowserSession: boolean;
}

const ALLOWED_PAYWAY_RECEIPT_HOSTS = new Set([
  'checkout.payway.com.kh',
  'link.payway.com.kh',
  'pwapp.ababank.com',
  'pay.ababank.com',
]);

function isAllowedPayWayReceiptUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return ALLOWED_PAYWAY_RECEIPT_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

@Injectable()
export class PaymentVerificationService {
  private readonly logger = new Logger(PaymentVerificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly parser: AbaResponseParserService,
    private readonly queueService: MonitoringQueueService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  async verifyObservedAbaResponse(
    input: VerifyBrowserResponseInput,
  ): Promise<BrowserVerificationResult> {
    const parsed = this.parser.parseResponse({
      responseUrl: input.responseUrl,
      httpStatus: input.httpStatus,
      rawBody: input.rawBody,
    });

    const responseFingerprint = createHash('sha256')
      .update(
        `${input.paymentId}:${input.browserSessionId}:${input.responseUrl}:${input.httpStatus}:${input.rawBody}`,
      )
      .digest('hex')
      .slice(0, 48);

    let resolvedMerchantId = '';
    let resolvedPublicId = '';

    const outcome = await this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: input.paymentId },
      });
      if (!payment) {
        return {
          processed: false,
          duplicate: false,
          paymentId: input.paymentId,
          paymentStatus: PaymentStatus.UNKNOWN,
          verificationStatus: PaymentVerificationStatus.UNKNOWN,
          sessionStatus: BrowserMonitorSessionStatus.ERROR,
          reason: 'PAYMENT_NOT_FOUND',
          shouldCloseBrowserSession: true,
          webhookEvent: null as { id: string; eventType: string } | null,
          reconcileReason: null as string | null,
        };
      }
      resolvedMerchantId = payment.merchantId;
      resolvedPublicId = payment.publicId;

      const session = await tx.paymentMonitorSession.findUnique({
        where: { browserSessionId: input.browserSessionId },
      });

      if (
        !session ||
        session.paymentId !== payment.id ||
        session.merchantId !== payment.merchantId
      ) {
        this.logger.warn({
          event: 'aba_monitor_session_mismatch',
          paymentId: payment.id,
          browserSessionId: input.browserSessionId,
        });
        return {
          processed: false,
          duplicate: false,
          paymentId: payment.id,
          paymentStatus: payment.status,
          verificationStatus: payment.verificationStatus,
          sessionStatus: BrowserMonitorSessionStatus.ERROR,
          reason: 'SESSION_PAYMENT_OR_MERCHANT_MISMATCH',
          shouldCloseBrowserSession: true,
          webhookEvent: null,
          reconcileReason: null,
        };
      }

      // Duplicate payment protection: already PAID
      if (payment.status === PaymentStatus.PAID) {
        await tx.paymentMonitorSession.update({
          where: { id: session.id },
          data: {
            lastActivityAt: new Date(),
            lastEventType: parsed.classification,
          },
        });
        return {
          processed: false,
          duplicate: true,
          paymentId: payment.id,
          paymentStatus: payment.status,
          verificationStatus: payment.verificationStatus,
          sessionStatus: session.status,
          reason: 'PAYMENT_ALREADY_PAID',
          shouldCloseBrowserSession: true,
          webhookEvent: null,
          reconcileReason: null,
        };
      }

      const existingEvidence =
        session.sanitizedEvidence &&
        typeof session.sanitizedEvidence === 'object' &&
        !Array.isArray(session.sanitizedEvidence)
          ? (session.sanitizedEvidence as Record<string, unknown>)
          : {};
      const mergedEvidence: Record<string, unknown> = {
        ...existingEvidence,
        ...parsed.sanitizedEvidence,
      };

      // Reject untrusted/unauthorized response sources
      if (!parsed.isAuthorizedSource) {
        await tx.paymentMonitorSession.update({
          where: { id: session.id },
          data: {
            lastActivityAt: new Date(),
            lastEventType: parsed.classification,
            errorCode: 'UNAUTHORIZED_RESPONSE_SOURCE',
            errorMessage: parsed.reason.slice(0, 480),
            sanitizedEvidence: mergedEvidence as Prisma.InputJsonValue,
          },
        });
        return {
          processed: false,
          duplicate: false,
          paymentId: payment.id,
          paymentStatus: payment.status,
          verificationStatus: payment.verificationStatus,
          sessionStatus: session.status,
          reason: parsed.reason,
          shouldCloseBrowserSession: false,
          webhookEvent: null,
          reconcileReason: null,
        };
      }

      // Non-terminal progress events: CHECKOUT_REQUEST_SUCCESS, KHQR_GENERATION_SUCCESS, PAYMENT_PENDING
      if (
        parsed.classification === 'CHECKOUT_REQUEST_SUCCESS' ||
        parsed.classification === 'KHQR_GENERATION_SUCCESS' ||
        parsed.classification === 'PAYMENT_PENDING'
      ) {
        const nextSessionStatus =
          parsed.classification === 'KHQR_GENERATION_SUCCESS' ||
          parsed.classification === 'PAYMENT_PENDING'
            ? BrowserMonitorSessionStatus.WAITING_PAYMENT
            : BrowserMonitorSessionStatus.MONITORING;

        await tx.paymentMonitorSession.update({
          where: { id: session.id },
          data: {
            status: nextSessionStatus,
            lastEventType: parsed.classification,
            lastActivityAt: new Date(),
            sanitizedEvidence: mergedEvidence as Prisma.InputJsonValue,
          },
        });

        if (
          payment.verificationStatus === PaymentVerificationStatus.UNVERIFIED &&
          payment.status !== PaymentStatus.FAILED &&
          payment.status !== PaymentStatus.CANCELLED
        ) {
          await tx.payment.updateMany({
            where: {
              id: payment.id,
              lockVersion: payment.lockVersion,
              verificationStatus: PaymentVerificationStatus.UNVERIFIED,
            },
            data: { verificationStatus: PaymentVerificationStatus.PENDING },
          });
        }

        return {
          processed: true,
          duplicate: false,
          paymentId: payment.id,
          paymentStatus: payment.status,
          verificationStatus: PaymentVerificationStatus.PENDING,
          sessionStatus: nextSessionStatus,
          reason: parsed.reason,
          shouldCloseBrowserSession: false,
          webhookEvent: null,
          reconcileReason: null,
        };
      }

      // Check duplicate verification event idempotency
      const providerEventId = `aba_browser:${parsed.tranId ?? responseFingerprint}`;
      const existingVerification = await tx.paymentVerification.findUnique({
        where: { providerEventId },
      });
      if (existingVerification) {
        return {
          processed: false,
          duplicate: true,
          paymentId: payment.id,
          paymentStatus: payment.status,
          verificationStatus: payment.verificationStatus,
          sessionStatus: session.status,
          reason: 'DUPLICATE_ABA_RESPONSE_EVENT',
          shouldCloseBrowserSession: false,
          webhookEvent: null,
          reconcileReason: null,
        };
      }

      // Handle PAYMENT_APPROVED_VERIFIED with strict checks
      if (parsed.classification === 'PAYMENT_APPROVED_VERIFIED') {
        return this.processVerifiedPaidCandidate(
          tx,
          payment,
          session.id,
          parsed,
          providerEventId,
        );
      }

      // Handle PAYMENT_FAILED
      if (parsed.classification === 'PAYMENT_FAILED') {
        if (
          parsed.hasAuthorizedVerificationProof &&
          canTransitionPaymentStatus(payment.status, PaymentStatus.FAILED)
        ) {
          assertValidStateTransition({
            from: payment.status,
            to: PaymentStatus.FAILED,
            expectedAmount: payment.amount,
            expectedCurrency: payment.currency,
          });

          const updated = await tx.payment.updateMany({
            where: { id: payment.id, lockVersion: payment.lockVersion },
            data: {
              status: PaymentStatus.FAILED,
              verificationStatus: PaymentVerificationStatus.FAILED,
              lockVersion: { increment: 1 },
            },
          });
          if (updated.count === 0) {
            return {
              processed: false,
              duplicate: true,
              paymentId: payment.id,
              paymentStatus: payment.status,
              verificationStatus: payment.verificationStatus,
              sessionStatus: session.status,
              reason: 'OPTIMISTIC_LOCK_CONFLICT',
              shouldCloseBrowserSession: false,
              webhookEvent: null,
              reconcileReason: null,
            };
          }

          await tx.paymentVerification.create({
            data: {
              paymentId: payment.id,
              merchantId: payment.merchantId,
              source: VerificationSource.BROWSER_NETWORK_RESPONSE,
              providerEventId,
              observedAmount: parsed.amount
                ? new Prisma.Decimal(parsed.amount)
                : null,
              observedCurrency: parsed.currency,
              signatureValid: true,
              amountMatched: parsed.amount
                ? decimalsExactlyEqual(payment.amount, parsed.amount)
                : false,
              currencyMatched: parsed.currency
                ? parsed.currency === payment.currency
                : false,
              outcome: VerificationOutcome.PROVIDER_FAILED,
              redactedEvidence: parsed.sanitizedEvidence as Prisma.InputJsonValue,
            },
          });

          const failedEvent = await tx.paymentEvent.create({
            data: {
              paymentId: payment.id,
              merchantId: payment.merchantId,
              eventType: 'payment.failed',
              fromStatus: payment.status,
              toStatus: PaymentStatus.FAILED,
              payload: {
                event: 'payment.failed',
                payment_id: payment.publicId,
                reference_id: payment.referenceId,
                tran_id: parsed.tranId,
                amount: Number(payment.amount.toString()),
                currency: payment.currency,
                status: 'FAILED',
              },
            },
          });

          await tx.paymentMonitorSession.update({
            where: { id: session.id },
            data: {
              status: BrowserMonitorSessionStatus.FAILED,
              lastEventType: parsed.classification,
              observedTranId: parsed.tranId,
              observedAmount: parsed.amount
                ? new Prisma.Decimal(parsed.amount)
                : null,
              observedCurrency: parsed.currency,
              sanitizedEvidence: parsed.sanitizedEvidence as Prisma.InputJsonValue,
              lastActivityAt: new Date(),
              completedAt: new Date(),
            },
          });

          return {
            processed: true,
            duplicate: false,
            paymentId: payment.id,
            paymentStatus: PaymentStatus.FAILED,
            verificationStatus: PaymentVerificationStatus.FAILED,
            sessionStatus: BrowserMonitorSessionStatus.FAILED,
            reason: parsed.reason,
            shouldCloseBrowserSession: true,
            webhookEvent: { id: failedEvent.id, eventType: 'payment.failed' },
            reconcileReason: null,
          };
        }

        // Unverified failure stays PENDING/UNKNOWN and triggers reconciliation
        await tx.paymentMonitorSession.update({
          where: { id: session.id },
          data: {
            status: BrowserMonitorSessionStatus.UNKNOWN,
            lastEventType: parsed.classification,
            lastActivityAt: new Date(),
            sanitizedEvidence: parsed.sanitizedEvidence as Prisma.InputJsonValue,
            errorCode: 'UNVERIFIED_FAILURE_SIGNAL',
          },
        });
        return {
          processed: true,
          duplicate: false,
          paymentId: payment.id,
          paymentStatus: payment.status,
          verificationStatus: PaymentVerificationStatus.UNKNOWN,
          sessionStatus: BrowserMonitorSessionStatus.UNKNOWN,
          reason: 'UNVERIFIED_FAILURE_SIGNAL',
          shouldCloseBrowserSession: false,
          webhookEvent: null,
          reconcileReason: 'UNVERIFIED_FAILURE_SIGNAL',
        };
      }

      // Handle SESSION_EXPIRED (browser session expiry does NOT automatically fail payment)
      if (parsed.classification === 'SESSION_EXPIRED') {
        await tx.paymentMonitorSession.update({
          where: { id: session.id },
          data: {
            status: BrowserMonitorSessionStatus.EXPIRED,
            lastEventType: parsed.classification,
            lastActivityAt: new Date(),
            completedAt: new Date(),
            sanitizedEvidence: parsed.sanitizedEvidence as Prisma.InputJsonValue,
          },
        });
        return {
          processed: true,
          duplicate: false,
          paymentId: payment.id,
          paymentStatus: payment.status,
          verificationStatus: payment.verificationStatus,
          sessionStatus: BrowserMonitorSessionStatus.EXPIRED,
          reason: parsed.reason,
          shouldCloseBrowserSession: true,
          webhookEvent: null,
          reconcileReason: 'ABA_CHECKOUT_SESSION_EXPIRED',
        };
      }

      // Correlate check-payment-status approval with verified list-payment-options session context
      const checkBodyData =
        parsed.sanitizedEvidence.body &&
        typeof parsed.sanitizedEvidence.body === 'object' &&
        !Array.isArray(parsed.sanitizedEvidence.body)
          ? ((parsed.sanitizedEvidence.body as Record<string, unknown>).data as
              | Record<string, unknown>
              | undefined)
          : undefined;
      const hasDownloadReceipt = isAllowedPayWayReceiptUrl(
        checkBodyData?.download_receipt,
      );
      const tranIdMatchesSession =
        !parsed.tranId || parsed.tranId === session.observedTranId;

      if (
        parsed.classification === 'UNKNOWN_UNVERIFIED' &&
        parsed.action === 'approved' &&
        parsed.statusCode === '00' &&
        hasDownloadReceipt &&
        tranIdMatchesSession &&
        session.observedTranId &&
        session.observedAmount &&
        session.observedCurrency
      ) {
        const correlatedParsed: ParsedAbaResponse = {
          ...parsed,
          classification: 'PAYMENT_APPROVED_VERIFIED',
          tranId: session.observedTranId,
          amount: session.observedAmount.toString(),
          currency: session.observedCurrency,
          hasAuthorizedVerificationProof: true,
          reason: 'ABA_LIST_OPTIONS_AND_CHECK_STATUS_APPROVED',
          sanitizedEvidence: mergedEvidence,
        };
        const correlatedEventId = `aba_browser:${session.observedTranId}`;
        const dupCorrelated = await tx.paymentVerification.findUnique({
          where: { providerEventId: correlatedEventId },
        });
        if (dupCorrelated) {
          return {
            processed: false,
            duplicate: true,
            paymentId: payment.id,
            paymentStatus: payment.status,
            verificationStatus: payment.verificationStatus,
            sessionStatus: session.status,
            reason: 'DUPLICATE_ABA_RESPONSE_EVENT',
            shouldCloseBrowserSession: true,
            webhookEvent: null,
            reconcileReason: null,
          };
        }
        return this.processVerifiedPaidCandidate(
          tx,
          payment,
          session.id,
          correlatedParsed,
          correlatedEventId,
        );
      }

      // UNKNOWN_UNVERIFIED -> Keep PENDING (never mark PAID on unverified response!)
      await tx.paymentMonitorSession.update({
        where: { id: session.id },
        data: {
          status: BrowserMonitorSessionStatus.UNKNOWN,
          lastEventType: parsed.classification,
          lastActivityAt: new Date(),
          errorCode: parsed.reason.slice(0, 80),
          sanitizedEvidence: mergedEvidence as Prisma.InputJsonValue,
        },
      });

      if (
        payment.status !== PaymentStatus.FAILED &&
        payment.status !== PaymentStatus.CANCELLED
      ) {
        await tx.payment.updateMany({
          where: {
            id: payment.id,
            lockVersion: payment.lockVersion,
            status: payment.status,
          },
          data: {
            verificationStatus: PaymentVerificationStatus.UNKNOWN,
          },
        });
      }

      return {
        processed: true,
        duplicate: false,
        paymentId: payment.id,
        paymentStatus: payment.status,
        verificationStatus: PaymentVerificationStatus.UNKNOWN,
        sessionStatus: BrowserMonitorSessionStatus.UNKNOWN,
        reason: parsed.reason,
        shouldCloseBrowserSession:
          parsed.action === 'approved' && parsed.statusCode === '00',
        webhookEvent: null,
        reconcileReason: parsed.reason,
      };
    });

    if (outcome.webhookEvent) {
      await this.queueService.enqueueDispatchPaymentWebhook({
        paymentId: outcome.paymentId,
        paymentEventId: outcome.webhookEvent.id,
        eventType: outcome.webhookEvent.eventType,
      });
    }

    if (outcome.reconcileReason) {
      await this.queueService.enqueueReconcilePayment({
        paymentId: outcome.paymentId,
        browserSessionId: input.browserSessionId,
        reason: outcome.reconcileReason,
      });
    }

    if (outcome.processed && this.redis) {
      void this.redis.publishPaymentEvent({
        paymentId: outcome.paymentId,
        publicPaymentId: resolvedPublicId,
        merchantId: resolvedMerchantId,
        status: outcome.paymentStatus,
        verificationStatus: outcome.verificationStatus,
        monitoringStatus: outcome.sessionStatus,
        timestamp: new Date().toISOString(),
      });
    }

    return {
      processed: outcome.processed,
      duplicate: outcome.duplicate,
      paymentId: outcome.paymentId,
      paymentStatus: outcome.paymentStatus,
      verificationStatus: outcome.verificationStatus,
      sessionStatus: outcome.sessionStatus,
      reason: outcome.reason,
      shouldCloseBrowserSession: outcome.shouldCloseBrowserSession,
    };
  }

  private async processVerifiedPaidCandidate(
    tx: Prisma.TransactionClient,
    payment: {
      id: string;
      publicId: string;
      merchantId: string;
      referenceId: string;
      amount: Prisma.Decimal;
      currency: string;
      status: PaymentStatus;
      verificationStatus: PaymentVerificationStatus;
      expiresAt?: Date | null;
      lockVersion: number;
    },
    sessionRowId: string,
    parsed: ParsedAbaResponse,
    providerEventId: string,
  ) {
    const amountMatched =
      parsed.amount !== null && decimalsExactlyEqual(payment.amount, parsed.amount);
    const currencyMatched =
      parsed.currency !== null && parsed.currency === payment.currency;

    // Check tran_id uniqueness across payments
    let tranIdCollision = false;
    if (parsed.tranId) {
      const existingWithTran = await tx.payment.findUnique({
        where: { abaTranId: parsed.tranId },
        select: { id: true },
      });
      if (existingWithTran && existingWithTran.id !== payment.id) {
        tranIdCollision = true;
      }
    }

    if (!amountMatched || !currencyMatched || tranIdCollision || !parsed.tranId) {
      const mismatchReason = tranIdCollision
        ? 'DUPLICATE_ABA_TRAN_ID_ACROSS_PAYMENTS'
        : !parsed.tranId
          ? 'MISSING_ABA_TRAN_ID'
          : !amountMatched
            ? 'AMOUNT_MISMATCH'
            : 'CURRENCY_MISMATCH';

      await tx.paymentVerification.create({
        data: {
          paymentId: payment.id,
          merchantId: payment.merchantId,
          source: VerificationSource.BROWSER_NETWORK_RESPONSE,
          providerEventId,
          observedAmount: parsed.amount
            ? new Prisma.Decimal(parsed.amount)
            : null,
          observedCurrency: parsed.currency,
          signatureValid: parsed.hasAuthorizedVerificationProof,
          amountMatched,
          currencyMatched,
          outcome: VerificationOutcome.MISMATCH_REVIEW,
          redactedEvidence: {
            ...parsed.sanitizedEvidence,
            mismatchReason,
          } as Prisma.InputJsonValue,
        },
      });

      const nextPaymentStatus = canTransitionPaymentStatus(
        payment.status,
        PaymentStatus.REVIEW_REQUIRED,
      )
        ? PaymentStatus.REVIEW_REQUIRED
        : payment.status;

      const updated = await tx.payment.updateMany({
        where: {
          id: payment.id,
          lockVersion: payment.lockVersion,
          status: payment.status,
        },
        data: {
          status: nextPaymentStatus,
          verificationStatus: PaymentVerificationStatus.MISMATCH,
          lockVersion: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        return {
          processed: false,
          duplicate: true,
          paymentId: payment.id,
          paymentStatus: payment.status,
          verificationStatus: payment.verificationStatus,
          sessionStatus: BrowserMonitorSessionStatus.ERROR,
          reason: 'OPTIMISTIC_LOCK_CONFLICT',
          shouldCloseBrowserSession: true,
          webhookEvent: null,
          reconcileReason: null,
        };
      }

      if (nextPaymentStatus === PaymentStatus.REVIEW_REQUIRED && nextPaymentStatus !== payment.status) {
        await tx.paymentEvent.create({
          data: {
            paymentId: payment.id,
            merchantId: payment.merchantId,
            eventType: 'payment.review_required',
            fromStatus: payment.status,
            toStatus: PaymentStatus.REVIEW_REQUIRED,
            payload: {
              event: 'payment.review_required',
              payment_id: payment.publicId,
              reference_id: payment.referenceId,
              amount: payment.amount.toString(),
              currency: payment.currency,
              reason: mismatchReason,
            },
          },
        });
      }

      await tx.paymentMonitorSession.update({
        where: { id: sessionRowId },
        data: {
          status: BrowserMonitorSessionStatus.ERROR,
          lastEventType: parsed.classification,
          observedTranId: parsed.tranId,
          observedAmount: parsed.amount
            ? new Prisma.Decimal(parsed.amount)
            : null,
          observedCurrency: parsed.currency,
          errorCode: mismatchReason,
          sanitizedEvidence: parsed.sanitizedEvidence as Prisma.InputJsonValue,
          lastActivityAt: new Date(),
          completedAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          merchantId: payment.merchantId,
          actorType: AuditActorType.SYSTEM,
          action: 'payment.verification.mismatch_rejected',
          entityType: 'payment',
          entityId: payment.id,
          metadata: { mismatchReason },
        },
      });

      return {
        processed: true,
        duplicate: false,
        paymentId: payment.id,
        paymentStatus: nextPaymentStatus,
        verificationStatus: PaymentVerificationStatus.MISMATCH,
        sessionStatus: BrowserMonitorSessionStatus.ERROR,
        reason: mismatchReason,
        shouldCloseBrowserSession: true,
        webhookEvent: null,
        reconcileReason: mismatchReason,
      };
    }

    const isLateOrTerminated =
      payment.status === PaymentStatus.EXPIRED ||
      payment.status === PaymentStatus.CANCELLED ||
      (payment.expiresAt instanceof Date &&
        payment.expiresAt.getTime() <= Date.now());

    if (isLateOrTerminated) {
      await tx.paymentVerification.create({
        data: {
          paymentId: payment.id,
          merchantId: payment.merchantId,
          source: VerificationSource.BROWSER_NETWORK_RESPONSE,
          providerEventId,
          observedAmount: new Prisma.Decimal(parsed.amount!),
          observedCurrency: parsed.currency,
          signatureValid: true,
          amountMatched: true,
          currencyMatched: true,
          outcome: VerificationOutcome.LATE_PAYMENT_REVIEW,
          redactedEvidence: {
            ...parsed.sanitizedEvidence,
            lateReason:
              payment.status === PaymentStatus.CANCELLED
                ? 'SETTLEMENT_AFTER_CANCELLED'
                : 'SETTLEMENT_AFTER_EXPIRY',
          } as Prisma.InputJsonValue,
        },
      });

      const nextStatus = canTransitionPaymentStatus(
        payment.status,
        PaymentStatus.REVIEW_REQUIRED,
      )
        ? PaymentStatus.REVIEW_REQUIRED
        : payment.status;

      const lateUpdated = await tx.payment.updateMany({
        where: {
          id: payment.id,
          lockVersion: payment.lockVersion,
          status: payment.status,
        },
        data: {
          status: nextStatus,
          verificationStatus: PaymentVerificationStatus.VERIFIED,
          abaTranId: parsed.tranId,
          providerReference: parsed.tranId,
          lockVersion: { increment: 1 },
        },
      });
      if (lateUpdated.count === 0) {
        return {
          processed: false,
          duplicate: true,
          paymentId: payment.id,
          paymentStatus: payment.status,
          verificationStatus: payment.verificationStatus,
          sessionStatus: BrowserMonitorSessionStatus.ERROR,
          reason: 'OPTIMISTIC_LOCK_CONFLICT',
          shouldCloseBrowserSession: true,
          webhookEvent: null,
          reconcileReason: null,
        };
      }

      const lateEvent = await tx.paymentEvent.create({
        data: {
          paymentId: payment.id,
          merchantId: payment.merchantId,
          eventType: 'payment.review_required',
          fromStatus: payment.status,
          toStatus: nextStatus,
          payload: {
            event: 'payment.review_required',
            payment_id: payment.publicId,
            reference_id: payment.referenceId,
            tran_id: parsed.tranId,
            amount: payment.amount.toString(),
            currency: payment.currency,
            status: nextStatus,
            reason: 'LATE_PAYMENT_REVIEW_REQUIRED',
          },
        },
      });

      await tx.paymentMonitorSession.update({
        where: { id: sessionRowId },
        data: {
          status: BrowserMonitorSessionStatus.ERROR,
          lastEventType: parsed.classification,
          observedTranId: parsed.tranId,
          observedAmount: new Prisma.Decimal(parsed.amount!),
          observedCurrency: parsed.currency,
          errorCode: 'LATE_PAYMENT_REVIEW_REQUIRED',
          sanitizedEvidence: parsed.sanitizedEvidence as Prisma.InputJsonValue,
          lastActivityAt: new Date(),
          completedAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          merchantId: payment.merchantId,
          actorType: AuditActorType.SYSTEM,
          action: 'payment.verification.late_payment_review',
          entityType: 'payment',
          entityId: payment.id,
          metadata: { tranId: parsed.tranId, previousStatus: payment.status },
        },
      });

      return {
        processed: true,
        duplicate: false,
        paymentId: payment.id,
        paymentStatus: nextStatus,
        verificationStatus: PaymentVerificationStatus.VERIFIED,
        sessionStatus: BrowserMonitorSessionStatus.ERROR,
        reason: 'LATE_PAYMENT_REVIEW_REQUIRED',
        shouldCloseBrowserSession: true,
        webhookEvent: { id: lateEvent.id, eventType: 'payment.review_required' },
        reconcileReason: 'LATE_PAYMENT_REVIEW_REQUIRED',
      };
    }

    // All verification checks passed -> transition to PAID inside transaction
    const verification = await tx.paymentVerification.create({
      data: {
        paymentId: payment.id,
        merchantId: payment.merchantId,
        source: VerificationSource.BROWSER_NETWORK_RESPONSE,
        providerEventId,
        observedAmount: new Prisma.Decimal(parsed.amount!),
        observedCurrency: parsed.currency,
        signatureValid: true,
        amountMatched: true,
        currencyMatched: true,
        outcome: VerificationOutcome.VERIFIED_PAID,
        redactedEvidence: parsed.sanitizedEvidence as Prisma.InputJsonValue,
      },
    });

    assertValidStateTransition({
      from: payment.status,
      to: PaymentStatus.PAID,
      expectedAmount: payment.amount,
      expectedCurrency: payment.currency as 'USD' | 'KHR',
      settlementEvidence: {
        verificationId: verification.id,
        observedAmount: parsed.amount!,
        observedCurrency: parsed.currency!,
      },
    });

    const paidAt = new Date();
    const updated = await tx.payment.updateMany({
      where: { id: payment.id, lockVersion: payment.lockVersion },
      data: {
        status: PaymentStatus.PAID,
        verificationStatus: PaymentVerificationStatus.VERIFIED,
        abaTranId: parsed.tranId,
        providerReference: parsed.tranId,
        paidAt,
        lockVersion: { increment: 1 },
      },
    });

    if (updated.count === 0) {
      return {
        processed: false,
        duplicate: true,
        paymentId: payment.id,
        paymentStatus: payment.status,
        verificationStatus: payment.verificationStatus,
        sessionStatus: BrowserMonitorSessionStatus.VERIFIED,
        reason: 'OPTIMISTIC_LOCK_CONFLICT',
        shouldCloseBrowserSession: true,
        webhookEvent: null,
        reconcileReason: null,
      };
    }

    const paidEvent = await tx.paymentEvent.create({
      data: {
        paymentId: payment.id,
        merchantId: payment.merchantId,
        eventType: 'payment.paid',
        fromStatus: payment.status,
        toStatus: PaymentStatus.PAID,
        payload: {
          event: 'payment.paid',
          payment_id: payment.publicId,
          reference_id: payment.referenceId,
          tran_id: parsed.tranId,
          amount: Number(payment.amount.toString()),
          currency: payment.currency,
          status: 'PAID',
          paid_at: paidAt.toISOString(),
        },
      },
    });

    await tx.paymentMonitorSession.update({
      where: { id: sessionRowId },
      data: {
        status: BrowserMonitorSessionStatus.VERIFIED,
        lastEventType: parsed.classification,
        observedTranId: parsed.tranId,
        observedAmount: new Prisma.Decimal(parsed.amount!),
        observedCurrency: parsed.currency,
        sanitizedEvidence: parsed.sanitizedEvidence as Prisma.InputJsonValue,
        lastActivityAt: paidAt,
        completedAt: paidAt,
      },
    });

    return {
      processed: true,
      duplicate: false,
      paymentId: payment.id,
      paymentStatus: PaymentStatus.PAID,
      verificationStatus: PaymentVerificationStatus.VERIFIED,
      sessionStatus: BrowserMonitorSessionStatus.VERIFIED,
      reason: 'ABA_AUTHORIZED_PAYMENT_VERIFIED',
      shouldCloseBrowserSession: true,
      webhookEvent: { id: paidEvent.id, eventType: 'payment.paid' },
      reconcileReason: null,
    };
  }

  async handleBrowserSessionTimeoutOrCrash(params: {
    paymentId: string;
    browserSessionId: string;
    status: 'EXPIRED' | 'ERROR';
    errorCode: string;
    errorMessage: string;
  }): Promise<void> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: params.paymentId },
      select: { id: true, status: true },
    });
    if (!payment || payment.status === PaymentStatus.PAID) return;

    await this.prisma.paymentMonitorSession.updateMany({
      where: {
        browserSessionId: params.browserSessionId,
        paymentId: params.paymentId,
        completedAt: null,
      },
      data: {
        status:
          params.status === 'EXPIRED'
            ? BrowserMonitorSessionStatus.EXPIRED
            : BrowserMonitorSessionStatus.ERROR,
        errorCode: params.errorCode.slice(0, 80),
        errorMessage: params.errorMessage.slice(0, 480),
        lastActivityAt: new Date(),
        completedAt: new Date(),
      },
    });

    // Never mark payment FAILED just because browser session expired or crashed.
    // Keep PENDING / transition to UNKNOWN if appropriate and trigger reconciliation.
    if (payment.status === PaymentStatus.PENDING) {
      await this.queueService.enqueueReconcilePayment({
        paymentId: params.paymentId,
        browserSessionId: params.browserSessionId,
        reason: params.errorCode,
      });
    }
  }
}
