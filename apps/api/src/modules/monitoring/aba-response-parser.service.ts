import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Currency } from '@prisma/client';
import type { AppEnv } from '../../config/env.schema';
import type {
  AbaResponseClassification,
  ParsedAbaResponse,
} from './monitoring.types';

const SENSITIVE_KEYS = new Set([
  'aba_data',
  'qr_string',
  'qrstring',
  'qr_image',
  'qrimage',
  'cookie',
  'cookies',
  'authorization',
  'token',
  'access_token',
  'refresh_token',
  'secret',
  'hash',
  'signature',
  'password',
]);

const MAX_BODY_BYTES = 262_144;

export interface AbaResponseParserConfig {
  readonly allowedHosts: readonly string[];
  readonly allowedPathPatterns: readonly string[];
  readonly requireAuthorizedTranId: boolean;
}

@Injectable()
export class AbaResponseParserService {
  private readonly config: AbaResponseParserConfig;

  constructor(private readonly configService?: ConfigService<AppEnv, true>) {
    const rawHosts =
      this.configService?.get('ABA_ALLOWED_RESPONSE_HOSTS', { infer: true }) ??
      'link.payway.com.kh,pay.ababank.com';
    const rawPatterns =
      this.configService?.get('ABA_STATUS_ENDPOINT_PATTERNS', {
        infer: true,
      }) ?? '/api/,/check,/status,/qr,/transaction,/checkout';
    const requireTranId =
      this.configService?.get('ABA_REQUIRE_AUTHORIZED_TRAN_ID', {
        infer: true,
      }) ?? true;

    this.config = {
      allowedHosts: rawHosts
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
      allowedPathPatterns: rawPatterns
        .split(',')
        .map((p) => p.trim().toLowerCase())
        .filter(Boolean),
      requireAuthorizedTranId: requireTranId,
    };
  }

  isPermittedEndpoint(responseUrl: string): {
    allowed: boolean;
    hostname: string | null;
    pathname: string | null;
    reason?: string;
  } {
    let parsed: URL;
    try {
      parsed = new URL(responseUrl);
    } catch {
      return {
        allowed: false,
        hostname: null,
        pathname: null,
        reason: 'INVALID_RESPONSE_URL',
      };
    }

    if (parsed.protocol !== 'https:') {
      return {
        allowed: false,
        hostname: parsed.hostname.toLowerCase(),
        pathname: parsed.pathname,
        reason: 'NON_HTTPS_RESPONSE_URL',
      };
    }

    const hostname = parsed.hostname.toLowerCase();
    if (!this.config.allowedHosts.includes(hostname)) {
      return {
        allowed: false,
        hostname,
        pathname: parsed.pathname,
        reason: `UNTRUSTED_RESPONSE_HOST:${hostname}`,
      };
    }

    const pathnameLower = parsed.pathname.toLowerCase();
    const matchesPattern = this.config.allowedPathPatterns.some((pattern) =>
      pathnameLower.includes(pattern),
    );
    if (!matchesPattern) {
      return {
        allowed: false,
        hostname,
        pathname: parsed.pathname,
        reason: `UNMONITORED_ENDPOINT_PATH:${parsed.pathname}`,
      };
    }

    return {
      allowed: true,
      hostname,
      pathname: parsed.pathname,
    };
  }

