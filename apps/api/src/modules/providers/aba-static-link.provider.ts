import { Injectable } from '@nestjs/common';
import { AbaStaticCheckoutError, AbaStaticCheckoutService } from './aba-static-checkout.service';
import {
  GatewayEnvironment,
  LinkFormatType,
  PaymentProviderType,
  PaymentStatus,
  ProviderConnectionStatus,
  VerificationCapability,
} from '@prisma/client';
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

export interface AbaStaticLinkConfig {
  readonly merchantLinkUrl: string;
  readonly merchantDisplayLabel?: string;
}

/**
 * Official ABA Merchant Payment Link patterns observed in Cambodia:
 * 1. PayWay Static Merchant Link: https://link.payway.com.kh/ABAPAY<alphanumeric_token>
 * 2. ABA Hosted Payment Link:     https://pay.ababank.com/<merchant_seg>/<link_seg>
 */
const PAYWAY_STATIC_PATH_REGEX = /^\/ABAPAY([A-Za-z0-9_-]{6,64})$/;
const ABA_HOSTED_LINK_PATH_REGEX =
  /^\/([A-Za-z0-9_-]{3,32})\/([A-Za-z0-9_-]{4,64})$/;

const STATIC_LINK_CAPABILITIES: ProviderCapabilities = {
  supportsDynamicAmount: false,
  supportsNativeQrString: false,
  supportsHostedRedirect: true,
  supportsAutomatedStatusQuery: false,
  supportsAuthorizedWebhook: false,
  verificationCapability: VerificationCapability.NONE_STATIC,
  limitations: [
    'Pure ABA static merchant links do not cryptographically lock dynamic per-order amounts via URL parameters.',
    'Pure ABA static merchant links do not expose an authorized public transaction-status query API.',
    'Pure ABA static merchant links do not emit signed per-transaction server-to-server webhooks without full ABA PayWay API credentials.',
    'Static-link settlement requires confirmation from an authorized provider source.',
  ],
};

export function maskAbaMerchantUrl(parsedUrl: URL): string {
  const segments = parsedUrl.pathname.split('/').filter(Boolean);
  if (segments.length === 1) {
    const token = segments[0]!; // e.g. ABAPAYid418966O
    if (token.length <= 10) {
      return `${parsedUrl.origin}/${token.slice(0, 6)}••••`;
    }
    return `${parsedUrl.origin}/${token.slice(0, 8)}••••${token.slice(-3)}`;
  }
  if (segments.length === 2) {
    const [seg1, seg2] = segments as [string, string];
    const maskedSeg2 =
      seg2.length <= 4 ? '••••' : `${seg2.slice(0, 2)}••••${seg2.slice(-2)}`;
    return `${parsedUrl.origin}/${seg1}/${maskedSeg2}`;
  }
  return `${parsedUrl.origin}/••••`;
}

