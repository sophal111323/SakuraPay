import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  GatewayEnvironment,
  LinkFormatType,
  PaymentProviderType,
  PaymentStatus,
  ProviderConnectionStatus,
  VerificationCapability,
} from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AppEnv } from '../../config/env.schema';
import {
  type CreateProviderPaymentInput,
  type CreateProviderPaymentResult,
  type PaymentProvider,
  type ProviderCapabilities,
  type ProviderStatusQueryInput,
  type ProviderStatusQueryResult,
  type ProviderValidationResult,
  type VerifyProviderNotificationInput,
  type VerifyProviderNotificationResult,
} from './payment-provider.interface';

export interface MockProviderConfig {
  readonly signingSecret: string;
  readonly simulateCreateFailure?: boolean;
}

const MOCK_CAPABILITIES: ProviderCapabilities = {
  supportsDynamicAmount: true,
  supportsNativeQrString: true,
  supportsHostedRedirect: true,
  supportsAutomatedStatusQuery: true,
  supportsAuthorizedWebhook: true,
  verificationCapability: VerificationCapability.API_POLL_AND_WEBHOOK,
  limitations: [
    'Restricted strictly to TEST sandbox environment; never processes real funds.',
  ],
};

@Injectable()
export class MockPaymentProvider implements PaymentProvider<MockProviderConfig> {
  readonly providerType = PaymentProviderType.MOCK;
  private readonly nodeEnv: AppEnv['NODE_ENV'];

  constructor(private readonly configService: ConfigService<AppEnv, true>) {
    this.nodeEnv = this.configService.get('NODE_ENV', { infer: true });
  }

  validateConfiguration(
    config: MockProviderConfig,
    environment: GatewayEnvironment,
  ): ProviderValidationResult {
    if (environment === GatewayEnvironment.LIVE) {
      return {
        valid: false,
        connectionStatus: ProviderConnectionStatus.INVALID,
        capabilities: MOCK_CAPABILITIES,
        errors: [
          'MockPaymentProvider is strictly forbidden in the LIVE environment.',
        ],
        warnings: [],
      };
    }

    if (!config.signingSecret || config.signingSecret.trim().length < 16) {
      return {
        valid: false,
        connectionStatus: ProviderConnectionStatus.INVALID,
        capabilities: MOCK_CAPABILITIES,
        errors: [
          'MockProvider signingSecret must be at least 16 characters.',
        ],
        warnings: [],
      };
    }

    return {
      valid: true,
      linkFormat: LinkFormatType.MOCK_LINK,
      maskedDisplayUrl: 'mock://sandbox-khqr-simulator',
      connectionStatus: ProviderConnectionStatus.ACTIVE_VERIFIED,
      capabilities: MOCK_CAPABILITIES,
      errors: [],
      warnings:
        this.nodeEnv === 'production'
          ? ['MockPaymentProvider sandbox active in TEST mode only.']
          : [],
    };
  }

  async createPayment(
    input: CreateProviderPaymentInput,
    config: MockProviderPaymentConfigAlias,
  ): Promise<CreateProviderPaymentResult> {
    const validation = this.validateConfiguration(config, input.environment);
    if (!validation.valid) {
      return {
        accepted: false,
        initialStatus: PaymentStatus.FAILED,
        providerReference: null,
        checkoutUrl: null,
        targetRedirectUrl: null,
        qrString: null,
        capabilitiesSnapshot: MOCK_CAPABILITIES,
        errorCode: 'MOCK_CONFIG_INVALID',
        errorMessage: validation.errors[0] ?? 'Invalid mock configuration',
      };
    }

    if (config.simulateCreateFailure) {
      return {
        accepted: false,
        initialStatus: PaymentStatus.FAILED,
        providerReference: null,
        checkoutUrl: null,
        targetRedirectUrl: null,
        qrString: null,
        capabilitiesSnapshot: MOCK_CAPABILITIES,
        errorCode: 'MOCK_PROVIDER_SIMULATED_ERROR',
        errorMessage: 'Simulated upstream provider creation error',
      };
    }

    const providerReference = `MOCK-REF-${input.publicPaymentId}`;
    const checkoutUrl = `${input.hostedCheckoutBaseUrl.replace(/\/$/, '')}/checkout/${input.publicPaymentId}`;
    const qrString = `00020101021229300012kh.sakurapay0110${input.publicPaymentId}5303${input.currency === 'USD' ? '840' : '116'}54${String(input.amountDecimalString.length).padStart(2, '0')}${input.amountDecimalString}5802KH6304MOCK`;

    return {
      accepted: true,
      initialStatus: PaymentStatus.PENDING,
      providerReference,
      checkoutUrl,
      targetRedirectUrl: checkoutUrl,
      qrString,
      capabilitiesSnapshot: MOCK_CAPABILITIES,
    };
  }

