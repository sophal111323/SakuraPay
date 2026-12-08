import {
  Currency,
  GatewayEnvironment,
  LinkFormatType,
  PaymentProviderType,
  PaymentStatus,
  ProviderConnectionStatus,
  VerificationCapability,
} from '@prisma/client';

export interface ProviderCapabilities {
  readonly supportsDynamicAmount: boolean;
  readonly supportsNativeQrString: boolean;
  readonly supportsHostedRedirect: boolean;
  readonly supportsAutomatedStatusQuery: boolean;
  readonly supportsAuthorizedWebhook: boolean;
  readonly verificationCapability: VerificationCapability;
  readonly limitations: readonly string[];
}

export interface ProviderValidationResult {
  readonly valid: boolean;
  readonly linkFormat?: LinkFormatType;
  readonly maskedDisplayUrl?: string;
  readonly connectionStatus: ProviderConnectionStatus;
  readonly capabilities: ProviderCapabilities;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export interface CreateProviderPaymentInput {
  readonly paymentId: string; // UUID
  readonly publicPaymentId: string; // PAY-...
  readonly merchantId: string;
  readonly environment: GatewayEnvironment;
  readonly referenceId: string;
  readonly automatedStaticKhqr?: boolean;
  readonly amountDecimalString: string; // e.g. "5.00" or "20000"
  readonly currency: Currency;
  readonly description?: string | null;
  readonly returnUrl?: string | null;
  readonly hostedCheckoutBaseUrl: string;
  readonly expiresAt: Date;
}

export interface CreateProviderPaymentResult {
  readonly accepted: boolean;
  readonly initialStatus: PaymentStatus;
  readonly providerReference: string | null;
  readonly checkoutUrl: string | null;
  readonly targetRedirectUrl: string | null;
  readonly qrString: string | null;
  readonly qrImage?: string;
  readonly browserSessionId?: string;
  readonly bankOrigin?: string;
  readonly skipStartMonitorEnqueue?: boolean;
  readonly expiresAt?: Date;
  readonly capabilitiesSnapshot: ProviderCapabilities;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

export interface ProviderStatusQueryInput {
  readonly publicPaymentId: string;
  readonly providerReference?: string | null;
  readonly environment: GatewayEnvironment;
}

export interface ProviderStatusQueryResult {
  readonly supported: boolean;
  readonly normalizedStatus: PaymentStatus | null;
  readonly observedAmount?: string;
  readonly observedCurrency?: string;
  readonly rawStatus?: string;
  readonly reason: string;
}

export interface VerifyProviderNotificationInput {
  readonly rawBody: Buffer;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly parsedBody: Record<string, unknown>;
  readonly environment: GatewayEnvironment;
}

export interface VerifyProviderNotificationResult {
  readonly supported: boolean;
  readonly signatureValid: boolean;
  readonly providerEventId: string | null;
  readonly providerReference: string | null;
  readonly publicPaymentId: string | null;
  readonly normalizedStatus: PaymentStatus | null;
  readonly observedAmount: string | null;
  readonly observedCurrency: string | null;
  readonly reason: string;
}

export interface PaymentProvider<TConfig = Record<string, unknown>> {
  readonly providerType: PaymentProviderType;

  validateConfiguration(
    config: TConfig,
    environment: GatewayEnvironment,
  ): ProviderValidationResult;

  createPayment(
    input: CreateProviderPaymentInput,
    config: TConfig,
  ): Promise<CreateProviderPaymentResult>;

  getPaymentStatus(
    query: ProviderStatusQueryInput,
    config: TConfig,
  ): Promise<ProviderStatusQueryResult>;

  cancelPayment?(query: ProviderStatusQueryInput, config: TConfig): Promise<boolean>;

  verifyNotification(
    input: VerifyProviderNotificationInput,
    config: TConfig,
  ): Promise<VerifyProviderNotificationResult>;

  normalizeProviderStatus(rawProviderStatus: string): PaymentStatus;
}
