'use client';

import type { ApiResponseEnvelope } from '@sakurapay/shared';
import {
  Button,
  ErrorState,
  GlassCard,
  PageTransition,
  PaymentStatusBadge,
  SakuraBrandMark,
  Skeleton,
  useSakuraLang,
} from '@sakurapay/ui';
import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import * as React from 'react';
import {
  formatCheckoutMoney,
  type PublicCheckoutSession,
  sanitizeMerchantReturnUrl,
} from '../../../../lib/checkout-utils';

const API_BASE_URL =
  process.env['NEXT_PUBLIC_API_BASE_URL'] ?? 'http://localhost:4000/api/v1';

export default function PaymentResultByIdPage(): React.ReactElement {
  const params = useParams<{ paymentId: string }>();
  const paymentId = params?.paymentId ?? '';
  const { km } = useSakuraLang();
  const [session, setSession] = React.useState<PublicCheckoutSession | null>(
    null,
  );
  const [loading, setLoading] = React.useState(true);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!paymentId) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch(
          `${API_BASE_URL}/public/checkout/${encodeURIComponent(paymentId)}`,
          { cache: 'no-store' },
        );
        const body =
          (await res.json()) as ApiResponseEnvelope<PublicCheckoutSession>;
        if (!active) return;
        if (!res.ok || !body.success) {
          setErr(
            !body.success
              ? body.error.message
              : km
                ? 'រកមិនឃើញវិក្កយបត្រទេ'
                : 'Receipt not found',
          );
        } else {
          setSession(body.data);
        }
      } catch {
        if (active)
          setErr(
            km
              ? 'មិនអាចផ្ទុកលទ្ធផលការបង់ប្រាក់បានទេ'
              : 'Unable to load authoritative payment result',
          );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [paymentId, km]);

  const safeReturnUrl = sanitizeMerchantReturnUrl(session?.return_url);

  return (
    <div className="min-h-screen bg-sakura-bg bg-sakura-ambient px-4 py-10 sm:px-6">
      <header className="mx-auto mb-8 flex max-w-lg items-center justify-between">
        <Link href="/">
          <SakuraBrandMark subtitle={km ? 'វិក្កយបត្រទូទាត់' : 'Payment Receipt'} />
        </Link>
      </header>

      <PageTransition className="mx-auto max-w-lg">
        {loading ? (
          <GlassCard padding="lg" className="space-y-4">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-24 w-full" />
          </GlassCard>
        ) : err || !session ? (
          <ErrorState
            title={km ? 'មិនមានលទ្ធផលការបង់ប្រាក់ទេ' : 'Payment result unavailable'}
            description={err ?? (km ? 'រកមិនឃើញវគ្គទូទាត់ទេ' : 'Session not found')}
          />
        ) : (
          <GlassCard padding="lg" className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-sakura-muted">
                  {km ? 'អាជីវករ' : 'Merchant'}
                </p>
                <h1 className="text-lg font-semibold text-sakura-text">
                  {session.merchant.business_name}
                </h1>
              </div>
              <PaymentStatusBadge status={session.status} />
            </div>

            <div className="rounded-2xl border border-sakura-primary/12 bg-sakura-soft/65 p-5 text-center">
              <p className="text-xs uppercase tracking-wider text-sakura-muted">
                {km ? 'ចំនួនទឹកប្រាក់ប្រតិបត្តិការ' : 'Transaction Amount'}
              </p>
              <p className="mt-1 text-3xl font-bold text-sakura-text">
                {formatCheckoutMoney(session.amount_decimal, session.currency)}{' '}
                <span className="text-sm font-medium text-sakura-muted">
                  {session.currency}
                </span>
              </p>
            </div>

            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between border-b border-sakura-primary/10 pb-2">
                <dt className="text-sakura-muted">{km ? 'លេខសម្គាល់ការបង់ប្រាក់' : 'Payment ID'}</dt>
                <dd className="font-mono font-semibold text-sakura-deep">
                  {session.payment_id}
                </dd>
              </div>
              <div className="flex justify-between border-b border-sakura-primary/10 pb-2">
                <dt className="text-sakura-muted">{km ? 'លេខយោង Order' : 'Order Reference'}</dt>
                <dd className="font-mono text-sakura-text">
                  {session.reference_id}
                </dd>
              </div>
              <div className="flex justify-between border-b border-sakura-primary/10 pb-2">
                <dt className="text-sakura-muted">{km ? 'បានផ្ទៀងផ្ទាត់នៅម៉ោង' : 'Verified Paid At'}</dt>
                <dd className="font-mono text-sakura-text">
                  {session.paid_at
                    ? new Date(session.paid_at).toUTCString()
                    : km
                      ? 'មិនទាន់ទូទាត់'
                      : 'Not settled'}
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              {session.status === 'PENDING' && (
                <Link href={`/checkout/${session.payment_id}`}>
                  <Button variant="secondary">
                    {km ? 'ត្រឡប់ទៅទំព័រទូទាត់' : 'Back to Checkout'}
                  </Button>
                </Link>
              )}
              {safeReturnUrl && (
                <a href={safeReturnUrl} rel="noopener noreferrer">
                  <Button
                    variant="primary"
                    rightIcon={
                      <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                    }
                  >
                    {km ? 'ត្រឡប់ទៅអាជីវករ' : 'Return to Merchant'}
                  </Button>
                </a>
              )}
            </div>

            <p className="flex items-center gap-1.5 text-[11px] text-sakura-muted">
              <ShieldCheck className="h-3.5 w-3.5 text-sakura-primary" />
              <span>
                {km
                  ? 'វិក្កយបត្រផ្លូវការត្រូវបានទាញយកផ្ទាល់ពីម៉ាស៊ីនទូទាត់ SakuraPay។'
                  : 'Authoritative receipt retrieved directly from SakuraPay Payment Engine.'}
              </span>
            </p>
          </GlassCard>
        )}
      </PageTransition>
    </div>
  );
}
