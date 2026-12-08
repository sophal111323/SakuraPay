import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditActorType,
  GatewayEnvironment,
  type MerchantPaymentSetting,
  type Payment,
  PaymentProviderType,
  PaymentStatus,
  Prisma,
  VerificationOutcome,
  VerificationSource,
} from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.module';
import { RedisService } from '../../common/redis/redis.module';
import { EncryptionService } from '../../common/security/encryption.service';
import { AuditService } from '../audit/audit.module';
import type { MerchantPrincipal } from '../auth/auth.guards';
import {
  decimalsExactlyEqual,
  formatStoredDecimal,
} from '../payments/money.util';
import { PaymentsService } from '../payments/payments.service';
import {
  MockPaymentProvider,
  type MockProviderConfig,
} from '../providers/mock-payment.provider';
import { ProvidersService } from '../providers/providers.module';

export interface ProcessCallbackInput {
  readonly providerSlug: string;
  readonly ingressToken: string;
  readonly rawBody: Buffer;
  readonly parsedBody: Record<string, unknown>;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly ipAddress?: string;
}

export interface VerificationResultSummary {
  readonly duplicate: boolean;
  readonly paymentId: string;
  readonly status: PaymentStatus;
  readonly outcome: VerificationOutcome;
  readonly verificationId?: string;
}

