import { Injectable } from '@nestjs/common';
import {
  Currency,
  GatewayEnvironment,
  PaymentProviderType,
  PaymentStatus,
  Prisma,
  ProviderConnectionStatus,
  VerificationCapability,
} from '@prisma/client';
import { createHmac } from 'node:crypto';
import { payWayAmount as amount, validKhqr } from './payway-khqr';
import type {
  CreateProviderPaymentInput,
  CreateProviderPaymentResult,
  PaymentProvider,
  ProviderCapabilities,
  ProviderStatusQueryInput,
  ProviderStatusQueryResult,
  ProviderValidationResult,
  VerifyProviderNotificationResult,
} from './payment-provider.interface';

export interface AbaOfficialApiConfig {
  readonly paywayMerchantId: string;
  readonly paywayApiKey: string;
}

const BASE_URLS: Record<GatewayEnvironment, string> = {
  TEST: 'https://checkout-sandbox.payway.com.kh',
  LIVE: 'https://checkout.payway.com.kh',
};
const CAPABILITIES: ProviderCapabilities = {
  supportsDynamicAmount: true,
  supportsNativeQrString: true,
  supportsHostedRedirect: false,
  supportsAutomatedStatusQuery: true,
  supportsAuthorizedWebhook: false,
  verificationCapability: VerificationCapability.API_POLL,
  limitations: ['PayWay access and eligible payment apps depend on the merchant outlet and environment.'],
};

function requestTime(now: Date): string {
  return now.toISOString().replace(/\D/g, '').slice(0, 14);
}

function sign(key: string, fields: readonly (string | number)[]): string {
  return createHmac('sha512', key).update(fields.join(''), 'utf8').digest('base64');
}

interface PayWayResponse {
  readonly status?: { code?: unknown; tran_id?: unknown; merchant_id?: unknown };
  readonly qrString?: unknown;
  readonly amount?: unknown;
  readonly currency?: unknown;
  readonly data?: {
    payment_status?: unknown;
    payment_status_code?: unknown;
    payment_amount?: unknown;
    payment_currency?: unknown;
    refund_amount?: unknown;
  };
}

@Injectable()
export class AbaOfficialApiProvider implements PaymentProvider<AbaOfficialApiConfig> {
  readonly providerType = PaymentProviderType.ABA_OFFICIAL_API;

  validateConfiguration(config: AbaOfficialApiConfig): ProviderValidationResult {
    const valid =
      typeof config.paywayMerchantId === 'string' &&
      /^[A-Za-z0-9._-]{1,30}$/.test(config.paywayMerchantId) &&
      typeof config.paywayApiKey === 'string' &&
      config.paywayApiKey.trim().length > 0 &&
      config.paywayApiKey.length <= 512;
    return {
      valid,
      connectionStatus: valid ? ProviderConnectionStatus.UNTESTED : ProviderConnectionStatus.INVALID,
      capabilities: CAPABILITIES,
      errors: valid ? [] : ['A PayWay merchant ID and API key are required.'],
      warnings: valid ? CAPABILITIES.limitations : [],
    };
  }

  async createPayment(
    input: CreateProviderPaymentInput,
    config: AbaOfficialApiConfig,
  ): Promise<CreateProviderPaymentResult> {
    const failed: CreateProviderPaymentResult = {
      accepted: false,
      initialStatus: PaymentStatus.FAILED,
      providerReference: null,
      checkoutUrl: null,
      targetRedirectUrl: null,
      qrString: null,
      capabilitiesSnapshot: CAPABILITIES,
    };
    if (!this.validateConfiguration(config).valid) {
      return { ...failed, errorCode: 'PAYWAY_CONFIG_INVALID', errorMessage: 'PayWay credentials are missing or invalid.' };
    }
    const now = new Date();
    const reqTime = requestTime(now);
    const tranId = input.paymentId.replace(/-/g, '').slice(0, 20);
    const lifetime = Math.min(43200, Math.max(3, Math.ceil((input.expiresAt.getTime() - now.getTime()) / 60000)));
    const purchaseType = 'purchase';
    const paymentOption = 'abapay_khqr';
    const template = 'template3_color';
    // PayWay signs the amount in the same representation used in the JSON request.
    const paymentAmount = Number(input.amountDecimalString);
    if (!Number.isFinite(paymentAmount) || input.amountDecimalString.length > 13 ||
        !new Prisma.Decimal(paymentAmount).equals(input.amountDecimalString)) {
      return { ...failed, errorCode: 'PAYWAY_AMOUNT_UNSUPPORTED', errorMessage: 'Amount exceeds PayWay KHQR precision.' };
    }

    let response: PayWayResponse;
    try {
      response = await this.request(input.environment, 'generate-qr', {
        req_time: reqTime,
        merchant_id: config.paywayMerchantId,
        tran_id: tranId,
        amount: paymentAmount,
        purchase_type: purchaseType,
        payment_option: paymentOption,
        currency: input.currency,
        lifetime,
        qr_image_template: template,
        hash: sign(config.paywayApiKey, [
          reqTime, config.paywayMerchantId, tranId, paymentAmount, purchaseType,
          paymentOption, input.currency, lifetime, template,
        ]),
      });
    } catch {
      return { ...failed, errorCode: 'PAYWAY_QR_UNAVAILABLE', errorMessage: 'PayWay QR creation was unavailable.' };
    }

    if (String(response.status?.code) !== '0') {
      return { ...failed, errorCode: 'PAYWAY_QR_REJECTED', errorMessage: 'PayWay rejected QR creation. Check outlet configuration and API access.' };
    }

    const reportedAmount = amount(response.amount);
    const qr = typeof response.qrString === 'string' ? response.qrString : null;
    const expiresAt = qr && validKhqr(qr, input, new Date(now.getTime() + lifetime * 60000));
    if (
      !qr || !expiresAt || expiresAt.getTime() <= Date.now() ||
      !reportedAmount || !new Prisma.Decimal(reportedAmount).equals(input.amountDecimalString) ||
      response.currency !== input.currency
    ) {
      return { ...failed, errorCode: 'PAYWAY_KHQR_INVALID', errorMessage: 'PayWay returned an invalid or mismatched KHQR.' };
    }

    return {
      accepted: true,
      initialStatus: PaymentStatus.PENDING,
      providerReference: tranId,
      checkoutUrl: input.hostedCheckoutBaseUrl.replace(/\/$/, '') + '/checkout/' + input.publicPaymentId,
      targetRedirectUrl: null,
      qrString: qr,
      expiresAt,
      capabilitiesSnapshot: CAPABILITIES,
    };
  }

