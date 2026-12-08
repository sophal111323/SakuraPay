import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  formatCheckoutMoney,
  formatCountdownMmSs,
  type PublicCheckoutSession,
  sanitizeAbaDeeplinkUrl,
  sanitizeMerchantReturnUrl,
  sanitizeProviderRedirectUrl,
} from '../../lib/checkout-utils';
import { CheckoutSessionCard } from './checkout-session-view';

const BASE_SESSION: PublicCheckoutSession = {
  payment_id: 'PAY-889900AA',
  environment: 'TEST',
  merchant: {
    business_name: 'Mekong Digital Store',
    logo_url: null,
    website_url: 'https://mekongstore.kh',
  },
  reference_id: 'ORD-2026-88',
  amount: 25.5,
  amount_decimal: '25.50',
  currency: 'USD',
  description: 'Cloud Voucher',
  provider: 'MOCK',
  status: 'PENDING',
  qr_string:
    '00020101021229300012kh.sakurapay0110PAY-889900AA5303840540525.505802KH6304MOCK',
  provider_redirect_url: 'http://localhost:3000/checkout/PAY-889900AA',
  return_url: 'https://mekongstore.kh/orders/ORD-2026-88',
  capabilities: null,
  expires_at: new Date(Date.now() + 600_000).toISOString(),
  paid_at: null,
};

