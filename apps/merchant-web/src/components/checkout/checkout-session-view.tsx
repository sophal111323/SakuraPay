'use client';

import type { ApiResponseEnvelope } from '@sakurapay/shared';
import {
  Button,
  EnvironmentBadge,
  ErrorState,
  GlassCard,
  PageTransition,
  PaymentStatusBadge,
  SakuraBrandMark,
  Skeleton,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import {
  computeRemainingSeconds,
  formatCheckoutMoney,
  formatCountdownMmSs,
  type PublicCheckoutSession,
  resolvePlatformAbaDeeplink,
  sanitizeMerchantReturnUrl,
  sanitizeProviderRedirectUrl,
} from '../../lib/checkout-utils';
import { QrCodeSvg } from './qr-code-svg';

export interface CheckoutSessionCardProps {
  readonly session: PublicCheckoutSession;
  readonly remainingSeconds: number;
  readonly isRefreshing?: boolean;
  readonly lang?: 'en' | 'km';
  readonly onRefreshStatus?: () => void;
  readonly onCopyText?: (label: string, text: string) => void;
}

export function CheckoutSessionCard({
  session,
  remainingSeconds,
  isRefreshing = false,
  lang,
  onRefreshStatus,
  onCopyText,
}: CheckoutSessionCardProps): React.ReactElement {
  const { lang: ctxLang } = useSakuraLang();
  const effectiveLang = lang ?? ctxLang;
  const km = effectiveLang === 'km';
  const formattedMoney = formatCheckoutMoney(
    session.amount_decimal,
    session.currency,
  );
  const safeReturnUrl = sanitizeMerchantReturnUrl(
    session.return_url,
    session.environment,
  );
  const safeProviderRedirect = sanitizeProviderRedirectUrl(
    session.provider_redirect_url,
    session.environment,
  );
  const safeAbaDeeplink = resolvePlatformAbaDeeplink(session.abapay_deeplink);

  const isStaticLink = session.provider === 'ABA_STATIC_LINK';
  const isStaticLinkTest = isStaticLink && session.environment === 'TEST';
  const isVerifiedPaid = session.status === 'PAID';
  const isAwaitingSettlement =
    !isVerifiedPaid &&
    session.status === 'PENDING' &&
    Boolean(session.aba_checkout_approved);
  const awaitingExpiry =
    !isVerifiedPaid &&
    !isAwaitingSettlement &&
    session.status === 'PENDING' &&
    Boolean(session.expires_at) &&
    remainingSeconds === 0;
  const isUrgentCountdown =
    !isVerifiedPaid &&
    !isAwaitingSettlement &&
    session.status === 'PENDING' &&
    remainingSeconds > 0 &&
    remainingSeconds <= 120;

  return (
    <div className="mx-auto w-full max-w-4xl">
      {session.environment === 'TEST' && (
        <div
          role="status"
          className="mb-4 flex items-center justify-center gap-2 rounded-2xl border border-sakura-primary/20 bg-sakura-lavender/80 px-4 py-2 text-xs font-semibold text-sakura-deep backdrop-blur-md"
        >
          <span>{km ? 'ការទូទាត់សាកល្បង (TEST MODE)' : 'TEST MODE CHECKOUT'}</span>
          <span className="font-normal text-sakura-text">
            {km
              ? isStaticLinkTest
                ? 'សម្រាប់ពិនិត្យសាកល្បងប៉ុណ្ណោះ។ កម្មវិធីធនាគារពិតអាចផ្ទេរប្រាក់តាមតំណភ្ជាប់ ABA នេះបាន។'
                : 'ប្រតិបត្តិការសាកល្បង Sandbox ប៉ុណ្ណោះ មិនមានការកាត់ប្រាក់ពិតទេ។'
              : isStaticLinkTest
                ? 'For inspection only. A real banking app can transfer funds through this ABA link.'
                : 'Sandbox transaction only. No real customer funds are charged.'}
          </span>
        </div>
      )}

      <div className="sakura-stagger-grid grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Column: Order & Amount Summary */}
        <GlassCard
          tint="soft"
          padding="lg"
          className="flex flex-col justify-between gap-6 lg:col-span-5"
        >
          <div className="sakura-stagger space-y-6">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-sakura-lavender text-sakura-deep">
                  <Building2 className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-sakura-muted">
                    {km ? 'បង់ប្រាក់ទៅកាន់ហាង' : 'Paying Merchant'}
                  </p>
                  <h1 className="truncate text-base font-semibold text-sakura-text">
                    {session.merchant.business_name}
                  </h1>
                </div>
              </div>
              <EnvironmentBadge environment={session.environment} />
            </div>

            <div className="rounded-2xl border border-sakura-primary/12 bg-white/85 p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-sakura-muted">
                  {km ? 'ចំនួនទឹកប្រាក់ត្រូវបង់' : 'Amount Due'}
                </span>
                <PaymentStatusBadge status={session.status} />
              </div>
              <p className="mt-2 text-3xl font-bold tracking-tight text-sakura-text sm:text-4xl">
                {formattedMoney}{' '}
                <span className="text-sm font-semibold text-sakura-muted">
                  {session.currency}
                </span>
              </p>
              {session.description && (
                <p className="mt-2 text-sm text-sakura-muted">
                  {session.description}
                </p>
              )}
            </div>

            <dl className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2 border-b border-sakura-primary/8 pb-2">
                <dt className="text-sakura-muted">{km ? 'លេខសម្គាល់ការបង់ប្រាក់' : 'Payment ID'}</dt>
                <dd className="font-mono font-semibold text-sakura-deep">
                  {session.payment_id}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 border-b border-sakura-primary/8 pb-2">
                <dt className="text-sakura-muted">{km ? 'លេខយោង Order' : 'Order Reference'}</dt>
                <dd className="flex items-center gap-1.5 font-mono font-medium text-sakura-text">
                  <span>{session.reference_id}</span>
                  {onCopyText && (
                    <button
                      type="button"
                      onClick={() =>
                        onCopyText('Order Reference', session.reference_id)
                      }
                      aria-label="Copy order reference"
                      className="rounded p-1 text-sakura-muted hover:bg-sakura-soft hover:text-sakura-primary"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-sakura-muted">{km ? 'វិធីសាស្ត្រទូទាត់' : 'Payment Method'}</dt>
                <dd className="font-medium text-sakura-text">
                  {session.provider === 'ABA_STATIC_LINK'
                    ? km ? 'តំណភ្ជាប់ ABA Merchant' : 'ABA Merchant Link'
                    : session.provider === 'MOCK'
                      ? km ? 'KHQR សាកល្បង' : 'KHQR Sandbox'
                      : session.provider === 'ABA_OFFICIAL_API' ? 'ABA PayWay KHQR' : session.provider}
                </dd>
              </div>
            </dl>
          </div>

          <div className="flex items-center gap-2 border-t border-sakura-primary/10 pt-4 text-xs text-sakura-muted">
            <ShieldCheck
              className="h-4 w-4 shrink-0 text-sakura-primary"
              aria-hidden="true"
            />
            <span>
              {km
                ? 'ការពារដោយ SakuraPay · ស្ថានភាពនឹងបច្ចុប្បន្នភាពក្រោយផ្ទៀងផ្ទាត់ត្រឹមត្រូវ។'
                : 'Protected by SakuraPay · Status updates only upon verified settlement.'}
            </span>
          </div>
        </GlassCard>

        {/* Right Column: Dynamic State Action Panel */}
        <GlassCard
          padding="lg"
          className="sakura-stagger flex flex-col justify-between gap-6 lg:col-span-7"
        >
          {/* Countdown Header when PENDING */}
          {!isVerifiedPaid && !isAwaitingSettlement && session.status === 'PENDING' && session.expires_at && (
            <div
              className={`flex items-center justify-between rounded-2xl border px-4 py-3 ${
                isUrgentCountdown
                  ? 'border-sakura-warning/40 bg-sakura-warning/10 text-[#B45309]'
                  : 'border-sakura-primary/15 bg-sakura-soft/80 text-sakura-deep'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-medium">
                <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{km ? 'វគ្គទូទាត់នឹងផុតកំណត់ក្នុង' : 'Session expires in'}</span>
              </div>
              <span className="font-mono text-base font-bold">
                {formatCountdownMmSs(remainingSeconds)}
              </span>
            </div>
          )}

          {/* STATE 1: PENDING */}
          {!isVerifiedPaid && !isAwaitingSettlement && session.status === 'PENDING' && (
            <div className="flex flex-1 flex-col items-center justify-center space-y-5 text-center">
              {awaitingExpiry ? (
                <p role="status" className="text-sm text-sakura-muted">
                  {km ? 'កំពុងពិនិត្យស្ថានភាពទូទាត់ចុងក្រោយ...' : 'Checking the final payment status.'}
                </p>
              ) : session.qr_string ? (
                <>
                  <QrCodeSvg payload={session.qr_string} previewOnly={isStaticLinkTest} />
                  <div className="max-w-sm space-y-1.5">
                    <h2 className="text-base font-semibold text-sakura-text">
                      {km
                        ? isStaticLinkTest
                          ? 'គំរូ ABA KHQR'
                          : 'ស្កេនកូដ KHQR ដើម្បីបង់ប្រាក់'
                        : isStaticLinkTest
                          ? 'ABA KHQR preview'
                          : 'Scan the KHQR code'}
                    </h2>
                    <p className="text-xs leading-relaxed text-sakura-muted">
                      {km ? (
                        isStaticLinkTest ? (
                          'សម្រាប់តេស្តសាកល្បង។ ប្រសិនបើស្កេនបង់តាមកម្មវិធីធនាគារ ប្រព័ន្ធនឹងតាមដានស្ថានភាពដោយស្វ័យប្រវត្តិ។'
                        ) : (
                          <>
                            បើកកម្មវិធីធនាគារដែលគាំទ្រ KHQR រួចស្កេន និងបញ្ជាក់ទឹកប្រាក់{' '}
                            <strong className="text-sakura-text">
                              {formattedMoney} {session.currency}
                            </strong>
                            ។
                          </>
                        )
                      ) : isStaticLinkTest ? (
                        'Do not send money with this test QR. SakuraPay cannot automatically confirm payments made through this link.'
                      ) : (
                        <>
                          Open a banking app that supports KHQR, scan the code, and confirm{' '}
                          <strong className="text-sakura-text">
                            {formattedMoney} {session.currency}
                          </strong>
                          .
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:justify-center sm:gap-2.5">
                    {safeAbaDeeplink && (
                      <a href={safeAbaDeeplink} rel="noopener noreferrer" className="w-full sm:w-auto">
                        <Button
                          variant="primary"
                          size="sm"
                          className="w-full sm:w-auto"
                          leftIcon={<Smartphone className="h-3.5 w-3.5" aria-hidden="true" />}
                          rightIcon={<ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
                        >
                          {km ? 'បើកក្នុង ABA Mobile' : 'Open in ABA Mobile'}
                        </Button>
                      </a>
                    )}
                    {onCopyText && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="w-full sm:w-auto"
                        leftIcon={<Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                        onClick={() =>
                          onCopyText('QR Payload', session.qr_string ?? '')
                        }
                      >
                        {km ? 'ចម្លងកូដ QR' : 'Copy QR String'}
                      </Button>
                    )}
                  </div>
                </>
              ) : session.provider === 'ABA_OFFICIAL_API' ? (
                <p role="status" className="text-sm text-sakura-muted">
                  {km ? 'កំពុងពិនិត្យស្ថានភាពទូទាត់ជាមួយ PayWay...' : 'Checking payment status with PayWay.'}
                </p>
              ) : (
                <div className="w-full space-y-4 text-left">
                  <div className="space-y-1">
                    <h2 className="text-lg font-semibold text-sakura-text">
                      {km ? 'បង់ប្រាក់តាមតំណភ្ជាប់ ABA Merchant' : 'Pay via Authorized ABA Merchant Link'}
                    </h2>
                    <p className="text-xs leading-relaxed text-sakura-muted">
                      {km
                        ? 'សូមបញ្ចប់ការបង់ប្រាក់លើទំព័រផ្លូវការរបស់ ABA ដោយប្រើព័ត៌មានខាងក្រោម៖'
                        : "Complete your payment on the merchant's official ABA checkout page using the exact details below:"}
                    </p>
                  </div>

                  <ol className="space-y-2.5 rounded-2xl border border-sakura-primary/12 bg-sakura-soft/60 p-3.5 text-xs text-sakura-text sm:p-4">
                    <li className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {km ? '១. បញ្ចូលចំនួនទឹកប្រាក់ត្រឹមត្រូវ៖ ' : '1. Enter exact amount: '}
                        <strong>
                          {formattedMoney} {session.currency}
                        </strong>
                      </span>
                      {onCopyText && (
                        <Button
                          variant="glass"
                          size="sm"
                          onClick={() =>
                            onCopyText(km ? 'ចំនួនទឹកប្រាក់' : 'Amount', session.amount_decimal)
                          }
                        >
                          {km ? 'ចម្លងទឹកប្រាក់' : 'Copy Amount'}
                        </Button>
                      )}
                    </li>
                    <li className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 break-all">
                        {km ? '២. ដាក់លេខយោង/កំណត់សម្គាល់៖ ' : '2. Include remark/reference: '}
                        <strong className="font-mono">
                          {session.reference_id}
                        </strong>
                      </span>
                      {onCopyText && (
                        <Button
                          variant="glass"
                          size="sm"
                          onClick={() =>
                            onCopyText(km ? 'លេខយោង' : 'Reference', session.reference_id)
                          }
                        >
                          {km ? 'ចម្លងលេខយោង' : 'Copy Ref'}
                        </Button>
                      )}
                    </li>
                  </ol>

                  {safeProviderRedirect ? (
                    <a
                      href={safeProviderRedirect}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block"
                    >
                      <Button
                        variant="primary"
                        size="lg"
                        className="w-full"
                        rightIcon={
                          <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                        }
                      >
                        {km ? 'បើកតំណភ្ជាប់ទូទាត់ ABA ផ្លូវការ' : 'Open Official ABA Payment Link'}
                      </Button>
                    </a>
                  ) : (
                    <p className="rounded-2xl border border-sakura-warning/30 bg-sakura-warning/10 p-3 text-xs text-[#B45309]">
                      {km ? 'តំណភ្ជាប់ប្តូរទិសទូទាត់មិនទាន់មានទេ។' : 'Payment link redirect is currently unavailable.'}
                    </p>
                  )}

                  <div className="flex items-start gap-2.5 rounded-2xl border border-sakura-warning/30 bg-sakura-warning/10 p-3.5 text-xs text-[#92400E]">
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-sakura-warning"
                      aria-hidden="true"
                    />
                    <span>
                      {km ? (
                        <>
                          <strong>សម្គាល់ការផ្ទៀងផ្ទាត់៖</strong> តំណភ្ជាប់ Static Merchant Link មិនផ្ញើ webhook ធនាគារស្វ័យប្រវត្តិទេ។ ស្ថានភាពនឹងរក្សាជា <strong>កំពុងរង់ចាំ</strong> រហូតដល់ការផ្ទៀងផ្ទាត់ជោគជ័យ។
                        </>
                      ) : (
                        <>
                          <strong>Verification Notice:</strong> Static merchant links do not send automated bank webhooks. Opening or returning from the link will not automatically mark this order Paid; status remains <strong>Pending</strong> until verified.
                        </>
                      )}
                    </span>
                  </div>
                </div>
              )}

              <div className="flex w-full flex-wrap items-center justify-between gap-3 border-t border-sakura-primary/10 pt-4">
                <span role="status" className="text-xs text-sakura-muted">
                  {km
                    ? isStaticLink
                      ? 'កំពុងតាមដានស្ថានភាពបង់ប្រាក់ជាប់លាប់ · ទំព័រនឹងផ្លាស់ប្តូរដោយស្វ័យប្រវត្តិពេលបង់រួច។'
                      : 'កំពុងរង់ចាំការបញ្ជាក់ការបង់ប្រាក់...'
                    : isStaticLink
                      ? 'If you already paid, keep your bank receipt and ask the merchant to verify it before paying again.'
                      : session.confirmation_delayed
                        ? 'Waiting for verified payment confirmation. This page will update automatically.'
                        : 'Awaiting verified payment confirmation...'}
                </span>
                {onRefreshStatus && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full sm:w-auto"
                    isLoading={isRefreshing}
                    leftIcon={
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    }
                    onClick={onRefreshStatus}
                  >
                    {km ? 'ធ្វើបច្ចុប្បន្នភាពស្ថានភាព' : 'Refresh Status'}
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* STATE 2A: VERIFIED PAID */}
          {isVerifiedPaid && (
            <div className="sakura-animate-in flex flex-1 flex-col items-center justify-center space-y-5 py-6 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-sakura-success/12 text-sakura-success">
                <CheckCircle2 className="h-9 w-9" aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-2xl font-semibold text-sakura-text">
                  {km ? 'ការទូទាត់ជោគជ័យ (បានផ្ទៀងផ្ទាត់)' : 'Payment Verified'}
                </h2>
                <p className="text-sm text-sakura-muted">
                  {km ? (
                    <>
                      ការបង់ប្រាក់ចំនួន{' '}
                      <strong className="text-sakura-text">
                        {formattedMoney} {session.currency}
                      </strong>{' '}
                      ត្រូវបានបញ្ជាក់ជោគជ័យ។
                    </>
                  ) : (
                    <>
                      Your payment of{' '}
                      <strong className="text-sakura-text">
                        {formattedMoney} {session.currency}
                      </strong>{' '}
                      has been cryptographically verified.
                    </>
                  )}
                </p>
                {session.paid_at && (
                  <p className="font-mono text-xs text-sakura-muted">
                    {km ? 'បញ្ជាក់នៅម៉ោង ' : 'Confirmed at '}
                    {new Date(session.paid_at).toUTCString()}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <Link href={`/checkout/${encodeURIComponent(session.payment_id)}/result`}>
                  <Button variant="secondary" size="md">
                    {km ? 'មើលវិក្កយបត្រ' : 'View Receipt'}
                  </Button>
                </Link>
                {safeReturnUrl && (
                  <a href={safeReturnUrl} rel="noopener noreferrer">
                    <Button
                      variant="primary"
                      size="md"
                      rightIcon={
                        <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                      }
                    >
                      {km ? 'ត្រឡប់ទៅគេហទំព័រវិញ' : 'Return to Merchant'}
                    </Button>
                  </a>
                )}
              </div>
            </div>
          )}

          {/* STATE 2B: AWAITING SETTLEMENT CONFIRMATION (aba_checkout_approved before backend PAID) */}
          {isAwaitingSettlement && (
            <div className="sakura-animate-in flex flex-1 flex-col items-center justify-center space-y-5 py-6 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-sakura-warning/15 text-[#B45309]">
                <Clock className="h-9 w-9" aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-2xl font-semibold text-sakura-text">
                  {km ? 'កំពុងរង់ចាំការបញ្ជាក់ការទូទាត់' : 'Awaiting Settlement Confirmation'}
                </h2>
                <p className="text-sm text-sakura-muted">
                  {km
                    ? 'កំពុងផ្ទៀងផ្ទាត់ប្រតិបត្តិការពីធនាគារជាមួយប្រព័ន្ធ SakuraPay។'
                    : 'Checkout approval signal received. Waiting for cryptographic settlement verification.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                {onRefreshStatus && (
                  <Button variant="primary" size="md" onClick={onRefreshStatus}>
                    {km ? 'ពិនិត្យស្ថានភាពម្តងទៀត' : 'Refresh Status'}
                  </Button>
                )}
                <Link href={`/checkout/${encodeURIComponent(session.payment_id)}/result`}>
                  <Button variant="secondary" size="md">
                    {km ? 'មើលវិក្កយបត្រ' : 'View Receipt'}
                  </Button>
                </Link>
              </div>
            </div>
          )}

          {/* STATE 3: EXPIRED */}
          {!isVerifiedPaid && session.status === 'EXPIRED' && (
            <div className="flex flex-1 flex-col items-center justify-center space-y-4 py-6 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-3xl bg-sakura-soft text-sakura-muted">
                <Clock className="h-7 w-7" aria-hidden="true" />
              </div>
              <div className="max-w-sm space-y-1.5">
                <h2 className="text-xl font-semibold text-sakura-text">
                  {km ? 'វគ្គទូទាត់បានផុតកំណត់' : 'Checkout Session Expired'}
                </h2>
                <p className="text-sm leading-relaxed text-sakura-muted">
                  {km
                    ? isStaticLink
                      ? 'វគ្គទូទាត់នេះត្រូវបានបិទ។ ប្រសិនបើអ្នកបានបង់ប្រាក់រួចហើយ សូមរក្សាបង្កាន់ដៃធនាគារ និងទាក់ទងអាជីវករដើម្បីផ្ទៀងផ្ទាត់មុនពេលបង់ប្រាក់ម្តងទៀត។'
                      : 'វគ្គទូទាត់នេះត្រូវបានបិទ។ សូមត្រឡប់ទៅអាជីវករដើម្បីបង្កើតការបញ្ជាទិញថ្មី។'
                    : isStaticLink
                      ? 'This checkout window has closed. If you already paid, keep your bank receipt and ask the merchant to verify the transfer before starting another payment.'
                      : 'This payment window has closed. Return to the merchant to start a new order.'}
                </p>
              </div>
              {safeReturnUrl && (
                <a href={safeReturnUrl} rel="noopener noreferrer">
                  <Button variant="outline" size="md">
                    {km ? 'ត្រឡប់ទៅហាងវិញ' : 'Return to Merchant Store'}
                  </Button>
                </a>
              )}
            </div>
          )}

          {/* STATE 4: FAILED or CANCELLED */}
          {(session.status === 'FAILED' || session.status === 'CANCELLED') && (
            <div className="flex flex-1 flex-col items-center justify-center space-y-4 py-6 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-3xl bg-sakura-danger/10 text-sakura-danger">
                <XCircle className="h-7 w-7" aria-hidden="true" />
              </div>
              <div className="max-w-sm space-y-1.5">
                <h2 className="text-xl font-semibold text-sakura-text">
                  {km
                    ? session.status === 'CANCELLED'
                      ? 'សំណើទូទាត់ត្រូវបានបោះបង់'
                      : 'ការទូទាត់បានបរាជ័យ'
                    : session.status === 'CANCELLED'
                      ? 'Payment Request Cancelled'
                      : 'Payment Session Failed'}
                </h2>
                <p className="text-sm leading-relaxed text-sakura-muted">
                  {km
                    ? session.status === 'CANCELLED'
                      ? 'វគ្គទូទាត់នេះត្រូវបានបោះបង់ដោយអាជីវករ។'
                      : 'ការទូទាត់មិនអាចបញ្ចប់បានទេ។ សូមត្រឡប់ទៅអាជីវករ ហើយព្យាយាមម្តងទៀត។'
                    : session.status === 'CANCELLED'
                      ? 'This payment session was cancelled by the merchant.'
                      : 'The payment session could not be completed. Please return to the merchant and try again.'}
                </p>
              </div>
              {safeReturnUrl && (
                <a href={safeReturnUrl} rel="noopener noreferrer">
                  <Button variant="outline" size="md">
                    {km ? 'ត្រឡប់ទៅអាជីវករ' : 'Return to Merchant'}
                  </Button>
                </a>
              )}
            </div>
          )}

          {/* STATE 5: REVIEW_REQUIRED or UNKNOWN */}
          {(session.status === 'REVIEW_REQUIRED' || session.status === 'UNKNOWN') && (
            <div className="flex flex-1 flex-col items-center justify-center space-y-4 py-6 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-3xl bg-sakura-warning/15 text-sakura-warning">
                <AlertTriangle className="h-7 w-7" aria-hidden="true" />
              </div>
              <div className="max-w-sm space-y-1.5">
                <h2 className="text-xl font-semibold text-sakura-text">
                  {km
                    ? session.status === 'UNKNOWN'
                      ? 'កំពុងរង់ចាំការបញ្ជាក់ត្រឹមត្រូវ'
                      : 'កំពុងត្រួតពិនិត្យការទូទាត់'
                    : session.status === 'UNKNOWN'
                      ? 'Awaiting Verified Confirmation'
                      : 'Payment Under Verification Review'}
                </h2>
                <p className="text-sm leading-relaxed text-sakura-muted">
                  {km ? (
                    <>
                      ការជូនដំណឹងត្រូវបានទទួលសម្រាប់{' '}
                      <span className="font-mono font-semibold text-sakura-deep">
                        {session.payment_id}
                      </span>{' '}
                      ហើយកំពុងស្ថិតក្នុងជួររង់ចាំការផ្ទៀងផ្ទាត់។
                    </>
                  ) : (
                    <>
                      A notification was received for{' '}
                      <span className="font-mono font-semibold text-sakura-deep">
                        {session.payment_id}
                      </span>{' '}
                      and is queued for merchant reconciliation review.
                    </>
                  )}
                </p>
              </div>
              {safeReturnUrl && (
                <a href={safeReturnUrl} rel="noopener noreferrer">
                  <Button variant="secondary" size="md">
                    {km ? 'ត្រឡប់ទៅអាជីវករ' : 'Return to Merchant'}
                  </Button>
                </a>
              )}
            </div>
          )}
        </GlassCard>
      </div>
    </div>
  );
}

const API_BASE_URL =
  process.env['NEXT_PUBLIC_API_BASE_URL'] ?? 'http://localhost:4000/api/v1';

export function HostedCheckoutPageContainer({
  paymentId,
}: {
  readonly paymentId: string;
}): React.ReactElement {
  const { pushToast } = useToast();
  const [session, setSession] = React.useState<PublicCheckoutSession | null>(
    null,
  );
  const [isLoading, setIsLoading] = React.useState(true);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = React.useState(0);
  const [liveConnected, setLiveConnected] = React.useState(false);
  const { lang, toggleLang, km } = useSakuraLang();
  const activeRequest = React.useRef<AbortController | null>(null);

  const fetchSession = React.useCallback(
    async (silent = false): Promise<void> => {
      if (activeRequest.current) return;
      const request = new AbortController();
      activeRequest.current = request;
      const timeout = window.setTimeout(() => request.abort(), 8000);
      if (!silent) setIsRefreshing(true);
      try {
        const res = await fetch(
          `${API_BASE_URL}/public/checkout/${encodeURIComponent(paymentId)}`,
          { cache: 'no-store', signal: request.signal },
        );
        const body =
          (await res.json()) as ApiResponseEnvelope<PublicCheckoutSession>;

        if (activeRequest.current !== request) return;
        if (!res.ok || !body.success) {
          setErrorMessage(
            !body.success
              ? body.error.message
              : 'Unable to load payment session',
          );
          return;
        }

        setErrorMessage(null);
        setSession(body.data);
        setRemainingSeconds(computeRemainingSeconds(body.data.expires_at));
      } catch {
        if (activeRequest.current === request) setErrorMessage('Unable to refresh payment status. Try again.');
      } finally {
        window.clearTimeout(timeout);
        if (activeRequest.current === request) {
          activeRequest.current = null;
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [paymentId],
  );

  React.useEffect(() => {
    setSession(null);
    setIsLoading(true);
    void fetchSession();
    return () => {
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [fetchSession]);

  // Countdown tick every 1s while PENDING
  React.useEffect(() => {
    if (!session || session.status !== 'PENDING' || session.aba_checkout_approved || !session.expires_at) {
      return;
    }

    const interval = window.setInterval(() => {
      const next = computeRemainingSeconds(session.expires_at);
      setRemainingSeconds(next);
      if (next === 0) {
        window.clearInterval(interval);
        void fetchSession(true);
      }
    }, 1000);

    return () => window.clearInterval(interval);
  }, [session, fetchSession]);

  // Real-time SSE stream + automatic fallback polling while PENDING
  React.useEffect(() => {
    if ((session?.status !== 'PENDING' && session?.status !== 'CREATING') || session?.aba_checkout_approved) {
      setLiveConnected(false);
      return;
    }

    let es: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      es = new EventSource(
        `${API_BASE_URL}/public/checkout/${encodeURIComponent(paymentId)}/stream`,
      );
      es.onopen = () => setLiveConnected(true);
      es.addEventListener('checkout', (event) => {
        try {
          const payload = JSON.parse((event as MessageEvent).data) as PublicCheckoutSession;
          setErrorMessage(null);
          setSession(payload);
          setRemainingSeconds(computeRemainingSeconds(payload.expires_at));
        } catch {
          // Ignore malformed frame
        }
      });
      es.onerror = () => {
        setLiveConnected(false);
      };
    }

    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchSession(true);
      }
    }, 8000);

    return () => {
      setLiveConnected(false);
      es?.close();
      window.clearInterval(poll);
    };
  }, [paymentId, session?.status, session?.aba_checkout_approved, fetchSession]);

  const handleCopy = React.useCallback(
    (label: string, text: string) => {
      void navigator.clipboard?.writeText(text);
      pushToast({
        title: km ? `បានចម្លង ${label}` : `${label} copied`,
        variant: 'info',
        durationMs: 2500,
      });
    },
    [km, pushToast],
  );

  return (
    <div className="min-h-screen bg-sakura-bg bg-sakura-ambient px-4 py-5 sm:px-6 sm:py-8 lg:py-12">
      <header className="mx-auto mb-6 flex max-w-4xl flex-wrap items-center justify-between gap-3 sm:mb-8">
        <Link href="/" className="min-w-0 shrink-0">
          <SakuraBrandMark
            subtitle={km ? 'ទំព័រទូទាត់សុវត្ថិភាព' : 'Hosted Checkout'}
            badgeText={km ? 'សុវត្ថិភាព' : 'SECURE'}
          />
        </Link>
        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
          {liveConnected && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-sakura-primary/20 bg-white/80 px-2.5 py-1 text-[11px] font-semibold text-sakura-deep shadow-sm backdrop-blur-md sm:px-3">
              <span className="h-2 w-2 animate-pulse rounded-full bg-sakura-success" />
              {lang === 'km' ? 'តាមដានផ្ទាល់' : 'Live Sync'}
            </span>
          )}
          <button
            type="button"
            onClick={toggleLang}
            className="rounded-full border border-sakura-primary/20 bg-white/85 px-2.5 py-1 text-[11px] font-semibold text-sakura-deep shadow-sm transition hover:bg-sakura-lavender/60 sm:px-3"
          >
            {lang === 'km' ? 'ខ្មែរ / EN' : 'EN / ខ្មែរ'}
          </button>
          <span className="hidden font-mono text-xs text-sakura-muted sm:inline">{paymentId}</span>
        </div>
      </header>

      <PageTransition>
        {isLoading ? (
          <div className="mx-auto grid max-w-4xl grid-cols-1 gap-5 lg:grid-cols-12">
            <GlassCard className="space-y-4 lg:col-span-5">
              <Skeleton className="h-10 w-48" />
              <Skeleton className="h-28 w-full rounded-2xl" />
              <Skeleton className="h-16 w-full" />
            </GlassCard>
            <GlassCard className="flex flex-col items-center justify-center space-y-4 py-12 lg:col-span-7">
              <Skeleton className="h-52 w-52 rounded-3xl" />
              <Skeleton className="h-4 w-56" />
            </GlassCard>
          </div>
        ) : !session ? (
          <div className="mx-auto max-w-xl">
            <ErrorState
              title={km ? 'មិនមានវគ្គទូទាត់នេះទេ' : 'Checkout session unavailable'}
              description={
                errorMessage ?? (km ? 'រកមិនឃើញតំណភ្ជាប់ទូទាត់ដែលបានស្នើសុំទេ។' : 'The requested payment link was not found.')
              }
              onRetry={() => void fetchSession()}
            />
          </div>
        ) : (
          <>
            {errorMessage && (
              <p role="alert" className="mx-auto mb-4 max-w-4xl text-sm text-sakura-muted">{errorMessage}</p>
            )}
            <CheckoutSessionCard
              session={session}
              remainingSeconds={remainingSeconds}
              isRefreshing={isRefreshing}
              lang={lang}
              onRefreshStatus={() => void fetchSession()}
              onCopyText={handleCopy}
            />
          </>
        )}
      </PageTransition>
    </div>
  );
}
