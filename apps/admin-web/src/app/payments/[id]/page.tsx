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
} from '@sakurapay/ui';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import * as React from 'react';
import { AdminWorkspaceShell } from '../../../components/admin-workspace-shell';
import { adminApiFetch } from '../../../lib/admin-client';

export default function AdminPaymentDetailPage(): React.ReactElement {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? '';
  const { km } = useSakuraLang();
  const [data, setData] = React.useState<{
    payment: {
      payment_id: string;
      merchant_name: string;
      reference_id: string;
      amount_decimal: string;
      currency: string;
      provider: string;
      status: string;
    };
    events: Array<{
      id: string;
      eventType: string;
      fromStatus: string | null;
      toStatus: string;
      createdAt: string;
    }>;
    verifications: Array<{
      id: string;
      source: string;
      outcome: string;
      signatureValid: boolean;
      amountMatched: boolean;
      currencyMatched: boolean;
      createdAt: string;
    }>;
  } | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    if (!id) return;
    adminApiFetch<NonNullable<typeof data>>(
      `/admin/payments/${encodeURIComponent(id)}`,
    )
      .then(setData)
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, [id]);

  return (
    <AdminWorkspaceShell
      pageTitle={km ? `សវនកម្មការបង់ប្រាក់ · ${id}` : `Payment Audit · ${id}`}
      pageSubtitle={km ? 'ការត្រួតពិនិត្យការផ្លាស់ប្តូរស្ថានភាព និងការព្យាយាមផ្ទៀងផ្ទាត់ (សម្រាប់តែអានប៉ុណ្ណោះ)។' : 'Read-only inspection of state transitions and cryptographic verification attempts.'}
      headerActions={
        <Link href="/payments">
          <Button size="sm" variant="ghost">
            {km ? '← ត្រឡប់ទៅការបង់ប្រាក់' : '← Back to Payments'}
          </Button>
        </Link>
      }
    >
      {loading ? (
        <Skeleton className="h-64 w-full rounded-3xl" />
      ) : !data ? (
        <ErrorState description={km ? 'រកមិនឃើញកំណត់ត្រាបង់ប្រាក់ទេ' : 'Payment record not found'} />
      ) : (
        <PageTransition className="space-y-6">
          <GlassCard padding="lg" className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs text-sakura-muted">
                {data.payment.merchant_name} · {km ? 'លេខយោង' : 'Ref'} {data.payment.reference_id}
              </p>
              <p className="mt-1 text-2xl font-bold text-sakura-text">
                {data.payment.amount_decimal} {data.payment.currency}
              </p>
            </div>
            <PaymentStatusBadge status={data.payment.status} />
          </GlassCard>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <GlassCard padding="md" className="space-y-2.5">
              <h2 className="text-sm font-semibold">
                {km ? `ព្រឹត្តិការណ៍ការបង់ប្រាក់ (${data.events.length})` : `Payment Events (${data.events.length})`}
              </h2>
              {data.events.map((ev) => (
                <div
                  key={ev.id}
                  className="flex justify-between rounded-2xl bg-sakura-soft/65 px-3.5 py-2.5 text-xs"
                >
                  <span className="font-mono font-semibold text-sakura-deep">
                    {ev.eventType}
                  </span>
                  <span>
                    {ev.fromStatus ?? 'INIT'} → {ev.toStatus}
                  </span>
                </div>
              ))}
            </GlassCard>

            <GlassCard padding="md" className="space-y-2.5">
              <h2 className="text-sm font-semibold">
                {km ? `ការព្យាយាមផ្ទៀងផ្ទាត់ (${data.verifications.length})` : `Verification Attempts (${data.verifications.length})`}
              </h2>
              {data.verifications.map((v) => (
                <div
                  key={v.id}
                  className="flex items-center justify-between rounded-2xl border border-sakura-primary/10 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold">{v.outcome}</p>
                    <p className="text-sakura-muted">{v.source}</p>
                  </div>
                  <StatusBadge
                    label={v.signatureValid ? (km ? 'ហត្ថលេខាត្រឹមត្រូវ' : 'Signature Valid') : (km ? 'ហត្ថលេខាត្រូវបានបដិសេធ' : 'Signature Rejected')}
                    tone={v.signatureValid ? 'success' : 'danger'}
                  />
                </div>
              ))}
            </GlassCard>
          </div>
        </PageTransition>
      )}
    </AdminWorkspaceShell>
  );
}