describe('Phase 8 Hosted Checkout UI & Security Helpers', () => {
  it('formats USD & KHR amounts and MM:SS countdowns accurately', () => {
    expect(formatCheckoutMoney('25.50', 'USD')).toBe('$25.50');
    expect(formatCheckoutMoney('125000', 'KHR')).toBe('៛125,000');
    expect(formatCountdownMmSs(899)).toBe('14:59');
    expect(formatCountdownMmSs(0)).toBe('00:00');
  });

  it('blocks javascript:/data: XSS return URLs and untrusted provider redirect hosts', () => {
    expect(sanitizeMerchantReturnUrl('javascript:alert(1)')).toBeNull();
    expect(
      sanitizeMerchantReturnUrl('data:text/html,<script>alert(1)</script>'),
    ).toBeNull();
    expect(
      sanitizeMerchantReturnUrl('https://merchant.example/result'),
    ).toBe('https://merchant.example/result');

    expect(
      sanitizeProviderRedirectUrl(
        'https://evil.attacker.example/ABAPAY123',
        'LIVE',
      ),
    ).toBeNull();
    expect(
      sanitizeProviderRedirectUrl(
        'https://link.payway.com.kh/ABAPAYid418966O',
        'LIVE',
      ),
    ).toBe('https://link.payway.com.kh/ABAPAYid418966O');
  });

  it('renders vector SVG QR code in PENDING state when qr_string is provided', () => {
    const html = renderToStaticMarkup(
      <CheckoutSessionCard session={BASE_SESSION} remainingSeconds={540} />,
    );
    expect(html).toContain('KHQR · SakuraPay');
    expect(html).toContain('09:00');
    expect(html).toContain('$25.50');
    expect(html).toContain('<svg');
  });

  it('renders honest ABA Static Link instructions and NO fake QR when qr_string is null', () => {
    const staticSession: PublicCheckoutSession = {
      ...BASE_SESSION,
      environment: 'LIVE',
      currency: 'KHR',
      amount: 40000,
      amount_decimal: '40000',
      provider: 'ABA_STATIC_LINK',
      qr_string: null,
      provider_redirect_url: 'https://link.payway.com.kh/ABAPAYid418966O',
    };

    const html = renderToStaticMarkup(
      <CheckoutSessionCard session={staticSession} remainingSeconds={300} />,
    );
    expect(html).not.toContain('KHQR · SakuraPay');
    expect(html).toContain('Pay via Authorized ABA Merchant Link');
    expect(html).toContain('Verification Notice:');
    expect(html).toContain('៛40,000');
    expect(html).toContain('https://link.payway.com.kh/ABAPAYid418966O');
  });

  it('warns that ABA Static Link TEST QR can transfer real funds and explains expired reconciliation', () => {
    const session = { ...BASE_SESSION, provider: 'ABA_STATIC_LINK' };
    const pendingHtml = renderToStaticMarkup(
      <CheckoutSessionCard session={session} remainingSeconds={120} />,
    );
    expect(pendingHtml).toContain('ABA KHQR preview');
    expect(pendingHtml).toContain('A real banking app can transfer funds');
    expect(pendingHtml).not.toContain('No real customer funds are charged');
    expect(pendingHtml).not.toContain('Scan to Pay');

    const expiredHtml = renderToStaticMarkup(
      <CheckoutSessionCard
        session={{ ...session, status: 'EXPIRED', qr_string: null }}
        remainingSeconds={0}
      />,
    );
    expect(expiredHtml).toContain('ask the merchant to verify the transfer before starting another payment');
  });

  it('renders PAID, EXPIRED, FAILED, and REVIEW_REQUIRED states accurately', () => {
    const paidHtml = renderToStaticMarkup(
      <CheckoutSessionCard
        session={{
          ...BASE_SESSION,
          status: 'PAID',
          qr_string: null,
          paid_at: '2026-11-28T11:00:00.000Z',
        }}
        remainingSeconds={0}
      />,
    );
    expect(paidHtml).toContain('Payment Verified');
    expect(paidHtml).toContain('Return to Merchant');

    const expiredHtml = renderToStaticMarkup(
      <CheckoutSessionCard
        session={{ ...BASE_SESSION, status: 'EXPIRED', qr_string: null }}
        remainingSeconds={0}
      />,
    );
    expect(expiredHtml).toContain('Checkout Session Expired');

    const failedHtml = renderToStaticMarkup(
      <CheckoutSessionCard
        session={{ ...BASE_SESSION, status: 'FAILED', qr_string: null }}
        remainingSeconds={0}
      />,
    );
    expect(failedHtml).toContain('Payment Session Failed');

    const reviewHtml = renderToStaticMarkup(
      <CheckoutSessionCard
        session={{ ...BASE_SESSION, status: 'REVIEW_REQUIRED', qr_string: null }}
        remainingSeconds={0}
      />,
    );
    expect(reviewHtml).toContain('Payment Under Verification Review');
  });

  it('sanitizes and renders the ABA Mobile deeplink button when abapay_deeplink is present', () => {
    expect(sanitizeAbaDeeplinkUrl('javascript:alert(1)')).toBeNull();
    expect(
      sanitizeAbaDeeplinkUrl(
        'abamobilebank://ababank.com?type=payway&qrcode=000201',
      ),
    ).toBe('abamobilebank://ababank.com?type=payway&qrcode=000201');
    expect(
      sanitizeAbaDeeplinkUrl(
        'intent://ababank.com?type=payway&qrcode=000201#Intent;scheme=abamobilebank;end;',
      ),
    ).toBe(
      'intent://ababank.com?type=payway&qrcode=000201#Intent;scheme=abamobilebank;end;',
    );

    const kmHtml = renderToStaticMarkup(
      <CheckoutSessionCard
        lang="km"
        session={{
          ...BASE_SESSION,
          provider: 'ABA_STATIC_LINK',
          environment: 'LIVE',
          abapay_deeplink:
            'abamobilebank://ababank.com?type=payway&qrcode=000201',
        }}
        remainingSeconds={180}
      />,
    );
    expect(kmHtml).toContain('បើកក្នុង ABA Mobile');
    expect(kmHtml).toContain(
      'href="abamobilebank://ababank.com?type=payway&amp;qrcode=000201"',
    );
  });

  it('never renders PAID badge when aba_checkout_approved is set prior to authoritative PAID status, and blocks http return_url in LIVE', () => {
    const awaitingHtml = renderToStaticMarkup(
      <CheckoutSessionCard
        session={{
          ...BASE_SESSION,
          status: 'PENDING',
          aba_checkout_approved: true,
        }}
        remainingSeconds={120}
      />,
    );
    expect(awaitingHtml).toContain('Awaiting Settlement Confirmation');
    expect(awaitingHtml).not.toContain('Payment Verified');

    expect(
      sanitizeMerchantReturnUrl('http://merchant.example/result', 'LIVE'),
    ).toBeNull();
    expect(
      sanitizeAbaDeeplinkUrl(
        'intent://ababank.com?type=payway#Intent;scheme=abamobilebank;S.browser_fallback_url=https://evil.example;end;',
      ),
    ).toBeNull();
  });
});