  parseResponse(params: {
    responseUrl: string;
    httpStatus: number;
    rawBody: string;
  }): ParsedAbaResponse {
    const endpointCheck = this.isPermittedEndpoint(params.responseUrl);
    if (!endpointCheck.allowed) {
      return this.unknownResult({
        isAuthorizedSource: false,
        reason: endpointCheck.reason ?? 'UNPERMITTED_ENDPOINT',
        sanitizedEvidence: {
          responseHost: endpointCheck.hostname,
          httpStatus: params.httpStatus,
          rejectedReason: endpointCheck.reason,
        },
      });
    }

    if (
      typeof params.rawBody !== 'string' ||
      params.rawBody.length === 0 ||
      Buffer.byteLength(params.rawBody, 'utf8') > MAX_BODY_BYTES
    ) {
      return this.unknownResult({
        isAuthorizedSource: true,
        reason: 'EMPTY_OR_OVERSIZED_RESPONSE_BODY',
        sanitizedEvidence: {
          responseHost: endpointCheck.hostname,
          responsePath: endpointCheck.pathname,
          httpStatus: params.httpStatus,
        },
      });
    }

    let json: unknown;
    try {
      json = JSON.parse(params.rawBody);
    } catch {
      return this.unknownResult({
        isAuthorizedSource: true,
        reason: 'MALFORMED_JSON_RESPONSE',
        sanitizedEvidence: {
          responseHost: endpointCheck.hostname,
          responsePath: endpointCheck.pathname,
          httpStatus: params.httpStatus,
        },
      });
    }

    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      return this.unknownResult({
        isAuthorizedSource: true,
        reason: 'NON_OBJECT_JSON_RESPONSE',
        sanitizedEvidence: {
          responseHost: endpointCheck.hostname,
          responsePath: endpointCheck.pathname,
          httpStatus: params.httpStatus,
        },
      });
    }

    const root = json as Record<string, unknown>;
    const sanitizedBody = this.sanitizeObject(root);
    const data =
      root.data && typeof root.data === 'object' && !Array.isArray(root.data)
        ? (root.data as Record<string, unknown>)
        : {};
    const statusObj =
      root.status &&
      typeof root.status === 'object' &&
      !Array.isArray(root.status)
        ? (root.status as Record<string, unknown>)
        : {};
    const txSummary =
      root.transaction_summary &&
      typeof root.transaction_summary === 'object' &&
      !Array.isArray(root.transaction_summary)
        ? (root.transaction_summary as Record<string, unknown>)
        : {};
    const orderDetails =
      txSummary.order_details &&
      typeof txSummary.order_details === 'object' &&
      !Array.isArray(txSummary.order_details)
        ? (txSummary.order_details as Record<string, unknown>)
        : {};

    const statusCode = this.pickString(
      statusObj.code ?? root.status_code ?? root.code,
    );
    const statusMessage = this.pickString(
      statusObj.message ?? root.status_message ?? root.message,
    );
    const action =
      this.pickString(data.action ?? root.action ?? root.step)?.toLowerCase() ??
      null;
    const tranId = this.pickNonEmptyTranId(
      statusObj.tran_id ?? data.tran_id ?? root.tran_id ?? data.transaction_id,
    );
    const amount = this.pickAmountString(
      data.amount ?? root.amount ?? statusObj.amount ?? orderDetails.total ?? orderDetails.amount,
    );
    const currency = this.pickCurrency(
      data.currency ?? root.currency ?? statusObj.currency ?? orderDetails.currency,
    );
    const hasQrString =
      typeof root.qr_string === 'string' && root.qr_string.length > 0
        ? true
        : typeof data.qr_string === 'string' && data.qr_string.length > 0;

    const paymentStatusRaw = this.pickString(
      data.payment_status ??
        root.payment_status ??
        data.transaction_status ??
        root.transaction_status,
    )?.toUpperCase();

    const explicitlyVerified =
      root.verified === true ||
      data.verified === true ||
      data.verification_source === 'ABA_AUTHORIZED_API' ||
      root.verification_source === 'ABA_AUTHORIZED_API';

    const evidence: Record<string, unknown> = {
      responseHost: endpointCheck.hostname,
      responsePath: endpointCheck.pathname,
      httpStatus: params.httpStatus,
      statusCode,
      statusMessage,
      action,
      hasTranId: Boolean(tranId),
      hasQrString,
      body: sanitizedBody,
    };

