import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  type MessageEvent,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { ConfigService } from '@nestjs/config';
import {
  AuditActorType,
  BrowserMonitorSessionStatus,
  Currency,
  GatewayEnvironment,
  MerchantStatus,
  type Payment,
  PaymentProviderType,
  PaymentStatus,
  PaymentVerificationStatus,
  Prisma,
} from '@prisma/client';
import { SAKURAPAY_QUEUES, type ApiErrorEnvelope } from '@sakurapay/shared';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.module';
import { RedisService } from '../../common/redis/redis.module';
import type { AppEnv } from '../../config/env.schema';
import { AuditService } from '../audit/audit.module';
import type { MerchantPrincipal } from '../auth/auth.guards';
import { MonitoringQueueService } from '../monitoring/monitoring-queue.service';
import { ProvidersService } from '../providers/providers.module';
import { IdempotencyService } from './idempotency.service';
import {
  DEFAULT_PLATFORM_LIMITS,
  formatStoredDecimal,
  parseAndValidateAmount,
  type PlatformLimitsMap,
} from './money.util';
import {
  assertValidStateTransition,
  mapStatusToEventType,
  type VerifiedSettlementEvidence,
} from './payment-state-machine';
import type { CreatePaymentDto, ListPaymentsQueryDto } from './payments.dto';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function generatePublicPaymentId(): string {
  const token = randomBytes(6).toString('hex').toUpperCase();
  return `PAY-${token}`;
}

export interface SerializedPaymentResponse {
  readonly id: string;
  readonly payment_id: string;
  readonly merchant_id: string;
  readonly environment: GatewayEnvironment;
  readonly reference_id: string;
  readonly amount: number;
  readonly amount_decimal: string;
  readonly currency: Currency;
  readonly description: string | null;
  readonly provider: string;
  readonly provider_reference: string | null;
  readonly aba_tran_id?: string | null;
  readonly verification_status?: string;
  readonly browser_session_id?: string | null;
  readonly status: PaymentStatus;
  readonly checkout_url: string | null;
  readonly qr_string: string | null;
  readonly abapay_deeplink: string | null;
  readonly qr_image?: string;
  readonly verification_capability?: string;
  readonly return_url: string | null;
  readonly expires_at: string | null;
  readonly paid_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

function buildAbaPayDeeplink(
  provider: PaymentProviderType | string,
  qrString: string | null | undefined,
): string | null {
  if (!qrString) return null;
  if (
    provider !== PaymentProviderType.ABA_STATIC_LINK &&
    provider !== PaymentProviderType.ABA_OFFICIAL_API
  ) {
    return null;
  }
  return `abamobilebank://ababank.com?type=payway&qrcode=${encodeURIComponent(qrString)}`;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly merchantWebOrigin: string;
  private readonly nodeEnv: AppEnv['NODE_ENV'];
  private cachedPlatformSettings?: {
    value: { limits: PlatformLimitsMap; ttlSeconds: number };
    expiresAt: number;
  };
  private platformSettingsInFlight?: Promise<{
    limits: PlatformLimitsMap;
    ttlSeconds: number;
  }>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly config: ConfigService<AppEnv, true>,
    private readonly providersService: ProvidersService,
    private readonly monitoringQueue: MonitoringQueueService,
    private readonly idempotencyService: IdempotencyService,
    private readonly auditService: AuditService,
  ) {
    this.merchantWebOrigin = this.config.get('MERCHANT_WEB_ORIGIN', {
      infer: true,
    });
    this.nodeEnv = this.config.get('NODE_ENV', { infer: true });
  }