@Injectable()
export class AbaStaticLinkProvider
  implements PaymentProvider<AbaStaticLinkConfig>
{
  readonly providerType = PaymentProviderType.ABA_STATIC_LINK;

  constructor(private readonly checkout: AbaStaticCheckoutService) {}

  validateConfiguration(
    config: AbaStaticLinkConfig,
    _environment: GatewayEnvironment,
  ): ProviderValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    const rawUrl = config.merchantLinkUrl?.trim() ?? '';
    if (!rawUrl) {
      return this.invalidResult(['ABA Merchant Link URL is required.']);
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return this.invalidResult([
        'Malformed URL. Provide a complete HTTPS ABA Merchant Payment Link.',
      ]);
    }

    if (parsed.protocol !== 'https:') {
      errors.push(
        'Insecure protocol rejected: ABA Merchant Links must use https://.',
      );
    }

    if (parsed.username || parsed.password) {
      errors.push('URLs containing embedded credentials are forbidden.');
    }

    if (parsed.port !== '') {
      errors.push('Non-standard TCP ports are not permitted on ABA links.');
    }

    if (parsed.search !== '' || parsed.hash !== '') {
      errors.push(
        'Query strings (?amount=...) and URL fragments (#...) are not permitted. Unofficial query-parameter amount injection is neither documented by ABA nor tamper-proof.',
      );
    }

    const host = parsed.hostname.toLowerCase();
    let detectedFormat: LinkFormatType | undefined;

    if (host === 'link.payway.com.kh') {
      if (!PAYWAY_STATIC_PATH_REGEX.test(parsed.pathname)) {
        errors.push(
          'Invalid link.payway.com.kh path. Expected authorized format: https://link.payway.com.kh/ABAPAY<merchantToken>.',
        );
      } else {
        detectedFormat = LinkFormatType.PAYWAY_STATIC_LINK;
      }
    } else if (host === 'pay.ababank.com') {
      if (!ABA_HOSTED_LINK_PATH_REGEX.test(parsed.pathname)) {
        errors.push(
          'Invalid pay.ababank.com path. Expected two-segment authorized format: https://pay.ababank.com/<merchant>/<linkId>.',
        );
      } else {
        detectedFormat = LinkFormatType.ABA_DYNAMIC_LINK;
        warnings.push(
          'pay.ababank.com links are often single-invoice or fixed-configuration links; verify in your ABA Merchant portal that this link is reusable before enabling.',
        );
      }
    } else {
      errors.push(
        `Unsupported domain "${host}". Only official ABA merchant domains (link.payway.com.kh or pay.ababank.com) are accepted. Personal shortlinks, Telegram links, and unofficial proxies are rejected.`,
      );
    }

    if (errors.length > 0 || !detectedFormat) {
      return this.invalidResult(errors);
    }

    warnings.push(
      'Automated server-to-server payment verification is unavailable for static merchant links without official ABA PayWay API credentials. Payments created with this adapter remain PENDING unless verified through an authorized source.',
    );

    return {
      valid: true,
      linkFormat: detectedFormat,
      maskedDisplayUrl: maskAbaMerchantUrl(parsed),
      connectionStatus: ProviderConnectionStatus.VALID_UNVERIFIABLE,
      capabilities: STATIC_LINK_CAPABILITIES,
      errors: [],
      warnings,
    };
  }

  async createPayment(
    input: CreateProviderPaymentInput,
    config: AbaStaticLinkConfig,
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
        capabilitiesSnapshot: STATIC_LINK_CAPABILITIES,
        errorCode: 'INVALID_ABA_LINK_CONFIG',
        errorMessage:
          validation.errors[0] ?? 'Merchant ABA Static Link configuration is invalid',
      };
    }

    const sakuraHostedCheckoutUrl = `${input.hostedCheckoutBaseUrl.replace(/\/$/, '')}/checkout/${input.publicPaymentId}`;

    if (input.automatedStaticKhqr) {
      return this.createAutomatedCheckout(input, config, validation.linkFormat, sakuraHostedCheckoutUrl);
    }
    return {
      accepted: true,
      initialStatus: PaymentStatus.PENDING,
      providerReference: null,
      checkoutUrl: sakuraHostedCheckoutUrl,
      targetRedirectUrl: config.merchantLinkUrl.trim(),
      qrString: null,
      capabilitiesSnapshot: STATIC_LINK_CAPABILITIES,
    };
  }

  private async createAutomatedCheckout(
    input: CreateProviderPaymentInput,
    config: AbaStaticLinkConfig,
    format: LinkFormatType | undefined,
    checkoutUrl: string,
  ): Promise<CreateProviderPaymentResult> {
    const capabilities = {
      ...STATIC_LINK_CAPABILITIES,
      supportsDynamicAmount: true,
      supportsNativeQrString: true,
    };

    try {
      if (format !== LinkFormatType.PAYWAY_STATIC_LINK) {
        throw new AbaStaticCheckoutError('ABA_STATIC_LINK_FORMAT_UNSUPPORTED', 'Automated checkout requires a link.payway.com.kh ABA Static Link.');
      }
      const qr = await this.checkout.create(config.merchantLinkUrl.trim(), input);
      return {
        ...qr,
        accepted: true,
        initialStatus: PaymentStatus.PENDING,
        providerReference: null,
        checkoutUrl,
        targetRedirectUrl: null,
        capabilitiesSnapshot: capabilities,
      };
    } catch (error) {
      return {
        accepted: false,
        initialStatus: PaymentStatus.FAILED,
        providerReference: null,
        checkoutUrl: null,
        targetRedirectUrl: null,
        qrString: null,
        capabilitiesSnapshot: capabilities,
        errorCode: error instanceof AbaStaticCheckoutError ? error.code : 'ABA_STATIC_KHQR_UNAVAILABLE',
        errorMessage: error instanceof AbaStaticCheckoutError ? error.message : 'ABA KHQR checkout did not complete.',
      };
    }
  }

  async getPaymentStatus(
    _query: ProviderStatusQueryInput,
    _config: AbaStaticLinkConfig,
  ): Promise<ProviderStatusQueryResult> {
    return {
      supported: false,
      normalizedStatus: null,
      reason:
        'UNSUPPORTED_VERIFICATION_SOURCE: ABA Static Merchant Links do not provide an authorized server-to-server status query endpoint. Payment remains PENDING.',
    };
  }

  async verifyNotification(
    _input: VerifyProviderNotificationInput,
    _config: AbaStaticLinkConfig,
  ): Promise<VerifyProviderNotificationResult> {
    return {
      supported: false,
      signatureValid: false,
      providerEventId: null,
      providerReference: null,
      publicPaymentId: null,
      normalizedStatus: null,
      observedAmount: null,
      observedCurrency: null,
      reason:
        'UNSUPPORTED_VERIFICATION_SOURCE: Pure ABA Static Merchant Links do not emit authenticated per-order webhook callbacks. Upgrade to AbaOfficialApiProvider for automated settlement verification.',
    };
  }

  normalizeProviderStatus(rawProviderStatus: string): PaymentStatus {
    const normalized = rawProviderStatus.trim().toUpperCase();
    switch (normalized) {
      case 'PENDING':
        return PaymentStatus.PENDING;
      case 'EXPIRED':
        return PaymentStatus.EXPIRED;
      case 'CANCELLED':
        return PaymentStatus.CANCELLED;
      default:
        // Never map an unverified static-link status string to PAID
        return PaymentStatus.REVIEW_REQUIRED;
    }
  }

  private invalidResult(errors: readonly string[]): ProviderValidationResult {
    return {
      valid: false,
      connectionStatus: ProviderConnectionStatus.INVALID,
      capabilities: STATIC_LINK_CAPABILITIES,
      errors,
      warnings: [],
    };
  }
}