@Injectable()
export class VerificationService {
  private readonly logger = new Logger(VerificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly providersService: ProvidersService,
    private readonly paymentsService: PaymentsService,
    private readonly auditService: AuditService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  async handleIncomingCallback(
    input: ProcessCallbackInput,
  ): Promise<VerificationResultSummary> {
    const providerType = this.mapSlugToProviderType(input.providerSlug);
    const setting = await this.prisma.merchantPaymentSetting.findUnique({
      where: { webhookIngressToken: input.ingressToken.trim() },
    });

    if (!setting || setting.provider !== providerType || !setting.isEnabled) {
      throw new NotFoundException('Callback endpoint is inactive or unknown');
    }

    const adapter = this.providersService.getProviderAdapter(providerType);
    const decryptedConfig = JSON.parse(
      this.encryption.decryptText(setting.encryptedConfig),
    ) as Record<string, unknown>;

    const verified = await adapter.verifyNotification(
      {
        rawBody: input.rawBody,
        headers: input.headers,
        parsedBody: input.parsedBody,
        environment: setting.environment,
      },
      decryptedConfig,
    );

    if (!verified.supported) {
      await this.auditService.record({
        merchantId: setting.merchantId,
        actorType: AuditActorType.SYSTEM,
        action: 'verification.callback.unsupported_provider',
        entityType: 'MerchantPaymentSetting',
        entityId: setting.id,
        ipAddress: input.ipAddress,
        metadata: { provider: providerType, reason: verified.reason },
      });
      throw new UnprocessableEntityException({
        success: false,
        error: {
          code: 'UNSUPPORTED_VERIFICATION_SOURCE',
          message: verified.reason,
        },
      });
    }

    if (!verified.signatureValid) {
      await this.recordFailedSignatureAttempt(
        setting,
        input.parsedBody,
        verified.reason,
        input.ipAddress,
      );
      throw new UnauthorizedException({
        success: false,
        error: {
          code: 'INVALID_CALLBACK_SIGNATURE',
          message: verified.reason,
        },
      });
    }

    if (!verified.providerEventId) {
      throw new BadRequestException(
        'Verified callback missing unique provider event ID',
      );
    }

    const payment = await this.resolveTargetPayment(setting, {
      publicPaymentId: verified.publicPaymentId,
      providerReference: verified.providerReference,
    });
    const providerEventId = providerType + ':' + payment.id + ':' +
      createHash('sha256').update(verified.providerEventId).digest('hex');
    const existingVerification =
      await this.prisma.paymentVerification.findUnique({
        where: { providerEventId },
        include: { payment: true },
      });

    if (existingVerification) {
      return {
        duplicate: true,
        paymentId: existingVerification.payment.publicId,
        status: existingVerification.payment.status,
        outcome: VerificationOutcome.DUPLICATE_IGNORED,
        verificationId: existingVerification.id,
      };
    }

    const source =
      providerType === PaymentProviderType.MOCK
        ? VerificationSource.MOCK_CALLBACK
        : VerificationSource.PROVIDER_WEBHOOK;

    return this.evaluateAndApplyVerification({
      payment,
      source,
      providerEventId,
      normalizedStatus:
        verified.normalizedStatus ?? PaymentStatus.REVIEW_REQUIRED,
      observedAmount: verified.observedAmount,
      observedCurrency: verified.observedCurrency,
      redactedEvidence: {
        provider: providerType,
        providerEventId: verified.providerEventId,
        providerReference: verified.providerReference,
        observedAmount: verified.observedAmount,
        observedCurrency: verified.observedCurrency,
        normalizedStatus: verified.normalizedStatus,
      },
      ipAddress: input.ipAddress,
    });
  }

  async runAuthorizedStatusCheck(paymentId: string): Promise<{
    checked: boolean;
    reason: string;
    status?: PaymentStatus;
    approvalObserved?: boolean;
  }> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
    });
    if (!payment) {
      return { checked: false, reason: 'Payment not found' };
    }

    const canReconcile = payment.provider === PaymentProviderType.ABA_OFFICIAL_API &&
      (payment.status === PaymentStatus.EXPIRED || payment.status === PaymentStatus.CANCELLED);
    if (payment.status !== PaymentStatus.PENDING && !canReconcile) {
      return {
        checked: false,
        reason: `Payment is already in ${payment.status} state`,
        status: payment.status,
      };
    }

    // Never poll undocumented ABA static-link endpoints
    if (payment.provider === PaymentProviderType.ABA_STATIC_LINK) {
      return {
        checked: false,
        reason:
          'Skipped status poll: ABA Static Merchant Links have no authorized status API',
        status: payment.status,
      };
    }

    const setting = await this.prisma.merchantPaymentSetting.findUnique({
      where: {
        merchantId_environment_provider: {
          merchantId: payment.merchantId,
          environment: payment.environment,
          provider: payment.provider,
        },
      },
    });

    if (!setting || (!setting.isEnabled && payment.provider !== PaymentProviderType.ABA_OFFICIAL_API)) {
      return {
        checked: false,
        reason: 'Merchant provider configuration is disabled or missing',
      };
    }

    const adapter = this.providersService.getProviderAdapter(payment.provider);
    const decryptedConfig = JSON.parse(
      this.encryption.decryptText(setting.encryptedConfig),
    ) as Record<string, unknown>;

    const queryResult = await adapter.getPaymentStatus(
      {
        publicPaymentId: payment.publicId,
        providerReference: payment.providerReference,
        environment: payment.environment,
      },
      decryptedConfig,
    );

    if (!queryResult.supported || !queryResult.normalizedStatus) {
      return { checked: false, reason: queryResult.reason };
    }

    if (canReconcile && queryResult.normalizedStatus !== PaymentStatus.PAID) {
      return { checked: true, reason: queryResult.reason, status: payment.status };
    }
    if (queryResult.normalizedStatus === PaymentStatus.PENDING) {
      const refreshed =
        await this.paymentsService.expireOverduePaymentIfNeeded(payment);
      return {
        checked: true,
        reason: queryResult.reason,
        status: refreshed.status,
      };
    }

    const applied = await this.evaluateAndApplyVerification({
      payment,
      source: VerificationSource.PROVIDER_QUERY,
      providerEventId: `poll:${payment.id}:${queryResult.normalizedStatus}`,
      normalizedStatus: queryResult.normalizedStatus,
      observedAmount: queryResult.observedAmount ?? null,
      observedCurrency: queryResult.observedCurrency ?? null,
      redactedEvidence: {
        source: 'PROVIDER_QUERY',
        rawStatus: queryResult.rawStatus ?? null,
        reason: queryResult.reason,
      },
    });

    return {
      checked: true,
      reason: queryResult.reason,
      status: applied.status,
      approvalObserved: queryResult.normalizedStatus === PaymentStatus.PAID,
    };
  }

  async listMerchantPaymentVerifications(
    principal: MerchantPrincipal,
    paymentIdentifier: string,
  ) {
    const payment = await this.paymentsService.getMerchantPaymentByIdentifier(
      principal,
      paymentIdentifier,
    );

    return this.prisma.paymentVerification.findMany({
      where: {
        paymentId: payment.id,
        merchantId: principal.merchantId,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async simulateMockCallbackForSandbox(
    principal: MerchantPrincipal,
    params: {
      paymentId: string;
      status: string;
      amount?: string;
      currency?: string;
      eventId?: string;
    },
    ipAddress?: string,
  ): Promise<VerificationResultSummary> {
    const setting = await this.prisma.merchantPaymentSetting.findUnique({
      where: {
        merchantId_environment_provider: {
          merchantId: principal.merchantId,
          environment: GatewayEnvironment.TEST,
          provider: PaymentProviderType.MOCK,
        },
      },
    });

    if (!setting || !setting.isEnabled || !setting.webhookIngressToken) {
      throw new ForbiddenException(
        'MockPaymentProvider is not enabled in TEST mode for this merchant',
      );
    }

    const payment = await this.paymentsService.getMerchantPaymentByIdentifier(
      principal,
      params.paymentId,
    );
    if (payment.environment !== GatewayEnvironment.TEST) {
      throw new ForbiddenException(
        'Sandbox callback simulation is strictly restricted to TEST payments',
      );
    }

    const decrypted = JSON.parse(
      this.encryption.decryptText(setting.encryptedConfig),
    ) as MockProviderConfig;

    const payloadObj = {
      eventId: params.eventId ?? `evt_sim_${randomUUID()}`,
      paymentId: payment.payment_id,
      providerReference: payment.provider_reference,
      status: params.status,
      amount: params.amount ?? payment.amount_decimal,
      currency: params.currency ?? payment.currency,
    };

    const rawBody = Buffer.from(JSON.stringify(payloadObj), 'utf8');
    const timestamp = String(Date.now());
    const signature = MockPaymentProvider.computeSignature(
      decrypted.signingSecret,
      timestamp,
      rawBody,
    );

    return this.handleIncomingCallback({
      providerSlug: 'mock',
      ingressToken: setting.webhookIngressToken,
      rawBody,
      parsedBody: payloadObj,
      headers: {
        'x-mock-signature': signature,
        'x-mock-timestamp': timestamp,
      },
      ipAddress,
    });
  }

  private async evaluateAndApplyVerification(params: {
    payment: Payment;
    source: VerificationSource;
    providerEventId: string;
    normalizedStatus: PaymentStatus;
    observedAmount: string | null;
    observedCurrency: string | null;
    redactedEvidence: Prisma.InputJsonValue;
    ipAddress?: string;
  }): Promise<VerificationResultSummary> {
    const {
      source,
      providerEventId,
      normalizedStatus,
      observedAmount,
      observedCurrency,
      redactedEvidence,
      ipAddress,
    } = params;

    // Ensure overdue PENDING payment is marked EXPIRED first so late arrivals are detected accurately
    let currentPayment = params.payment;
    if (
      currentPayment.status === PaymentStatus.PENDING &&
      currentPayment.expiresAt !== null &&
      currentPayment.expiresAt.getTime() <= Date.now()
    ) {
      currentPayment =
        await this.paymentsService.expireOverduePaymentIfNeeded(currentPayment);
    }

    const currencyMatched =
      observedCurrency !== null &&
      observedCurrency.trim().toUpperCase() === currentPayment.currency;
    const amountMatched =
      observedAmount !== null &&
      decimalsExactlyEqual(currentPayment.amount, observedAmount);

    const observedDecimal =
      observedAmount && /^\d+(\.\d+)?$/.test(observedAmount.trim())
        ? new Prisma.Decimal(observedAmount.trim())
        : null;

    try {
      const summary = await this.prisma.$transaction(async (tx) => {
        const lockedPayment = await tx.payment.findUniqueOrThrow({
          where: { id: currentPayment.id },
        });

        // Already settled PAID -> record duplicate notification safely without double-completing
        if (lockedPayment.status === PaymentStatus.PAID) {
          const dupVer = await tx.paymentVerification.create({
            data: {
              paymentId: lockedPayment.id,
              merchantId: lockedPayment.merchantId,
              source,
              providerEventId,
              observedAmount: observedDecimal,
              observedCurrency,
              signatureValid: true,
              amountMatched,
              currencyMatched,
              outcome: VerificationOutcome.DUPLICATE_IGNORED,
              redactedEvidence,
            },
          });

          return {
            duplicate: true,
            paymentId: lockedPayment.publicId,
            status: lockedPayment.status,
            outcome: VerificationOutcome.DUPLICATE_IGNORED,
            verificationId: dupVer.id,
          };
        }

        // Case 1: Late payment arriving after EXPIRED (or CANCELLED)
        if (
          lockedPayment.status === PaymentStatus.EXPIRED ||
          lockedPayment.status === PaymentStatus.CANCELLED
        ) {
          const ver = await tx.paymentVerification.create({
            data: {
              paymentId: lockedPayment.id,
              merchantId: lockedPayment.merchantId,
              source,
              providerEventId,
              observedAmount: observedDecimal,
              observedCurrency,
              signatureValid: true,
              amountMatched,
              currencyMatched,
              outcome: VerificationOutcome.LATE_PAYMENT_REVIEW,
              redactedEvidence,
            },
          });

          let finalStatus: PaymentStatus = lockedPayment.status;
          if (lockedPayment.status === PaymentStatus.EXPIRED) {
            const transitioned =
              await this.paymentsService.transitionPaymentState({
                paymentId: lockedPayment.id,
                toStatus: PaymentStatus.REVIEW_REQUIRED,
                actorType: AuditActorType.SYSTEM,
                reason:
                  'Authorized payment notification arrived after session expiry',
                tx,
              });
            finalStatus = transitioned.status;
          } else {
            await this.auditService.record(
              {
                merchantId: lockedPayment.merchantId,
                actorType: AuditActorType.SYSTEM,
                action: 'verification.late_on_cancelled_payment',
                entityType: 'Payment',
                entityId: lockedPayment.id,
                ipAddress,
                metadata: { verificationId: ver.id, providerEventId },
              },
              tx,
            );
          }

          return {
            duplicate: false,
            paymentId: lockedPayment.publicId,
            status: finalStatus,
            outcome: VerificationOutcome.LATE_PAYMENT_REVIEW,
            verificationId: ver.id,
          };
        }

        // Case 2: Provider reported PAID, verify exact amount + currency match
        if (normalizedStatus === PaymentStatus.PAID) {
          if (!amountMatched || !currencyMatched) {
            const mismatchVer = await tx.paymentVerification.create({
              data: {
                paymentId: lockedPayment.id,
                merchantId: lockedPayment.merchantId,
                source,
                providerEventId,
                observedAmount: observedDecimal,
                observedCurrency,
                signatureValid: true,
                amountMatched,
                currencyMatched,
                outcome: VerificationOutcome.MISMATCH_REVIEW,
                redactedEvidence,
              },
            });

            const expectedFormatted = formatStoredDecimal(
              lockedPayment.amount,
              lockedPayment.currency,
            );

            const reviewPayment =
              await this.paymentsService.transitionPaymentState({
                paymentId: lockedPayment.id,
                toStatus: PaymentStatus.REVIEW_REQUIRED,
                actorType: AuditActorType.SYSTEM,
                reason: `Settlement mismatch: expected ${expectedFormatted.canonicalString} ${lockedPayment.currency}, received ${observedAmount ?? 'null'} ${observedCurrency ?? 'null'}`,
                tx,
              });

            return {
              duplicate: false,
              paymentId: reviewPayment.publicId,
              status: reviewPayment.status,
              outcome: VerificationOutcome.MISMATCH_REVIEW,
              verificationId: mismatchVer.id,
            };
          }

          // Exact verified match -> transition PENDING -> PAID
          const paidVer = await tx.paymentVerification.create({
            data: {
              paymentId: lockedPayment.id,
              merchantId: lockedPayment.merchantId,
              source,
              providerEventId,
              observedAmount: observedDecimal,
              observedCurrency,
              signatureValid: true,
              amountMatched: true,
              currencyMatched: true,
              outcome: VerificationOutcome.VERIFIED_PAID,
              redactedEvidence,
            },
          });

          const settled = await this.paymentsService.transitionPaymentState({
            paymentId: lockedPayment.id,
            toStatus: PaymentStatus.PAID,
            settlementEvidence: {
              verificationId: paidVer.id,
              observedAmount: observedAmount!,
              observedCurrency: observedCurrency!,
            },
            actorType: AuditActorType.SYSTEM,
            reason: 'Verified provider settlement notification',
            tx,
          });

          return {
            duplicate: false,
            paymentId: settled.publicId,
            status: settled.status,
            outcome: VerificationOutcome.VERIFIED_PAID,
            verificationId: paidVer.id,
          };
        }

        // Case 3: Provider reported FAILED / CANCELLED / EXPIRED
        if (
          normalizedStatus === PaymentStatus.FAILED ||
          normalizedStatus === PaymentStatus.CANCELLED ||
          normalizedStatus === PaymentStatus.EXPIRED
        ) {
          const failVer = await tx.paymentVerification.create({
            data: {
              paymentId: lockedPayment.id,
              merchantId: lockedPayment.merchantId,
              source,
              providerEventId,
              observedAmount: observedDecimal,
              observedCurrency,
              signatureValid: true,
              amountMatched,
              currencyMatched,
              outcome: VerificationOutcome.PROVIDER_FAILED,
              redactedEvidence,
            },
          });

          const updated = await this.paymentsService.transitionPaymentState({
            paymentId: lockedPayment.id,
            toStatus: normalizedStatus,
            actorType: AuditActorType.SYSTEM,
            reason: `Provider reported ${normalizedStatus}`,
            tx,
          });

          return {
            duplicate: false,
            paymentId: updated.publicId,
            status: updated.status,
            outcome: VerificationOutcome.PROVIDER_FAILED,
            verificationId: failVer.id,
          };
        }

        // Case 4: Unknown / REVIEW_REQUIRED status from provider
        const reviewVer = await tx.paymentVerification.create({
          data: {
            paymentId: lockedPayment.id,
            merchantId: lockedPayment.merchantId,
            source,
            providerEventId,
            observedAmount: observedDecimal,
            observedCurrency,
            signatureValid: true,
            amountMatched,
            currencyMatched,
            outcome: VerificationOutcome.MISMATCH_REVIEW,
            redactedEvidence,
          },
        });

        let nextStatus: PaymentStatus = lockedPayment.status;
        if (lockedPayment.status === PaymentStatus.PENDING) {
          const rev = await this.paymentsService.transitionPaymentState({
            paymentId: lockedPayment.id,
            toStatus: PaymentStatus.REVIEW_REQUIRED,
            actorType: AuditActorType.SYSTEM,
            reason: 'Unrecognized provider status routed for manual review',
            tx,
          });
          nextStatus = rev.status;
        }

        return {
          duplicate: false,
          paymentId: lockedPayment.publicId,
          status: nextStatus,
          outcome: VerificationOutcome.MISMATCH_REVIEW,
          verificationId: reviewVer.id,
        };
      });

      if (!summary.duplicate && this.redis) {
        void this.redis.publishPaymentEvent({
          paymentId: currentPayment.id,
          publicPaymentId: currentPayment.publicId,
          merchantId: currentPayment.merchantId,
          status: summary.status,
          timestamp: new Date().toISOString(),
        });
      }

      return summary;
    } catch (err) {
      // Handle race condition where two identical providerEventId requests hit DB simultaneously
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const existing = await this.prisma.paymentVerification.findUnique({
          where: { providerEventId },
          include: { payment: true },
        });
        if (existing) {
          return {
            duplicate: true,
            paymentId: existing.payment.publicId,
            status: existing.payment.status,
            outcome: VerificationOutcome.DUPLICATE_IGNORED,
            verificationId: existing.id,
          };
        }
      }
      this.logger.error(
        `Verification transaction failed for payment ${currentPayment.publicId}: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw err;
    }
  }

  private async resolveTargetPayment(
    setting: MerchantPaymentSetting,
    identifiers: {
      publicPaymentId: string | null;
      providerReference: string | null;
    },
  ): Promise<Payment> {
    if (!identifiers.publicPaymentId && !identifiers.providerReference) {
      throw new BadRequestException(
        'Callback payload missing payment reference identifier',
      );
    }

    const payment = await this.prisma.payment.findFirst({
      where: {
        merchantId: setting.merchantId,
        environment: setting.environment,
        provider: setting.provider,
        ...(identifiers.publicPaymentId ? { publicId: identifiers.publicPaymentId } : {}),
        ...(identifiers.providerReference ? { providerReference: identifiers.providerReference } : {}),
      },
    });

    if (!payment) {
      throw new NotFoundException(
        'No matching merchant payment found for callback reference',
      );
    }
    return payment;
  }

  private async recordFailedSignatureAttempt(
    setting: MerchantPaymentSetting,
    parsedBody: Record<string, unknown>,
    reason: string,
    ipAddress?: string,
  ): Promise<void> {
    const candidatePublicId =
      typeof parsedBody['paymentId'] === 'string'
        ? parsedBody['paymentId']
        : null;

    if (candidatePublicId) {
      const targetPayment = await this.prisma.payment.findFirst({
        where: {
          publicId: candidatePublicId,
          merchantId: setting.merchantId,
          environment: setting.environment,
        },
      });

      if (targetPayment) {
        await this.prisma.paymentVerification.create({
          data: {
            paymentId: targetPayment.id,
            merchantId: setting.merchantId,
            source:
              setting.provider === PaymentProviderType.MOCK
                ? VerificationSource.MOCK_CALLBACK
                : VerificationSource.PROVIDER_WEBHOOK,
            providerEventId: `rejected_sig:${randomUUID()}`,
            signatureValid: false,
            amountMatched: false,
            currencyMatched: false,
            outcome: VerificationOutcome.REJECTED_SIGNATURE,
            redactedEvidence: { reason },
          },
        });
      }
    }

    await this.auditService.record({
      merchantId: setting.merchantId,
      actorType: AuditActorType.SYSTEM,
      action: 'security.callback.signature_rejected',
      entityType: 'MerchantPaymentSetting',
      entityId: setting.id,
      ipAddress,
      metadata: {
        provider: setting.provider,
        environment: setting.environment,
        reason,
      },
    });
  }

  private mapSlugToProviderType(slug: string): PaymentProviderType {
    switch (slug.trim().toLowerCase()) {
      case 'mock':
        return PaymentProviderType.MOCK;
      case 'aba':
      case 'aba-static':
        return PaymentProviderType.ABA_STATIC_LINK;
      case 'aba-payway':
        return PaymentProviderType.ABA_OFFICIAL_API;
      default:
        throw new NotFoundException(`Unknown callback provider: ${slug}`);
    }
  }
}