    if (params.httpStatus >= 500) {
      return this.buildResult({
        classification: 'UNKNOWN_UNVERIFIED',
        isAuthorizedSource: true,
        statusCode,
        statusMessage,
        action,
        tranId,
        amount,
        currency,
        hasQrString,
        hasAuthorizedVerificationProof: false,
        reason: `ABA_UPSTREAM_HTTP_${params.httpStatus}`,
        sanitizedEvidence: evidence,
      });
    }

    // 1. Session expired
    if (
      paymentStatusRaw === 'EXPIRED' ||
      action === 'expired' ||
      statusCode === 'EXPIRED'
    ) {
      return this.buildResult({
        classification: 'SESSION_EXPIRED',
        isAuthorizedSource: true,
        statusCode,
        statusMessage,
        action,
        tranId,
        amount,
        currency,
        hasQrString,
        hasAuthorizedVerificationProof: false,
        reason: 'ABA_SESSION_EXPIRED',
        sanitizedEvidence: evidence,
      });
    }

    // 2. Payment failed / declined / cancelled
    if (
      paymentStatusRaw === 'FAILED' ||
      paymentStatusRaw === 'DECLINED' ||
      action === 'failed' ||
      action === 'declined'
    ) {
      return this.buildResult({
        classification: 'PAYMENT_FAILED',
        isAuthorizedSource: true,
        statusCode,
        statusMessage,
        action,
        tranId,
        amount,
        currency,
        hasQrString,
        hasAuthorizedVerificationProof: explicitlyVerified,
        reason: 'ABA_PAYMENT_FAILED_REPORTED',
        sanitizedEvidence: evidence,
      });
    }

    // 3. KHQR generation response (not a payment confirmation)
    if (hasQrString) {
      return this.buildResult({
        classification: 'KHQR_GENERATION_SUCCESS',
        isAuthorizedSource: true,
        statusCode,
        statusMessage,
        action,
        tranId,
        amount,
        currency,
        hasQrString: true,
        hasAuthorizedVerificationProof: false,
        reason: 'KHQR_GENERATED_AWAITING_PAYMENT',
        sanitizedEvidence: evidence,
      });
    }

    // 4. Verified paid result ONLY when strict verification requirements are satisfied.
    // Never treat status.code="00", status.message="Success", or action="approved" alone as PAID.
    const isPaidSignal =
      paymentStatusRaw === 'PAID' ||
      paymentStatusRaw === 'COMPLETED' ||
      (action === 'approved' && statusCode === '00');

    if (isPaidSignal) {
      const hasValidTranId = !this.config.requireAuthorizedTranId || Boolean(tranId);
      const hasMoney = Boolean(amount && currency);
      if (explicitlyVerified && hasValidTranId && hasMoney) {
        return this.buildResult({
          classification: 'PAYMENT_APPROVED_VERIFIED',
          isAuthorizedSource: true,
          statusCode,
          statusMessage,
          action,
          tranId,
          amount,
          currency,
          hasQrString: false,
          hasAuthorizedVerificationProof: true,
          reason: 'ABA_AUTHORIZED_PAYMENT_VERIFIED',
          sanitizedEvidence: evidence,
        });
      }

      // Unverified approval signal (e.g. missing tran_id, amount/currency, or authorized proof)
      return this.buildResult({
        classification: 'UNKNOWN_UNVERIFIED',
        isAuthorizedSource: true,
        statusCode,
        statusMessage,
        action,
        tranId,
        amount,
        currency,
        hasQrString: false,
        hasAuthorizedVerificationProof: false,
        reason: !tranId
          ? 'UNVERIFIED_APPROVAL_MISSING_TRAN_ID'
          : !hasMoney
            ? 'UNVERIFIED_APPROVAL_MISSING_AMOUNT_OR_CURRENCY'
            : 'UNVERIFIED_APPROVAL_WITHOUT_AUTHORIZED_PROOF',
        sanitizedEvidence: evidence,
      });
    }

