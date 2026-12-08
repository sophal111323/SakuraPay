'use client';

import {
  Button,
  ErrorState,
  GlassCard,
  PageTransition,
  PaymentStatusBadge,
  Skeleton,
  StatusBadge,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import * as React from 'react';
import { MerchantWorkspaceShell } from '../../../../components/dashboard/merchant-workspace-shell';
import { formatCheckoutMoney } from '../../../../lib/checkout-utils';
import { merchantApiFetch } from '../../../../lib/merchant-client';
import {
  type RealtimePaymentEventPayload,
  useMerchantRealtimeEvents,
} from '../../../../lib/use-realtime-payments';

export default function MerchantPaymentDetailsPage(): React.ReactElement {
  const params = useParams<{ id: string }>();
  const paymentId = params?.id ?? '';
  const { pushToast } = useToast();
  const { km } = useSakuraLang();
  const [history, setHistory] = React.useState<{
    payment: {
      payment_id: string;
      reference_id: string;
      amount_decimal: string;
      currency: 'USD' | 'KHR';
      provider: string;
      provider_reference: string | null;
      status: string;
      created_at: string;
      paid_at: string | null;
    };
    events: Array<{
      id: string;
      eventType: string;
      fromStatus: string | null;
      toStatus: string;
      createdAt: string;
    }>;
  } | null>(null);
  const [verifications, setVerifications] = React.useState<
    Array<{
      id: string;
      source: string;
      outcome: string;
      signatureValid: boolean;
      amountMatched: boolean;
      currencyMatched: boolean;
      createdAt: string;
    }>
  >([]);
  const [monitoring, setMonitoring] = React.useState<{
    verification_status?: string;
    monitoring_status?: string | null;
    aba_tran_id?: string | null;
    last_checked_at?: string | null;
    webhook_delivery_status?: string | null;
  } | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [err, setErr] = React.useState<string | null>(null);

  const load = React.useCallback(
    async (silent = false) => {
      if (!paymentId) return;
      if (!silent) setLoading(true);
      try {
        const [histRes, verRes, monRes] = await Promise.all([
          merchantApiFetch<NonNullable<typeof history>>(
            `/payments/${encodeURIComponent(paymentId)}/events`,
          ),
          merchantApiFetch<typeof verifications>(
            `/payments/${encodeURIComponent(paymentId)}/verifications`,
          ),
          merchantApiFetch<NonNullable<typeof monitoring>>(
            `/payments/${encodeURIComponent(paymentId)}/monitoring`,
          ).catch(() => null),
        ]);
        setHistory(histRes);
        setVerifications(verRes);
        setMonitoring(monRes);
      } catch (e) {
        if (!silent) setErr(e instanceof Error ? e.message : 'Payment not found');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [paymentId],
  );

  React.useEffect(() => {
    void load();
  }, [load]);

  useMerchantRealtimeEvents(
    React.useCallback(
      (ev: RealtimePaymentEventPayload) => {
        if (ev.publicPaymentId === paymentId || ev.paymentId === paymentId) {
          void load(true);
        }
      },
      [paymentId, load],
    ),
  );

  const handleCancel = async () => {
    try {
      await merchantApiFetch(`/payments/${encodeURIComponent(paymentId)}/cancel`, {
        method: 'POST',
      });
      pushToast({
        title: km ? 'បានបោះបង់ការបង់ប្រាក់' : 'Payment cancelled',
        variant: 'info',
      });
      void load();
    } catch (e) {
      pushToast({
        title: km ? 'មិនអាចបោះបង់ការបង់ប្រាក់បានទេ' : 'Cannot cancel payment',
        description: e instanceof Error ? e.message : km ? 'កំហុស' : 'Error',
        variant: 'danger',
      });
    }
  };

  return (
    <MerchantWorkspaceShell
      pageTitle={km ? `ព័ត៌មានលម្អិតការបង់ប្រាក់ · ${paymentId}` : `Payment Details · ${paymentId}`}
      pageSubtitle={km ? 'កំណត់ត្រាព្រឹត្តិការណ៍ និងដំណើរការផ្ទៀងផ្ទាត់ត្រឹមត្រូវ។' : 'Immutable event log and cryptographic verification audit trail.'}
      headerActions={
        <Link href="/dashboard/payments">
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
          >
            {km ? 'ត្រឡប់ទៅការបង់ប្រាក់' : 'Back to Payments'}
          </Button>
        </Link>
      }
    >
      {loading ? (
        <Skeleton className="h-64 w-full rounded-3xl" />
      ) : err || !history ? (
        <ErrorState description={err ?? (km ? 'រកមិនឃើញការបង់ប្រាក់ទេ' : 'Payment not found')} />
      ) : (
        <PageTransition className="space-y-6">
          <GlassCard padding="lg" tint="soft" className="grid grid-cols-1 gap-6 md:grid-cols-4">
            <div>
              <p className="text-xs text-sakura-muted">{km ? 'ចំនួនទឹកប្រាក់ និងស្ថានភាព' : 'Amount & Status'}</p>
              <p className="mt-1 text-2xl font-bold text-sakura-text">
                {formatCheckoutMoney(
                  history.payment.amount_decimal,
                  history.payment.currency,
                )}{' '}
                {history.payment.currency}
              </p>
              <div className="mt-2">
                <PaymentStatusBadge status={history.payment.status} />
              </div>
            </div>
            <div className="min-w-0 space-y-1 text-xs">
              <p className="text-sakura-muted">{km ? 'លេខយោង (Reference ID)' : 'Reference ID'}</p>
              <p className="break-all font-mono font-semibold text-sakura-text">
                {history.payment.reference_id}
              </p>
              <p className="pt-2 text-sakura-muted">{km ? 'អ្នកផ្តល់សេវា' : 'Provider'}</p>
              <p className="font-medium text-sakura-text">
                {history.payment.provider}
              </p>
            </div>
            <div className="min-w-0 space-y-1 text-xs">
              <p className="text-sakura-muted">{km ? 'ការផ្ទៀងផ្ទាត់ និងការតាមដាន' : 'Verification & Monitor'}</p>
              <p className="break-words font-mono font-semibold text-sakura-deep">
                {monitoring?.verification_status ?? 'UNVERIFIED'} ·{' '}
                {monitoring?.monitoring_status ?? 'NONE'}
              </p>
              <p className="pt-2 text-sakura-muted">{km ? 'លេខ ABA Tran ID' : 'ABA Tran ID'}</p>
              <p className="break-all font-mono font-medium text-sakura-text">
                {monitoring?.aba_tran_id ?? '—'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-start gap-2 md:justify-end">
              {history.payment.status === 'PENDING' && (
                <>
                  <Link
                    href={`/checkout/${history.payment.payment_id}`}
                    target="_blank"
                  >
                    <Button
                      variant="secondary"
                      size="sm"
                      rightIcon={
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      }
                    >
                      {km ? 'បើកទំព័រទូទាត់' : 'Open Checkout'}
                    </Button>
                  </Link>
                  <Button variant="danger" size="sm" onClick={() => void handleCancel()}>
                    {km ? 'បោះបង់វគ្គទូទាត់' : 'Cancel Session'}
                  </Button>
                </>
              )}
            </div>
          </GlassCard>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <GlassCard padding="md" className="space-y-3">
              <h2 className="text-sm font-semibold text-sakura-text">
                {km ? `ព្រឹត្តិការណ៍ការបង់ប្រាក់ (${history.events.length})` : `Payment Events (${history.events.length})`}
              </h2>
              {history.events.map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-sakura-soft/60 px-3.5 py-2.5 text-xs"
                >
                  <span className="font-mono font-semibold text-sakura-deep">
                    {ev.eventType}
                  </span>
                  <span className="text-sakura-muted">
                    {ev.fromStatus ?? 'INIT'} → {ev.toStatus}
                  </span>
                </div>
              ))}
            </GlassCard>

            <GlassCard padding="md" className="space-y-3">
              <h2 className="text-sm font-semibold text-sakura-text">
                {km ? `ការព្យាយាមផ្ទៀងផ្ទាត់ (${verifications.length})` : `Verification Attempts (${verifications.length})`}
              </h2>
              {verifications.length === 0 ? (
                <p className="text-xs text-sakura-muted">
                  {km ? 'មិនទាន់មានកំណត់ត្រាផ្ទៀងផ្ទាត់ពីអ្នកផ្តល់សេវានៅឡើយទេ។' : 'No provider verification callbacks recorded yet.'}
                </p>
              ) : (
                verifications.map((v) => (
                  <div
                    key={v.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-sakura-primary/10 px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-sakura-text">{v.outcome}</p>
                      <p className="text-sakura-muted">{v.source}</p>
                    </div>
                    <StatusBadge
                      label={v.signatureValid ? (km ? 'HMAC ត្រឹមត្រូវ' : 'HMAC Valid') : (km ? 'ហត្ថលេខាមិនត្រឹមត្រូវ' : 'Bad Signature')}
                      tone={v.signatureValid ? 'success' : 'danger'}
                    />
                  </div>
                ))
              )}
            </GlassCard>
          </div>
        </PageTransition>
      )}
    </MerchantWorkspaceShell>
  );
}
