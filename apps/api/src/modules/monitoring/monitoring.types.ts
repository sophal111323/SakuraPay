import type { Currency } from '@prisma/client';

export const BROWSER_MONITOR_JOB_NAMES = {
  CREATE_ABA_CHECKOUT_AND_MONITOR: 'CREATE_ABA_CHECKOUT_AND_MONITOR',
  START_PAYMENT_MONITOR: 'START_PAYMENT_MONITOR',
  PROCESS_ABA_RESPONSE: 'PROCESS_ABA_RESPONSE',
  RECONCILE_PAYMENT: 'RECONCILE_PAYMENT',
  CLEANUP_BROWSER_SESSION: 'CLEANUP_BROWSER_SESSION',
  DISPATCH_PAYMENT_WEBHOOK: 'DISPATCH_PAYMENT_WEBHOOK',
  PREWARM_ABA_LINK: 'PREWARM_ABA_LINK',
} as const;

export type BrowserMonitorJobName =
  (typeof BROWSER_MONITOR_JOB_NAMES)[keyof typeof BROWSER_MONITOR_JOB_NAMES];

export interface CreateAbaCheckoutAndMonitorJobData {
  readonly paymentId: string;
  readonly publicPaymentId: string;
  readonly merchantId: string;
  readonly browserSessionId: string;
  readonly linkUrl: string;
  readonly amountDecimalString: string;
  readonly currency: Currency;
  readonly expiresAt: string;
}

export interface CreateAbaCheckoutAndMonitorResult {
  readonly qrString: string;
  readonly qrImage: string;
  readonly expiresAt: string;
  readonly browserSessionId: string;
  readonly bankOrigin: string;
}

export interface StartPaymentMonitorJobData {
  readonly paymentId: string;
  readonly publicPaymentId: string;
  readonly merchantId: string;
  readonly browserSessionId: string;
  readonly checkoutUrl: string;
  readonly bankOrigin: string;
  readonly amount: string;
  readonly currency: Currency;
  readonly expiresAt: string;
}

export interface ProcessAbaResponseJobData {
  readonly paymentId: string;
  readonly browserSessionId: string;
  readonly responseUrl: string;
  readonly httpStatus: number;
  readonly rawBody: string;
  readonly observedAt: string;
  readonly responseHash?: string;
}

export interface ReconcilePaymentJobData {
  readonly paymentId: string;
  readonly browserSessionId?: string;
  readonly reason: string;
}

export interface CleanupBrowserSessionJobData {
  readonly paymentId: string;
  readonly browserSessionId: string;
  readonly reason: string;
}

export interface DispatchPaymentWebhookJobData {
  readonly paymentId: string;
  readonly paymentEventId: string;
  readonly eventType: string;
}

export interface PrewarmAbaLinkJobData {
  readonly linkUrl: string;
}

export type BrowserMonitoringJobData =
  | CreateAbaCheckoutAndMonitorJobData
  | StartPaymentMonitorJobData
  | ProcessAbaResponseJobData
  | ReconcilePaymentJobData
  | CleanupBrowserSessionJobData
  | DispatchPaymentWebhookJobData
  | PrewarmAbaLinkJobData;

export type AbaResponseClassification =
  | 'CHECKOUT_REQUEST_SUCCESS'
  | 'KHQR_GENERATION_SUCCESS'
  | 'PAYMENT_PENDING'
  | 'PAYMENT_APPROVED_VERIFIED'
  | 'PAYMENT_FAILED'
  | 'SESSION_EXPIRED'
  | 'UNKNOWN_UNVERIFIED';

export interface ParsedAbaResponse {
  readonly classification: AbaResponseClassification;
  readonly isAuthorizedSource: boolean;
  readonly statusCode: string | null;
  readonly statusMessage: string | null;
  readonly action: string | null;
  readonly tranId: string | null;
  readonly amount: string | null;
  readonly currency: Currency | null;
  readonly hasQrString: boolean;
  readonly hasAuthorizedVerificationProof: boolean;
  readonly reason: string;
  readonly sanitizedEvidence: Record<string, unknown>;
}