    // 5. Explicit pending (including ABA check-payment-status action="request_qr")
    if (
      paymentStatusRaw === 'PENDING' ||
      action === 'request_qr' ||
      action === 'pending' ||
      action === 'waiting'
    ) {
      return this.buildResult({
        classification: 'PAYMENT_PENDING',
        isAuthorizedSource: true,
        statusCode,
        statusMessage,
        action,
        tranId,
        amount,
        currency,
        hasQrString: false,
        hasAuthorizedVerificationProof: false,
        reason: 'ABA_PAYMENT_PENDING',
        sanitizedEvidence: evidence,
      });
    }

    // 6. Generic checkout request acknowledgement (not payment confirmation)
    if (statusCode === '00' && params.httpStatus >= 200 && params.httpStatus < 300) {
      return this.buildResult({
        classification: 'CHECKOUT_REQUEST_SUCCESS',
        isAuthorizedSource: true,
        statusCode,
        statusMessage,
        action,
        tranId,
        amount,
        currency,
        hasQrString: false,
        hasAuthorizedVerificationProof: false,
        reason: 'ABA_CHECKOUT_REQUEST_OK_NOT_PAYMENT_PROOF',
        sanitizedEvidence: evidence,
      });
    }

    return this.unknownResult({
      isAuthorizedSource: true,
      statusCode,
      statusMessage,
      action,
      tranId,
      amount,
      currency,
      reason: 'UNRECOGNIZED_ABA_RESPONSE_FORMAT',
      sanitizedEvidence: evidence,
    });
  }

  sanitizeObject(input: Record<string, unknown>, depth = 0): Record<string, unknown> {
    if (depth > 4) return { truncated: true };
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input)) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        out[key] = '[REDACTED]';
        continue;
      }
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        out[key] = this.sanitizeObject(value as Record<string, unknown>, depth + 1);
      } else if (Array.isArray(value)) {
        out[key] = `[Array(${value.length})]`;
      } else if (typeof value === 'string' && value.length > 200) {
        out[key] = `${value.slice(0, 64)}...[truncated]`;
      } else {
        out[key] = value;
      }
    }
    return out;
  }

  private pickString(val: unknown): string | null {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
    return null;
  }

  private pickNonEmptyTranId(val: unknown): string | null {
    if (typeof val !== 'string') return null;
    const trimmed = val.trim();
    if (!trimmed || trimmed.length > 128) return null;
    return trimmed;
  }

  private pickAmountString(val: unknown): string | null {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      const asStr = String(val);
      return /^\d{1,14}(\.\d{1,4})?$/.test(asStr) ? asStr : null;
    }
    if (typeof val === 'string' && /^\d{1,14}(\.\d{1,4})?$/.test(val.trim())) {
      return val.trim();
    }
    return null;
  }

  private pickCurrency(val: unknown): Currency | null {
    if (typeof val !== 'string') return null;
    const upper = val.trim().toUpperCase();
    if (upper === Currency.USD) return Currency.USD;
    if (upper === Currency.KHR) return Currency.KHR;
    return null;
  }

  private buildResult(params: ParsedAbaResponse): ParsedAbaResponse {
    return params;
  }

  private unknownResult(params: {
    isAuthorizedSource: boolean;
    reason: string;
    sanitizedEvidence: Record<string, unknown>;
    statusCode?: string | null;
    statusMessage?: string | null;
    action?: string | null;
    tranId?: string | null;
    amount?: string | null;
    currency?: Currency | null;
  }): ParsedAbaResponse {
    return {
      classification: 'UNKNOWN_UNVERIFIED',
      isAuthorizedSource: params.isAuthorizedSource,
      statusCode: params.statusCode ?? null,
      statusMessage: params.statusMessage ?? null,
      action: params.action ?? null,
      tranId: params.tranId ?? null,
      amount: params.amount ?? null,
      currency: params.currency ?? null,
      hasQrString: false,
      hasAuthorizedVerificationProof: false,
      reason: params.reason,
      sanitizedEvidence: params.sanitizedEvidence,
    };
  }
}
