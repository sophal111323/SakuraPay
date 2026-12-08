export type SupportedCurrency = 'USD' | 'KHR';

export interface CurrencySpec {
  readonly code: SupportedCurrency;
  readonly symbol: string;
  readonly decimals: 0 | 2;
  readonly displayName: string;
}

export const CURRENCY_SPECS: Record<SupportedCurrency, CurrencySpec> = {
  USD: {
    code: 'USD',
    symbol: '$',
    decimals: 2,
    displayName: 'US Dollar',
  },
  KHR: {
    code: 'KHR',
    symbol: '៛',
    decimals: 0,
    displayName: 'Cambodian Riel',
  },
};

export type PaymentLifecycleStatus =
  | 'CREATING'
  | 'PENDING'
  | 'PAID'
  | 'FAILED'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'REVIEW_REQUIRED'
  | 'UNKNOWN';

export type MerchantAccountStatus =
  | 'PENDING'
  | 'ACTIVE'
  | 'SUSPENDED'
  | 'REJECTED';

export type GatewayEnvironment = 'LIVE' | 'TEST';

export interface ApiErrorPayload {
  readonly code: string;
  readonly message: string;
  readonly details?: unknown;
  readonly requestId?: string;
}

export interface ApiSuccessEnvelope<T> {
  readonly success: true;
  readonly data: T;
  readonly meta?: Record<string, unknown>;
}

export interface ApiErrorEnvelope {
  readonly success: false;
  readonly error: ApiErrorPayload;
}

export type ApiResponseEnvelope<T> = ApiSuccessEnvelope<T> | ApiErrorEnvelope;

export type DependencyStatus = 'up' | 'down';

export interface DependencyHealthCheck {
  readonly status: DependencyStatus;
  readonly latencyMs: number;
  readonly message?: string;
}

export interface ReadinessReport {
  readonly service: string;
  readonly status: 'healthy' | 'degraded';
  readonly timestamp: string;
  readonly uptimeSeconds: number;
  readonly dependencies: {
    readonly database: DependencyHealthCheck;
    readonly redis: DependencyHealthCheck;
    readonly queues: DependencyHealthCheck;
  };
}

export const SAKURAPAY_QUEUES = {
  PAYMENT_VERIFICATION: 'payment-verification',
  VERIFICATION_DLQ: 'verification-dead-letter',
  WEBHOOK_DELIVERY: 'webhook-delivery',
  WEBHOOK_DLQ: 'webhook-dead-letter',
  PAYMENT_EXPIRY: 'payment-expiry',
  BROWSER_MONITORING: 'browser-monitoring',
  BROWSER_MONITORING_DLQ: 'browser-monitoring-dead-letter',
} as const;