  async getPaymentStatus(
    query: ProviderStatusQueryInput,
    config: MockProviderConfig,
  ): Promise<ProviderStatusQueryResult> {
    if (query.environment === GatewayEnvironment.LIVE || !config.signingSecret) {
      return {
        supported: false,
        normalizedStatus: null,
        reason: 'MockPaymentProvider status check is only valid in TEST mode.',
      };
    }

    return {
      supported: true,
      normalizedStatus: PaymentStatus.PENDING,
      rawStatus: 'PENDING',
      reason: 'Mock sandbox session active; awaiting signed test callback.',
    };
  }

  async verifyNotification(
    input: VerifyProviderNotificationInput,
    config: MockProviderConfig,
  ): Promise<VerifyProviderNotificationResult> {
    if (input.environment === GatewayEnvironment.LIVE) {
      return {
        supported: false,
        signatureValid: false,
        providerEventId: null,
        providerReference: null,
        publicPaymentId: null,
        normalizedStatus: null,
        observedAmount: null,
        observedCurrency: null,
        reason: 'Mock callbacks are rejected in LIVE environment.',
      };
    }

    const sigHeader = input.headers['x-mock-signature'];
    const providedSig = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
    const tsHeader = input.headers['x-mock-timestamp'];
    const providedTs = Array.isArray(tsHeader) ? tsHeader[0] : tsHeader;

    if (!providedSig || !providedTs) {
      return {
        supported: true,
        signatureValid: false,
        providerEventId: null,
        providerReference: null,
        publicPaymentId: null,
        normalizedStatus: null,
        observedAmount: null,
        observedCurrency: null,
        reason: 'Missing X-Mock-Signature or X-Mock-Timestamp header.',
      };
    }

    const tsNum = Number(providedTs);
    if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > 5 * 60_000) {
      return {
        supported: true,
        signatureValid: false,
        providerEventId: null,
        providerReference: null,
        publicPaymentId: null,
        normalizedStatus: null,
        observedAmount: null,
        observedCurrency: null,
        reason: 'Callback timestamp outside 5-minute replay tolerance window.',
      };
    }

    if (!/^[0-9a-f]{64}$/i.test(providedSig)) {
      return {
        supported: true,
        signatureValid: false,
        providerEventId: null,
        providerReference: null,
        publicPaymentId: null,
        normalizedStatus: null,
        observedAmount: null,
        observedCurrency: null,
        reason: 'Malformed HMAC-SHA256 signature format.',
      };
    }

    const expectedHex = MockPaymentProvider.computeSignature(
      config.signingSecret,
      providedTs,
      input.rawBody,
    );
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const providedBuf = Buffer.from(providedSig, 'hex');

    if (
      expectedBuf.length !== providedBuf.length ||
      expectedBuf.length === 0 ||
      !timingSafeEqual(expectedBuf, providedBuf)
    ) {
      return {
        supported: true,
        signatureValid: false,
        providerEventId: null,
        providerReference: null,
        publicPaymentId: null,
        normalizedStatus: null,
        observedAmount: null,
        observedCurrency: null,
        reason: 'Invalid HMAC-SHA256 callback signature.',
      };
    }

    const body = input.parsedBody;
    const rawStatus =
      typeof body['status'] === 'string' ? body['status'] : 'UNKNOWN';

    return {
      supported: true,
      signatureValid: true,
      providerEventId:
        typeof body['eventId'] === 'string' ? body['eventId'] : null,
      providerReference:
        typeof body['providerReference'] === 'string'
          ? body['providerReference']
          : null,
      publicPaymentId:
        typeof body['paymentId'] === 'string' ? body['paymentId'] : null,
      normalizedStatus: this.normalizeProviderStatus(rawStatus),
      observedAmount:
        typeof body['amount'] === 'string'
          ? body['amount']
          : typeof body['amount'] === 'number'
            ? body['amount'].toString()
            : null,
      observedCurrency:
        typeof body['currency'] === 'string' ? body['currency'] : null,
      reason: 'Authenticated MockPaymentProvider callback verified.',
    };
  }

  normalizeProviderStatus(rawProviderStatus: string): PaymentStatus {
    switch (rawProviderStatus.trim().toUpperCase()) {
      case 'SUCCESS':
      case 'PAID':
      case 'APPROVED':
        return PaymentStatus.PAID;
      case 'PENDING':
        return PaymentStatus.PENDING;
      case 'FAILED':
      case 'DECLINED':
        return PaymentStatus.FAILED;
      case 'EXPIRED':
        return PaymentStatus.EXPIRED;
      case 'CANCELLED':
        return PaymentStatus.CANCELLED;
      default:
        return PaymentStatus.REVIEW_REQUIRED;
    }
  }

  static computeSignature(
    signingSecret: string,
    timestampMs: string,
    rawBody: Buffer | string,
  ): string {
    const hmac = createHmac('sha256', signingSecret);
    hmac.update(`${timestampMs}.`, 'utf8');
    hmac.update(typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody);
    return hmac.digest('hex');
  }
}

type MockProviderPaymentConfigAlias = MockProviderConfig;