  async createPayment(
    principal: MerchantPrincipal,
    dto: CreatePaymentDto,
    idempotencyKeyHeader?: string,
    ipAddress?: string,
  ): Promise<SerializedPaymentResponse> {
    const environment =
      principal.authType === 'API_KEY'
        ? principal.environment!
        : (dto.environment ?? GatewayEnvironment.TEST);

    this.assertMerchantPermittedForEnvironment(
      principal.merchantStatus,
      environment,
    );

    if (dto.return_url) {
      let parsedReturn: URL;
      try {
        parsedReturn = new URL(dto.return_url.trim());
      } catch {
        throw new BadRequestException('return_url is malformed');
      }
      if (parsedReturn.username || parsedReturn.password) {
        throw new BadRequestException('return_url must not contain embedded credentials');
      }
      if (
        (this.nodeEnv === 'production' || environment === GatewayEnvironment.LIVE) &&
        parsedReturn.protocol !== 'https:'
      ) {
        throw new BadRequestException(
          'return_url must use https:// in LIVE or production mode',
        );
      }
    }

    const { limits, ttlSeconds } = await this.loadPlatformPaymentSettings();
    const validatedMoney = parseAndValidateAmount(
      dto.amount,
      dto.currency,
      limits,
    );

    const referenceId = dto.reference ?? dto.reference_id;
    if (!referenceId) throw new BadRequestException('A merchant order reference is required');
    if (dto.reference !== undefined && dto.reference_id !== undefined && dto.reference !== dto.reference_id) {
      throw new BadRequestException('reference and reference_id must match when both are supplied');
    }

    const explicitStaticKhqr = dto.reference !== undefined;
    const hostedRedirect = dto.checkout_mode === 'HOSTED_REDIRECT';
    if (explicitStaticKhqr && hostedRedirect) {
      throw new BadRequestException('Use reference_id with HOSTED_REDIRECT');
    }
    if ((explicitStaticKhqr || hostedRedirect) && dto.provider && dto.provider !== PaymentProviderType.ABA_STATIC_LINK) {
      throw new BadRequestException('This checkout mode requires the ABA Static Link provider');
    }
    const localTest = environment === GatewayEnvironment.TEST && this.nodeEnv !== 'production';
    const allowApiKeyStatic =
      !hostedRedirect &&
      principal.authType === 'API_KEY' &&
      (!dto.provider || dto.provider === PaymentProviderType.ABA_STATIC_LINK);
    if (explicitStaticKhqr && !localTest && !allowApiKeyStatic) {
      throw new ServiceUnavailableException({
        success: false,
        error: {
          code: 'ABA_STATIC_VERIFICATION_UNAVAILABLE',
          message: 'Automated ABA Static Link checkout is available for local TEST only until ABA settlement verification is authorized.',
        },
      });
    }
    const preferredProvider = explicitStaticKhqr || hostedRedirect ? PaymentProviderType.ABA_STATIC_LINK : dto.provider;

    let idempotencyRecordId: string | null = null;
    if (idempotencyKeyHeader && idempotencyKeyHeader.trim().length > 0) {
      if (idempotencyKeyHeader.trim().length > 128) {
        throw new BadRequestException(
          'Idempotency-Key header must not exceed 128 characters',
        );
      }
      const acquisition =
        await this.idempotencyService.acquireOrReplay<SerializedPaymentResponse | ApiErrorEnvelope>(
          {
            merchantId: principal.merchantId,
            endpoint: 'POST /api/v1/payments',
            idempotencyKey: idempotencyKeyHeader,
            canonicalPayload: {
              environment,
              amount: validatedMoney.canonicalString,
              currency: dto.currency,
              reference_id: referenceId,
              description: dto.description?.trim() ?? null,
              return_url: dto.return_url ?? null,
              provider: preferredProvider ?? null,
              ...(explicitStaticKhqr ? { checkout_mode: 'ABA_STATIC_KHQR' } : {}),
              ...(hostedRedirect ? { checkout_mode: dto.checkout_mode } : {}),
            },
          },
        );

      if (acquisition.mode === 'REPLAY') {
        const { body, status } = acquisition;
        if ('success' in body) throw new HttpException(body, status);
        if (body.qr_image) {
          const current = await this.prisma.payment.findUnique({
            where: { id: body.id }, select: { status: true, expiresAt: true },
          });
          if (current?.status !== PaymentStatus.PENDING || !current.expiresAt || current.expiresAt.getTime() <= Date.now()) {
            throw new ConflictException({
              success: false,
              error: { code: 'ABA_STATIC_KHQR_INACTIVE', message: 'This ABA checkout is no longer active.' },
            });
          }
        }
        return body;
      }
      idempotencyRecordId = acquisition.recordId;
    }

    let browserSessionId: string | undefined;
    let bankOrigin: string | undefined;
    let creatingPaymentId: string | undefined;
    try {
      const resolvedProvider =
        await this.providersService.resolveMerchantProviderConfig(
          principal.merchantId,
          environment,
          preferredProvider,
          false,
          principal.apiKeyId,
        );

      const automatedStaticKhqr = explicitStaticKhqr || (
        !hostedRedirect &&
        principal.authType === 'API_KEY' &&
        resolvedProvider.providerType === PaymentProviderType.ABA_STATIC_LINK
      );
      const publicId = generatePublicPaymentId();
      const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

      // Step 1: Persist initial CREATING payment + initial PaymentEvent inside ACID transaction
      const creatingPayment = await this.prisma.$transaction(async (tx) => {
        const existingRef = await tx.payment.findUnique({
          where: {
            merchantId_environment_referenceId: {
              merchantId: principal.merchantId,
              environment,
              referenceId: referenceId,
            },
          },
        });

        if (existingRef) {
          throw new ConflictException({
            success: false,
            error: {
              code: 'DUPLICATE_REFERENCE_ID',
              message: `A payment with reference_id "${referenceId}" already exists in ${environment} mode`,
            },
          });
        }

        const created = await tx.payment.create({
          data: {
            publicId,
            merchantId: principal.merchantId,
            apiKeyId: principal.apiKeyId ?? null,
            environment,
            referenceId: referenceId,
            amount: validatedMoney.decimal,
            currency: dto.currency,
            description: dto.description?.trim() ?? null,
            provider: resolvedProvider.providerType,
            status: PaymentStatus.CREATING,
            nextVerificationAt: resolvedProvider.providerType === PaymentProviderType.ABA_OFFICIAL_API
              ? new Date(Date.now() + 120_000) : null,
            returnUrl: dto.return_url ?? null,
          },
        });

        await tx.paymentEvent.create({
          data: {
            paymentId: created.id,
            merchantId: principal.merchantId,
            eventType: 'payment.created',
            fromStatus: null,
            toStatus: PaymentStatus.CREATING,
            payload: {
              payment_id: created.publicId,
              reference_id: created.referenceId,
              amount: validatedMoney.canonicalString,
              currency: created.currency,
              status: PaymentStatus.CREATING,
            },
          },
        });

        return created;
      });

      // Step 2: Invoke isolated PaymentProvider adapter
      creatingPaymentId = creatingPayment.id;
      const adapterOutcome = await resolvedProvider.adapter.createPayment(
        {
          paymentId: creatingPayment.id,
          publicPaymentId: creatingPayment.publicId,
          merchantId: principal.merchantId,
          environment,
          referenceId: creatingPayment.referenceId,
          automatedStaticKhqr,
          amountDecimalString: validatedMoney.canonicalString,
          currency: creatingPayment.currency,
          description: creatingPayment.description,
          returnUrl: creatingPayment.returnUrl,
          hostedCheckoutBaseUrl: this.merchantWebOrigin,
          expiresAt,
        },
        resolvedProvider.decryptedConfig,
      );

      browserSessionId = adapterOutcome.browserSessionId;
      bankOrigin = adapterOutcome.bankOrigin;
      const sessionExpiresAt = adapterOutcome.expiresAt ?? expiresAt;
      const staticError: ApiErrorEnvelope | undefined = automatedStaticKhqr && !adapterOutcome.accepted ? {
        success: false,
        error: {
          code: adapterOutcome.errorCode ?? 'ABA_STATIC_KHQR_UNAVAILABLE',
          message: adapterOutcome.errorMessage ?? 'ABA checkout did not provide a KHQR.',
        },
      } : undefined;
      const staticErrorStatus = staticError?.error.code === 'ABA_STATIC_CHECKOUT_BUSY' ? 503 : 502;

      // Step 3: Transition CREATING -> PENDING (or FAILED) inside ACID transaction
      const targetStatus = adapterOutcome.accepted
        ? PaymentStatus.PENDING
        : PaymentStatus.FAILED;

      assertValidStateTransition({
        from: PaymentStatus.CREATING,
        to: targetStatus,
        expectedAmount: creatingPayment.amount,
        expectedCurrency: creatingPayment.currency,
      });

      const finalizedPayment = await this.prisma.$transaction(async (tx) => {
        const updatedCount = await tx.payment.updateMany({
          where: {
            id: creatingPayment.id,
            lockVersion: creatingPayment.lockVersion,
          },
          data: {
            status: targetStatus,
            providerReference: adapterOutcome.accepted
              ? adapterOutcome.providerReference
              : null,
            browserSessionId: adapterOutcome.accepted
              ? (browserSessionId ?? null)
              : null,
            verificationStatus:
              adapterOutcome.accepted && browserSessionId
                ? PaymentVerificationStatus.PENDING
                : PaymentVerificationStatus.UNVERIFIED,
            checkoutUrl: adapterOutcome.accepted
              ? adapterOutcome.checkoutUrl
              : null,
            qrString: adapterOutcome.accepted ? adapterOutcome.qrString : null,
            expiresAt: adapterOutcome.accepted ? sessionExpiresAt : null,
            nextVerificationAt: adapterOutcome.accepted &&
              resolvedProvider.providerType === PaymentProviderType.ABA_OFFICIAL_API
              ? new Date() : null,
            lockVersion: { increment: 1 },
          },
        });

        if (updatedCount.count !== 1) {
          throw new ConflictException(
            'Concurrent modification detected while initializing payment session',
          );
        }

        await tx.paymentAttempt.create({
          data: {
            paymentId: creatingPayment.id,
            merchantId: principal.merchantId,
            attemptNumber: 1,
            provider: resolvedProvider.providerType,
            status: adapterOutcome.accepted ? 'SESSION_CREATED' : 'FAILED',
            errorCode: adapterOutcome.errorCode ?? null,
            errorMessage: adapterOutcome.errorMessage ?? null,
          },
        });

        if (adapterOutcome.accepted) {
          await tx.providerSession.create({
            data: {
              paymentId: creatingPayment.id,
              provider: resolvedProvider.providerType,
              externalSessionId: adapterOutcome.providerReference,
              targetUrl: adapterOutcome.targetRedirectUrl,
              qrPayload: adapterOutcome.qrString,
              capabilitiesSnapshot:
                adapterOutcome.capabilitiesSnapshot as unknown as Prisma.InputJsonValue,
              expiresAt: sessionExpiresAt,
            },
          });
          if (browserSessionId) {
            await tx.paymentMonitorSession.upsert({
              where: { browserSessionId },
              create: {
                paymentId: creatingPayment.id,
                merchantId: principal.merchantId,
                browserSessionId,
                status: adapterOutcome.skipStartMonitorEnqueue
                  ? BrowserMonitorSessionStatus.MONITORING
                  : BrowserMonitorSessionStatus.QUEUED,
                targetOrigin: bankOrigin ?? 'https://link.payway.com.kh',
                expiresAt: sessionExpiresAt,
              },
              update: {},
            });
          }
        }

        await tx.paymentEvent.create({
          data: {
            paymentId: creatingPayment.id,
            merchantId: principal.merchantId,
            eventType: mapStatusToEventType(targetStatus),
            fromStatus: PaymentStatus.CREATING,
            toStatus: targetStatus,
            payload: {
              payment_id: creatingPayment.publicId,
              reference_id: creatingPayment.referenceId,
              amount: validatedMoney.canonicalString,
              currency: creatingPayment.currency,
              status: targetStatus,
              ...(adapterOutcome.errorCode
                ? { error_code: adapterOutcome.errorCode }
                : {}),
            },
          },
        });

        await this.auditService.record(
          {
            merchantId: principal.merchantId,
            actorUserId: principal.userId,
            actorType:
              principal.authType === 'API_KEY'
                ? AuditActorType.API_KEY
                : AuditActorType.MERCHANT_USER,
            action: adapterOutcome.accepted
              ? 'payment.created_pending'
              : 'payment.creation_failed',
            entityType: 'Payment',
            entityId: creatingPayment.id,
            ipAddress,
            metadata: {
              publicId: creatingPayment.publicId,
              referenceId: creatingPayment.referenceId,
              amount: validatedMoney.canonicalString,
              currency: creatingPayment.currency,
              provider: resolvedProvider.providerType,
            },
          },
          tx,
        );

        const payment = await tx.payment.findUniqueOrThrow({
          where: { id: creatingPayment.id },
        });
        const serialized = {
          ...this.serializePayment(payment),
          ...(adapterOutcome.qrImage ? {
            qr_image: adapterOutcome.qrImage,
            verification_capability: adapterOutcome.capabilitiesSnapshot.verificationCapability,
          } : {}),
        };
        if (idempotencyRecordId) {
          await this.idempotencyService.complete(
            idempotencyRecordId, staticError ? staticErrorStatus : 201,
            (staticError ?? serialized) as unknown as Prisma.InputJsonValue, tx,
          );
        }
        return serialized;
      });

      idempotencyRecordId = null;
      if (staticError) throw new HttpException(staticError, staticErrorStatus);

      if (finalizedPayment.status === PaymentStatus.PENDING) {
        void this.scheduleExpiryCheckJob(finalizedPayment.id, sessionExpiresAt.getTime() - Date.now());
        void this.redis.publishPaymentEvent({
          paymentId: finalizedPayment.id,
          publicPaymentId: finalizedPayment.payment_id,
          merchantId: principal.merchantId,
          status: finalizedPayment.status,
          verificationStatus: finalizedPayment.verification_status,
          timestamp: new Date().toISOString(),
        });
        if (browserSessionId && !adapterOutcome.skipStartMonitorEnqueue) {
          const decrypted = resolvedProvider.decryptedConfig as Record<string, unknown> | null;
          const monitorUrl =
            typeof decrypted?.merchantLinkUrl === 'string'
              ? decrypted.merchantLinkUrl.trim()
              : (finalizedPayment.checkout_url ?? '');
          if (monitorUrl) {
            void this.monitoringQueue.enqueueStartPaymentMonitor({
              paymentId: finalizedPayment.id,
              publicPaymentId: finalizedPayment.payment_id,
              merchantId: principal.merchantId,
              browserSessionId,
              checkoutUrl: monitorUrl,
              bankOrigin: bankOrigin ?? 'https://link.payway.com.kh',
              amount: finalizedPayment.amount_decimal,
              currency: finalizedPayment.currency,
              expiresAt: sessionExpiresAt.toISOString(),
            });
          }
        }
      }

      return finalizedPayment;
    } catch (err) {
      if (browserSessionId && creatingPaymentId && idempotencyRecordId !== null) {
        void this.monitoringQueue
          .enqueueCleanupBrowserSession({
            paymentId: creatingPaymentId,
            browserSessionId,
            reason: 'CREATE_PAYMENT_TX3_FAILED',
          })
          .catch(() => undefined);
      }
      if (idempotencyRecordId) {
        await this.idempotencyService.releaseLock(idempotencyRecordId);
      }
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002' &&
          Array.isArray(err.meta?.target) && err.meta.target.includes('reference_id')) {
        throw new ConflictException({
          success: false,
          error: { code: 'DUPLICATE_REFERENCE_ID', message: 'A payment with this reference_id already exists in this environment' },
        });
      }
      throw err;
    }
  }

  async transitionPaymentState(params: {
    paymentId: string;
    toStatus: PaymentStatus;
    settlementEvidence?: VerifiedSettlementEvidence;
    actorType?: AuditActorType;
    actorUserId?: string;
    reason?: string;
    tx?: Prisma.TransactionClient;
  }): Promise<Payment> {
    const execute = async (tx: Prisma.TransactionClient): Promise<Payment> => {
      const current = await tx.payment.findUnique({
        where: { id: params.paymentId },
      });
      if (!current) {
        throw new NotFoundException('Payment not found');
      }

      assertValidStateTransition({
        from: current.status,
        to: params.toStatus,
        expectedAmount: current.amount,
        expectedCurrency: current.currency,
        settlementEvidence: params.settlementEvidence,
      });

      const now = new Date();
      const updated = await tx.payment.updateMany({
        where: {
          id: current.id,
          lockVersion: current.lockVersion,
        },
        data: {
          status: params.toStatus,
          ...(params.toStatus === PaymentStatus.PAID ? { paidAt: now } : {}),
          lockVersion: { increment: 1 },
        },
      });

      if (updated.count !== 1) {
        throw new ConflictException(
          'Payment state changed concurrently; retry operation',
        );
      }

      const formatted = formatStoredDecimal(current.amount, current.currency);

      await tx.paymentEvent.create({
        data: {
          paymentId: current.id,
          merchantId: current.merchantId,
          eventType: mapStatusToEventType(params.toStatus),
          fromStatus: current.status,
          toStatus: params.toStatus,
          payload: {
            payment_id: current.publicId,
            reference_id: current.referenceId,
            amount: formatted.canonicalString,
            currency: current.currency,
            status: params.toStatus,
            ...(params.toStatus === PaymentStatus.PAID ? { paid_at: now.toISOString() } : {}),
            ...(params.reason ? { reason: params.reason } : {}),
          },
        },
      });

      await this.auditService.record(
        {
          merchantId: current.merchantId,
          actorUserId: params.actorUserId,
          actorType: params.actorType ?? AuditActorType.SYSTEM,
          action: `payment.transition.${params.toStatus.toLowerCase()}`,
          entityType: 'Payment',
          entityId: current.id,
          metadata: {
            publicId: current.publicId,
            fromStatus: current.status,
            toStatus: params.toStatus,
            ...(params.settlementEvidence
              ? { verificationId: params.settlementEvidence.verificationId }
              : {}),
            ...(params.reason ? { reason: params.reason } : {}),
          },
        },
        tx,
      );

      return tx.payment.findUniqueOrThrow({ where: { id: current.id } });
    };

    if (params.tx) {
      return execute(params.tx);
    }
    const updated = await this.prisma.$transaction(execute);
    void this.redis.publishPaymentEvent({
      paymentId: updated.id,
      publicPaymentId: updated.publicId,
      merchantId: updated.merchantId,
      status: updated.status,
      verificationStatus: updated.verificationStatus,
      timestamp: new Date().toISOString(),
    });
    return updated;
  }

  streamPublicCheckout(publicId: string): Observable<MessageEvent> {
    const targetPublicId = publicId.trim();
    return new Observable<MessageEvent>((subscriber) => {
      let closed = false;
      const emitSnapshot = async () => {
        if (closed) return;
        try {
          const snapshot = await this.getPublicCheckoutSession(targetPublicId);
          if (!closed) {
            subscriber.next({ type: 'checkout', data: snapshot });
          }
        } catch (err) {
          if (!closed) {
            subscriber.error(err);
          }
        }
      };

      void emitSnapshot();

      const unsubscribe = this.redis.onPaymentEvent((event) => {
        if (
          event.publicPaymentId === targetPublicId ||
          event.paymentId === targetPublicId
        ) {
          void emitSnapshot();
        }
      });

      const heartbeat = setInterval(() => {
        if (!closed) {
          subscriber.next({
            type: 'heartbeat',
            data: { timestamp: new Date().toISOString() },
          });
        }
      }, 20_000);
      heartbeat.unref();

      return () => {
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
      };
    });
  }

  streamMerchantPayment(
    principal: MerchantPrincipal,
    identifier: string,
  ): Observable<MessageEvent> {
    const trimmed = identifier.trim();
    return new Observable<MessageEvent>((subscriber) => {
      let closed = false;
      let resolvedUuid: string | null = null;
      let resolvedPublicId: string | null = null;

      const emitSnapshot = async () => {
        if (closed) return;
        try {
          const [payment, monitoring] = await Promise.all([
            this.getMerchantPaymentByIdentifier(principal, trimmed),
            this.getMerchantPaymentMonitoring(principal, trimmed),
          ]);
          resolvedUuid = payment.id;
          resolvedPublicId = payment.payment_id;
          if (!closed) {
            subscriber.next({
              type: 'payment',
              data: { payment, monitoring },
            });
          }
        } catch (err) {
          if (!closed) subscriber.error(err);
        }
      };

      void emitSnapshot();

      const unsubscribe = this.redis.onPaymentEvent((event) => {
        if (
          event.merchantId === principal.merchantId &&
          (event.paymentId === resolvedUuid ||
            event.publicPaymentId === resolvedPublicId ||
            event.publicPaymentId === trimmed ||
            event.paymentId === trimmed)
        ) {
          void emitSnapshot();
        }
      });

      const heartbeat = setInterval(() => {
        if (!closed) {
          subscriber.next({
            type: 'heartbeat',
            data: { timestamp: new Date().toISOString() },
          });
        }
      }, 20_000);
      heartbeat.unref();

      return () => {
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
      };
    });
  }

  streamMerchantEvents(principal: MerchantPrincipal): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      let closed = false;
      subscriber.next({
        type: 'connected',
        data: { merchantId: principal.merchantId, timestamp: new Date().toISOString() },
      });

      const unsubscribe = this.redis.onPaymentEvent((event) => {
        if (!closed && event.merchantId === principal.merchantId) {
          subscriber.next({
            type: 'payment_update',
            data: event,
          });
        }
      });

      const heartbeat = setInterval(() => {
        if (!closed) {
          subscriber.next({
            type: 'heartbeat',
            data: { timestamp: new Date().toISOString() },
          });
        }
      }, 20_000);
      heartbeat.unref();

      return () => {
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
      };
    });
  }

  async getMerchantPaymentByIdentifier(
    principal: MerchantPrincipal,
    identifier: string,
  ): Promise<SerializedPaymentResponse> {
    const trimmed = identifier.trim();
    const isUuid = UUID_REGEX.test(trimmed);

    let payment = await this.prisma.payment.findFirst({
      where: {
        merchantId: principal.merchantId,
        ...(principal.authType === 'API_KEY'
          ? { environment: principal.environment }
          : {}),
        ...(isUuid ? { id: trimmed } : { publicId: trimmed }),
      },
    });

    if (!payment) {
      throw new NotFoundException('Payment not found');
    }

    payment = await this.expireOverduePaymentIfNeeded(payment);
    return this.serializePayment(payment);
  }

  async getMerchantPaymentByReference(
    principal: MerchantPrincipal,
    referenceId: string,
    environmentQuery?: GatewayEnvironment,
  ): Promise<SerializedPaymentResponse> {
    const effectiveEnv =
      principal.authType === 'API_KEY'
        ? principal.environment
        : environmentQuery;

    let payment = await this.prisma.payment.findFirst({
      where: {
        merchantId: principal.merchantId,
        referenceId: referenceId.trim(),
        ...(effectiveEnv ? { environment: effectiveEnv } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!payment) {
      throw new NotFoundException('Payment not found for given reference_id');
    }

    payment = await this.expireOverduePaymentIfNeeded(payment);
    return this.serializePayment(payment);
  }

  async listMerchantPayments(
    principal: MerchantPrincipal,
    query: ListPaymentsQueryDto,
  ) {
    const limit = query.limit ?? 20;
    const offset = query.offset ?? 0;
    const effectiveEnv =
      principal.authType === 'API_KEY'
        ? principal.environment
        : query.environment;

    const fromDate =
      query.from && !Number.isNaN(Date.parse(query.from))
        ? new Date(query.from)
        : undefined;
    const toDate =
      query.to && !Number.isNaN(Date.parse(query.to))
        ? new Date(query.to)
        : undefined;

    const where: Prisma.PaymentWhereInput = {
      merchantId: principal.merchantId,
      ...(effectiveEnv ? { environment: effectiveEnv } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.currency ? { currency: query.currency } : {}),
      ...(fromDate || toDate
        ? {
            createdAt: {
              ...(fromDate ? { gte: fromDate } : {}),
              ...(toDate ? { lte: toDate } : {}),
            },
          }
        : {}),
      ...(query.search
        ? {
            OR: [
              {
                publicId: {
                  contains: query.search.trim(),
                  mode: 'insensitive',
                },
              },
              {
                referenceId: {
                  contains: query.search.trim(),
                  mode: 'insensitive',
                },
              },
            ],
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
      }),
      this.prisma.payment.count({ where }),
    ]);

    const refreshed = await Promise.all(
      rows.map((r) => this.expireOverduePaymentIfNeeded(r)),
    );

    return {
      items: refreshed.map((r) => this.serializePayment(r)),
      pagination: {
        total,
        limit,
        offset,
      },
    };
  }

  async getMerchantPaymentHistory(
    principal: MerchantPrincipal,
    identifier: string,
  ) {
    const paymentResp = await this.getMerchantPaymentByIdentifier(
      principal,
      identifier,
    );

    const [attempts, events] = await Promise.all([
      this.prisma.paymentAttempt.findMany({
        where: {
          paymentId: paymentResp.id,
          merchantId: principal.merchantId,
        },
        orderBy: { attemptNumber: 'asc' },
      }),
      this.prisma.paymentEvent.findMany({
        where: {
          paymentId: paymentResp.id,
          merchantId: principal.merchantId,
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    return {
      payment: paymentResp,
      attempts,
      events,
    };
  }

  async cancelMerchantPayment(
    principal: MerchantPrincipal,
    identifier: string,
  ): Promise<SerializedPaymentResponse> {
    const currentResp = await this.getMerchantPaymentByIdentifier(
      principal,
      identifier,
    );

    if (currentResp.provider === PaymentProviderType.ABA_STATIC_LINK && currentResp.qr_string) {
      throw new ConflictException('This ABA KHQR remains active on PayWay until it expires.');
    }

    if (currentResp.provider === PaymentProviderType.ABA_OFFICIAL_API &&
        currentResp.status === PaymentStatus.PENDING) {
      const { adapter, decryptedConfig } = await this.providersService.resolveMerchantProviderConfig(
        currentResp.merchant_id, currentResp.environment, PaymentProviderType.ABA_OFFICIAL_API, true,
      );
      let closed: boolean | undefined;
      try {
        closed = await adapter.cancelPayment?.({
          publicPaymentId: currentResp.payment_id,
          providerReference: currentResp.provider_reference,
          environment: currentResp.environment,
        }, decryptedConfig);
      } catch {
        throw new BadGatewayException('Unable to confirm cancellation with PayWay. Check the payment status before retrying.');
      }
      if (!closed) throw new ConflictException('PayWay did not confirm cancellation of this transaction.');
    }

    const updated = await this.transitionPaymentState({
      paymentId: currentResp.id,
      toStatus: PaymentStatus.CANCELLED,
      actorType:
        principal.authType === 'API_KEY'
          ? AuditActorType.API_KEY
          : AuditActorType.MERCHANT_USER,
      actorUserId: principal.userId,
      reason: 'Cancelled by merchant',
    });

    return this.serializePayment(updated);
  }

  async getMerchantPaymentMonitoring(principal: MerchantPrincipal, identifier: string) {
    const payment = await this.getMerchantPaymentByIdentifier(principal, identifier);
    const [monitorSession, latestPaymentRow, latestWebhook] = await Promise.all([
      this.prisma.paymentMonitorSession.findFirst({
        where: { paymentId: payment.id },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.payment.findUnique({
        where: { id: payment.id },
        select: {
          abaTranId: true,
          verificationStatus: true,
          browserSessionId: true,
        },
      }),
      this.prisma.webhookDelivery.findFirst({
        where: { paymentEvent: { paymentId: payment.id } },
        orderBy: { createdAt: 'desc' },
        select: { status: true, attemptCount: true, deliveredAt: true },
      }),
    ]);
    const rawEvidence =
      monitorSession?.sanitizedEvidence &&
      typeof monitorSession.sanitizedEvidence === 'object' &&
      !Array.isArray(monitorSession.sanitizedEvidence)
        ? (monitorSession.sanitizedEvidence as Record<string, unknown>)
        : null;

    const listOpts =
      rawEvidence?.listPaymentOptions &&
      typeof rawEvidence.listPaymentOptions === 'object' &&
      !Array.isArray(rawEvidence.listPaymentOptions)
        ? (rawEvidence.listPaymentOptions as Record<string, unknown>)
        : null;
    const listBody =
      listOpts?.body && typeof listOpts.body === 'object' && !Array.isArray(listOpts.body)
        ? (listOpts.body as Record<string, unknown>)
        : null;
    const listTxSummary =
      listBody?.transaction_summary &&
      typeof listBody.transaction_summary === 'object' &&
      !Array.isArray(listBody.transaction_summary)
        ? (listBody.transaction_summary as Record<string, unknown>)
        : null;
    const listOrder =
      listTxSummary?.order_details &&
      typeof listTxSummary.order_details === 'object' &&
      !Array.isArray(listTxSummary.order_details)
        ? (listTxSummary.order_details as Record<string, unknown>)
        : null;
    const listMerchant =
      listTxSummary?.merchant &&
      typeof listTxSummary.merchant === 'object' &&
      !Array.isArray(listTxSummary.merchant)
        ? (listTxSummary.merchant as Record<string, unknown>)
        : null;
    const listStatus =
      listBody?.status &&
      typeof listBody.status === 'object' &&
      !Array.isArray(listBody.status)
        ? (listBody.status as Record<string, unknown>)
        : null;
    const checkBodyData =
      rawEvidence?.body &&
      typeof rawEvidence.body === 'object' &&
      !Array.isArray(rawEvidence.body) &&
      (rawEvidence.body as Record<string, unknown>).data &&
      typeof (rawEvidence.body as Record<string, unknown>).data === 'object'
        ? ((rawEvidence.body as Record<string, unknown>).data as Record<string, unknown>)
        : null;

    const compactEvidence = rawEvidence
      ? {
          action: rawEvidence.action ?? null,
          statusCode: rawEvidence.statusCode ?? null,
          statusMessage: rawEvidence.statusMessage ?? null,
          responsePath: rawEvidence.responsePath ?? null,
          hasReceipt: Boolean(
            typeof checkBodyData?.download_receipt === 'string' &&
              checkBodyData.download_receipt.length > 0,
          ),
          ...(listOpts
            ? {
                listPaymentOptions: {
                  action: listOpts.action ?? null,
                  statusCode: listOpts.statusCode ?? null,
                  statusMessage: listOpts.statusMessage ?? null,
                  responsePath: listOpts.responsePath ?? null,
                  tranId: listStatus?.tran_id ?? null,
                  amount: listOrder?.total ?? listOrder?.amount ?? null,
                  currency: listOrder?.currency ?? null,
                  merchantName: listMerchant?.company ?? null,
                  expireInSec: listBody?.expire_in_sec ?? null,
                },
              }
            : {}),
        }
      : null;

    return {
      payment_id: payment.payment_id,
      reference_id: payment.reference_id,
      payment_status: payment.status,
      verification_status: latestPaymentRow?.verificationStatus ?? 'UNVERIFIED',
      aba_tran_id: latestPaymentRow?.abaTranId ?? null,
      browser_session_id: monitorSession?.browserSessionId ?? latestPaymentRow?.browserSessionId ?? null,
      monitoring_status: monitorSession?.status ?? null,
      webhook_delivery_status: latestWebhook?.status ?? null,
      webhook_attempt_count: latestWebhook?.attemptCount ?? 0,
      last_event_type: monitorSession?.lastEventType ?? null,
      last_checked_at: monitorSession?.lastActivityAt ?? null,
      started_at: monitorSession?.startedAt ?? null,
      completed_at: monitorSession?.completedAt ?? null,
      monitoring_error: monitorSession?.errorCode ?? null,
      monitoring_error_message: monitorSession?.errorMessage ?? null,
      observed_aba_reference: monitorSession?.observedTranId ?? null,
      observed_amount: monitorSession?.observedAmount?.toString() ?? null,
      observed_currency: monitorSession?.observedCurrency ?? null,
      sanitized_evidence: compactEvidence,
    };
  }

  async getPublicCheckoutSession(publicId: string) {
    let payment = await this.prisma.payment.findUnique({
      where: { publicId: publicId.trim() },
      include: {
        merchant: {
          select: {
            businessName: true,
            logoUrl: true,
            websiteUrl: true,
          },
        },
        apiKey: {
          select: {
            abaDisplayName: true,
          },
        },
        providerSessions: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
        monitorSessions: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (!payment) {
      throw new NotFoundException('Checkout session not found');
    }

    const refreshed = await this.expireOverduePaymentIfNeeded(payment);
    const formatted = formatStoredDecimal(refreshed.amount, refreshed.currency);
    const latestSession = payment.providerSessions[0] ?? null;
    const latestMonitorSession = payment.monitorSessions[0] ?? null;
    const monitorEvidence =
      latestMonitorSession?.sanitizedEvidence &&
      typeof latestMonitorSession.sanitizedEvidence === 'object' &&
      !Array.isArray(latestMonitorSession.sanitizedEvidence)
        ? (latestMonitorSession.sanitizedEvidence as Record<string, unknown>)
        : null;
    const abaCheckoutApproved = Boolean(
      monitorEvidence &&
        monitorEvidence.action === 'approved' &&
        monitorEvidence.statusCode === '00',
    );
    const isActionable = refreshed.status === PaymentStatus.PENDING &&
      !abaCheckoutApproved &&
      (!refreshed.expiresAt || refreshed.expiresAt.getTime() > Date.now());

    return {
      payment_id: refreshed.publicId,
      environment: refreshed.environment,
      merchant: {
        business_name: payment.apiKey?.abaDisplayName ?? payment.merchant.businessName,
        logo_url: payment.merchant.logoUrl,
        website_url: payment.merchant.websiteUrl,
      },
      reference_id: refreshed.referenceId,
      amount: formatted.numericOutput,
      amount_decimal: formatted.canonicalString,
      currency: refreshed.currency,
      description: refreshed.description,
      provider: refreshed.provider,
      status: refreshed.status,
      aba_checkout_approved: abaCheckoutApproved,
      confirmation_delayed: Boolean(
        isActionable &&
          latestMonitorSession &&
          (latestMonitorSession.status === BrowserMonitorSessionStatus.ERROR ||
            latestMonitorSession.status === BrowserMonitorSessionStatus.UNKNOWN),
      ),
      qr_string: isActionable ? refreshed.qrString : null,
      abapay_deeplink: buildAbaPayDeeplink(
        refreshed.provider,
        isActionable ? refreshed.qrString : null,
      ),
      provider_redirect_url: isActionable
        ? (latestSession?.targetUrl ?? null)
        : null,
      return_url: refreshed.returnUrl,
      capabilities: latestSession?.capabilitiesSnapshot ?? null,
      expires_at: refreshed.expiresAt ? refreshed.expiresAt.toISOString() : null,
      paid_at: refreshed.paidAt ? refreshed.paidAt.toISOString() : null,
    };
  }

  async expireOverduePaymentIfNeeded(payment: Payment): Promise<Payment> {
    if (
      payment.status === PaymentStatus.PENDING &&
      payment.expiresAt !== null &&
      payment.expiresAt.getTime() <= Date.now()
    ) {
      try {
        return await this.transitionPaymentState({
          paymentId: payment.id,
          toStatus: PaymentStatus.EXPIRED,
          actorType: AuditActorType.SYSTEM,
          reason: 'Payment session TTL elapsed',
        });
      } catch {
        return (
          (await this.prisma.payment.findUnique({
            where: { id: payment.id },
          })) ?? payment
        );
      }
    }
    return payment;
  }

  serializePayment(payment: Payment): SerializedPaymentResponse {
    const formatted = formatStoredDecimal(payment.amount, payment.currency);
    const hasActiveSession =
      payment.status !== PaymentStatus.CREATING &&
      payment.status !== PaymentStatus.FAILED;

    const qrAvailable =
      hasActiveSession &&
      (payment.provider !== PaymentProviderType.ABA_STATIC_LINK ||
        payment.status === PaymentStatus.PAID ||
        (payment.status === PaymentStatus.PENDING &&
          (payment.expiresAt?.getTime() ?? 0) > Date.now()));

    return {
      id: payment.id,
      payment_id: payment.publicId,
      merchant_id: payment.merchantId,
      environment: payment.environment,
      reference_id: payment.referenceId,
      amount: formatted.numericOutput,
      amount_decimal: formatted.canonicalString,
      currency: payment.currency,
      description: payment.description,
      provider: payment.provider,
      provider_reference: payment.providerReference,
      aba_tran_id: payment.abaTranId ?? null,
      verification_status: payment.verificationStatus ?? 'UNVERIFIED',
      browser_session_id: payment.browserSessionId ?? null,
      status: payment.status,
      checkout_url: hasActiveSession ? payment.checkoutUrl : null,
      qr_string: qrAvailable ? payment.qrString : null,
      abapay_deeplink: buildAbaPayDeeplink(
        payment.provider,
        qrAvailable ? payment.qrString : null,
      ),
      return_url: payment.returnUrl,
      expires_at:
        hasActiveSession && payment.expiresAt
          ? payment.expiresAt.toISOString()
          : null,
      paid_at: payment.paidAt ? payment.paidAt.toISOString() : null,
      created_at: payment.createdAt.toISOString(),
      updated_at: payment.updatedAt.toISOString(),
    };
  }

  private assertMerchantPermittedForEnvironment(
    status: MerchantStatus,
    environment: GatewayEnvironment,
  ): void {
    if (
      status === MerchantStatus.SUSPENDED ||
      status === MerchantStatus.REJECTED
    ) {
      throw new ForbiddenException(
        `Merchant account is ${status} and cannot create payments`,
      );
    }
    if (
      environment === GatewayEnvironment.LIVE &&
      status !== MerchantStatus.ACTIVE
    ) {
      throw new ForbiddenException(
        'LIVE payments require an ACTIVE approved merchant account',
      );
    }
  }

  private async loadPlatformPaymentSettings(): Promise<{
    limits: PlatformLimitsMap;
    ttlSeconds: number;
  }> {
    const now = Date.now();
    if (this.cachedPlatformSettings && this.cachedPlatformSettings.expiresAt > now) {
      return this.cachedPlatformSettings.value;
    }
    if (!this.platformSettingsInFlight) {
      this.platformSettingsInFlight = this.fetchPlatformPaymentSettings()
        .then((value) => {
          this.cachedPlatformSettings = {
            value,
            expiresAt: Date.now() + 15_000,
          };
          return value;
        })
        .finally(() => {
          this.platformSettingsInFlight = undefined;
        });
    }
    return this.platformSettingsInFlight;
  }

  private async fetchPlatformPaymentSettings(): Promise<{
    limits: PlatformLimitsMap;
    ttlSeconds: number;
  }> {
    const rows = await this.prisma.systemSetting.findMany({
      where: {
        key: {
          in: [
            'platform.transaction_limits',
            'platform.payment_default_ttl_seconds',
          ],
        },
      },
    });

    let limits = DEFAULT_PLATFORM_LIMITS;
    let ttlSeconds = 900;

    for (const row of rows) {
      if (
        row.key === 'platform.transaction_limits' &&
        row.value &&
        typeof row.value === 'object'
      ) {
        limits = row.value as unknown as PlatformLimitsMap;
      }
      if (
        row.key === 'platform.payment_default_ttl_seconds' &&
        typeof row.value === 'number' &&
        row.value >= 60
      ) {
        ttlSeconds = row.value;
      }
    }

    return { limits, ttlSeconds };
  }

  private async scheduleExpiryCheckJob(
    paymentId: string,
    delayMs: number,
  ): Promise<void> {
    try {
      const queue = this.redis.getQueue(SAKURAPAY_QUEUES.PAYMENT_EXPIRY);
      if (queue) {
        await queue.add(
          'expire-payment',
          { paymentId },
          {
            jobId: `expire-${paymentId}`,
            delay: Math.max(delayMs, 1000),
          },
        );
      }
    } catch (err) {
      this.logger.warn(
        `Unable to enqueue delayed expiry job for ${paymentId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