  async getPaymentStatus(
    query: ProviderStatusQueryInput,
    config: AbaOfficialApiConfig,
  ): Promise<ProviderStatusQueryResult> {
    const tranId = query.providerReference;
    if (!tranId || !this.validateConfiguration(config).valid) {
      return { supported: false, normalizedStatus: null, reason: 'PayWay credentials or transaction reference are missing.' };
    }

    const reqTime = requestTime(new Date());
    const response = await this.request(query.environment, 'check-transaction-2', {
      req_time: reqTime,
      merchant_id: config.paywayMerchantId,
      tran_id: tranId,
      hash: sign(config.paywayApiKey, [reqTime, config.paywayMerchantId, tranId]),
    });
    const data = response.data;
    if (
      response.status?.code !== '00' ||
      response.status.tran_id !== tranId ||
      (response.status.merchant_id !== undefined && response.status.merchant_id !== config.paywayMerchantId) ||
      !data || typeof data.payment_status !== 'string'
    ) {
      return { supported: true, normalizedStatus: null, reason: 'PayWay did not confirm the requested transaction identity and status.' };
    }

    const rawStatus = data.payment_status.trim().toUpperCase();
    const code = data.payment_status_code;
    const normalized = this.normalizeProviderStatus(rawStatus);
    const observedAmount = amount(data.payment_amount);
    const observedCurrency = typeof data.payment_currency === 'string' && /^(USD|KHR)$/i.test(data.payment_currency)
      ? data.payment_currency.toUpperCase()
      : undefined;
    if (normalized === PaymentStatus.PAID && (
      (code !== 0 && code !== '0') ||
      !observedAmount ||
      !observedCurrency ||
      (data.refund_amount !== undefined && amount(data.refund_amount) !== '0' &&
        !/^0(?:\.0+)?$/.test(amount(data.refund_amount) ?? ''))
    )) {
      return { supported: true, normalizedStatus: null, reason: 'PayWay approval evidence is incomplete or inconsistent.' };
    }
    return {
      supported: true,
      normalizedStatus: normalized === PaymentStatus.REVIEW_REQUIRED ? null : normalized,
      observedAmount,
      observedCurrency,
      reason: normalized === PaymentStatus.REVIEW_REQUIRED ? 'Unrecognized PayWay payment status.' : 'PayWay transaction status checked.',
    };
  }

  async cancelPayment(query: ProviderStatusQueryInput, config: AbaOfficialApiConfig): Promise<boolean> {
    const tranId = query.providerReference;
    if (!tranId || !this.validateConfiguration(config).valid) return false;

    const reqTime = requestTime(new Date());
    const response = await this.request(query.environment, 'close-transaction', {
      req_time: reqTime,
      merchant_id: config.paywayMerchantId,
      tran_id: tranId,
      hash: sign(config.paywayApiKey, [reqTime, config.paywayMerchantId, tranId]),
    });
    return response.status?.code === '00' &&
      response.status.tran_id === tranId &&
      (response.status.merchant_id === undefined || response.status.merchant_id === config.paywayMerchantId);
  }

  async verifyNotification(): Promise<VerifyProviderNotificationResult> {
    return {
      supported: false,
      signatureValid: false,
      providerEventId: null,
      providerReference: null,
      publicPaymentId: null,
      normalizedStatus: null,
      observedAmount: null,
      observedCurrency: null,
      reason: 'PayWay settlement is verified by transaction-status query.',
    };
  }

  normalizeProviderStatus(rawProviderStatus: string): PaymentStatus {
    switch (rawProviderStatus.trim().toUpperCase()) {
      case 'APPROVED':
        return PaymentStatus.PAID;
      case 'PENDING':
        return PaymentStatus.PENDING;
      case 'DECLINED':
      case 'FAILED':
        return PaymentStatus.FAILED;
      case 'EXPIRED':
        return PaymentStatus.EXPIRED;
      default:
        return PaymentStatus.REVIEW_REQUIRED;
    }
  }

  private async request(
    environment: GatewayEnvironment,
    operation: 'generate-qr' | 'check-transaction-2' | 'close-transaction',
    body: Record<string, unknown>,
  ): Promise<PayWayResponse> {
    let response: Response;
    try {
      response = await fetch(BASE_URLS[environment] + '/api/payment-gateway/v1/payments/' + operation, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error('HTTP ' + response.status);
      }
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid response');
      return payload as PayWayResponse;
    } catch {
      throw new Error('PayWay ' + operation + ' request failed.');
    }
  }
}
