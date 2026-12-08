export interface PublicCheckoutCapabilities {
  readonly supportsDynamicAmount: boolean;
  readonly supportsNativeQrString: boolean;
  readonly supportsHostedRedirect: boolean;
  readonly supportsAutomatedStatusQuery: boolean;
  readonly supportsAuthorizedWebhook: boolean;
  readonly verificationCapability: string;
  readonly limitations: readonly string[];
}

export interface PublicCheckoutSession {
  readonly payment_id: string;
  readonly environment: 'LIVE' | 'TEST';
  readonly merchant: {
    readonly business_name: string;
    readonly logo_url: string | null;
    readonly website_url: string | null;
  };
  readonly reference_id: string;
  readonly amount: number;
  readonly amount_decimal: string;
  readonly currency: 'USD' | 'KHR';
  readonly description: string | null;
  readonly provider: string;
  readonly status:
    | 'CREATING'
    | 'PENDING'
    | 'PAID'
    | 'FAILED'
    | 'EXPIRED'
    | 'CANCELLED'
    | 'REVIEW_REQUIRED'
    | 'UNKNOWN';
  readonly confirmation_delayed?: boolean;
  readonly aba_checkout_approved?: boolean;
  readonly qr_string: string | null;
  readonly abapay_deeplink?: string | null;
  readonly provider_redirect_url: string | null;
  readonly return_url: string | null;
  readonly capabilities: PublicCheckoutCapabilities | null;
  readonly expires_at: string | null;
  readonly paid_at: string | null;
}

export function formatCheckoutMoney(
  amountDecimal: string,
  currency: 'USD' | 'KHR',
): string {
  const clean = amountDecimal.trim();
  if (currency === 'KHR') {
    const intPart = clean.split('.')[0] ?? '0';
    const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return `៛${withCommas}`;
  }

  const [whole = '0', frac = '00'] = clean.split('.');
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `$${withCommas}.${frac.padEnd(2, '0').slice(0, 2)}`;
}

export function computeRemainingSeconds(
  expiresAtIso: string | null,
  nowMs: number = Date.now(),
): number {
  if (!expiresAtIso) return 0;
  const targetMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(targetMs)) return 0;
  return Math.max(0, Math.floor((targetMs - nowMs) / 1000));
}

export function formatCountdownMmSs(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function sanitizeMerchantReturnUrl(
  rawUrl: string | null | undefined,
  environment?: 'LIVE' | 'TEST',
): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (environment === 'LIVE') {
      if (parsed.protocol !== 'https:') return null;
    } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function sanitizeProviderRedirectUrl(
  rawUrl: string | null | undefined,
  environment: 'LIVE' | 'TEST',
): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.username || parsed.password) return null;

    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol === 'https:' &&
      (host === 'link.payway.com.kh' || host === 'pay.ababank.com')
    ) {
      return parsed.toString();
    }

    if (
      environment === 'TEST' &&
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (host === 'localhost' || host === '127.0.0.1')
    ) {
      return parsed.toString();
    }

    return null;
  } catch {
    return null;
  }
}

export function sanitizeAbaDeeplinkUrl(
  rawUrl: string | null | undefined,
): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('abamobilebank://ababank.com?')) {
    return trimmed;
  }
  if (
    trimmed.startsWith('intent://ababank.com?') &&
    trimmed.endsWith('#Intent;scheme=abamobilebank;end;')
  ) {
    const intentStart = trimmed.indexOf('#Intent;');
    if (intentStart === trimmed.lastIndexOf('#Intent;') && trimmed.slice(intentStart) === '#Intent;scheme=abamobilebank;end;') {
      return trimmed;
    }
  }
  return null;
}

export function resolvePlatformAbaDeeplink(
  rawUrl: string | null | undefined,
): string | null {
  const safe = sanitizeAbaDeeplinkUrl(rawUrl);
  if (!safe) return null;
  if (
    typeof navigator !== 'undefined' &&
    /Android/i.test(navigator.userAgent) &&
    safe.startsWith('abamobilebank://')
  ) {
    return `intent://${safe.slice('abamobilebank://'.length)}#Intent;scheme=abamobilebank;end;`;
  }
  return safe;
}
