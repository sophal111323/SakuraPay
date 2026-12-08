'use client';

import {
  BentoCard,
  BentoGrid,
  Button,
  DataTable,
  type DataTableColumn,
  ErrorState,
  MerchantStatusBadge,
  PageTransition,
  PaymentStatusBadge,
  PaymentSuccessTrendChart,
  PaymentVolumeChart,
  StatCard,
  StatCardSkeleton,
  StatusBadge,
  useSakuraLang,
} from '@sakurapay/ui';
import {
  Activity,
  CheckCircle2,
  Clock,
  DollarSign,
  KeyRound,
  Link2,
  Plus,
  ShieldCheck,
  Webhook,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import {
  MerchantWorkspaceShell,
  useMerchantWorkspace,
} from '../../components/dashboard/merchant-workspace-shell';
import { formatCheckoutMoney } from '../../lib/checkout-utils';
import { merchantApiFetch } from '../../lib/merchant-client';
import { useMerchantRealtimeEvents } from '../../lib/use-realtime-payments';

interface OverviewAnalyticsResponse {
  environment: 'LIVE' | 'TEST';
  kpis: {
    totalPayments: number;
    successfulPayments: number;
    pendingPayments: number;
    failedPayments: number;
    reviewRequiredPayments: number;
    usdPaidVolume: string;
    khrPaidVolume: string;
    successRatePercent: number;
    activeApiKeysCount: number;
    activeWebhooksCount: number;
    retryingWebhooksCount: number;
  };
  volumeSeries: Array<{ label: string; amount: number }>;
  trendSeries: Array<{ label: string; paid: number; pendingOrFailed: number }>;
  recentTransactions: Array<{
    payment_id: string;
    reference_id: string;
    amount_decimal: string;
    currency: 'USD' | 'KHR';
    provider: string;
    status: string;
    created_at: string;
  }>;
}

function OverviewInner(): React.ReactElement {
  const { merchant, environment } = useMerchantWorkspace();
  const { km } = useSakuraLang();
  const [data, setData] = React.useState<OverviewAnalyticsResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const res = await merchantApiFetch<OverviewAnalyticsResponse>(
        `/merchant/analytics?environment=${environment}`,
      );
      setData(res);
    } catch (err) {
      if (!silent) {
        setError(
          err instanceof Error
            ? err.message
            : km
              ? 'មិនអាចផ្ទុកស្ថិតិបានទេ'
              : 'Unable to load analytics',
        );
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [environment, km]);

  React.useEffect(() => {
    void load();
  }, [load]);

  useMerchantRealtimeEvents(
    React.useCallback(() => {
      void load(true);
    }, [load]),
  );

  const columns: readonly DataTableColumn<
    OverviewAnalyticsResponse['recentTransactions'][number]
  >[] = [
    {
      key: 'id',
      header: km ? 'លេខសម្គាល់ការបង់ប្រាក់' : 'Payment ID',
      render: (r) => (
        <Link
          href={`/dashboard/payments/${r.payment_id}`}
          className="font-mono text-xs font-semibold text-sakura-deep hover:underline"
        >
          {r.payment_id}
        </Link>
      ),
    },
    {
      key: 'ref',
      header: km ? 'លេខយោង' : 'Reference',
      render: (r) => <span className="font-mono text-xs">{r.reference_id}</span>,
    },
    {
      key: 'amount',
      header: km ? 'ចំនួនទឹកប្រាក់' : 'Amount',
      render: (r) => (
        <span className="font-semibold">
          {formatCheckoutMoney(r.amount_decimal, r.currency)} {r.currency}
        </span>
      ),
    },
    {
      key: 'status',
      header: km ? 'ស្ថានភាព' : 'Status',
      render: (r) => <PaymentStatusBadge status={r.status} />,
    },
  ];

  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, idx) => (
          <StatCardSkeleton key={idx} />
        ))}
      </div>
    );
  }

  if (error || !data) {
    return (
      <ErrorState
        description={error ?? (km ? 'មិនមានទិន្នន័យស្ថិតិទេ' : 'No analytics available')}
        onRetry={() => void load()}
      />
    );
  }

  const { kpis } = data;

  return (
    <PageTransition className="space-y-7">
      {/* 6 Required Overview KPI Cards */}
      <section className="sakura-stagger-grid grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard
          label={km ? 'ការបង់ប្រាក់សរុប' : 'Total Payments'}
          value={String(kpis.totalPayments)}
          subtitle={km ? `សំណើក្នុងមុខងារ ${environment}` : `${environment} mode requests`}
          icon={<Activity className="h-4 w-4" aria-hidden="true" />}
        />
        <StatCard
          label={km ? 'ការបង់ប្រាក់ជោគជ័យ' : 'Successful Payments'}
          value={String(kpis.successfulPayments)}
          subtitle={km ? 'បានផ្ទៀងផ្ទាត់ត្រឹមត្រូវ (PAID)' : 'Cryptographically verified PAID'}
          icon={<CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
        />
        <StatCard
          label={km ? 'កំពុងរង់ចាំទូទាត់' : 'Pending Payments'}
          value={String(kpis.pendingPayments)}
          subtitle={km ? 'កំពុងរង់ចាំភស្តុតាងទូទាត់' : 'Awaiting settlement proof'}
          icon={<Clock className="h-4 w-4" aria-hidden="true" />}
        />
        <StatCard
          label={km ? 'ការបង់ប្រាក់បរាជ័យ' : 'Failed Payments'}
          value={String(kpis.failedPayments)}
          subtitle={km ? `${kpis.reviewRequiredPayments} ត្រូវការត្រួតពិនិត្យ` : `${kpis.reviewRequiredPayments} flagged for review`}
          icon={<XCircle className="h-4 w-4" aria-hidden="true" />}
        />
        <StatCard
          label={km ? 'ទំហំទឹកប្រាក់បានផ្ទៀងផ្ទាត់សរុប' : 'Total Verified Volume'}
          value={`$${kpis.usdPaidVolume}`}
          subtitle={`+ ៛${Number(kpis.khrPaidVolume).toLocaleString()} KHR`}
          icon={<DollarSign className="h-4 w-4" aria-hidden="true" />}
        />
        <StatCard
          label={km ? 'អត្រាជោគជ័យ' : 'Success Rate'}
          value={`${kpis.successRatePercent}%`}
          trend={{
            value: environment,
            direction: kpis.successRatePercent >= 50 ? 'up' : 'neutral',
          }}
          subtitle={km ? 'ជោគជ័យ / ប្រតិបត្តិការសរុប' : 'Verified settlements / total'}
          icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
        />
      </section>

      {/* Charts + Bento Grid */}
      <BentoGrid>
        <BentoCard
          colSpan={8}
          eyebrow={km ? 'សកម្មភាព ៧ ថ្ងៃចុងក្រោយ' : '7-Day Performance'}
          title={km ? 'ទំហំទូទាត់បានផ្ទៀងផ្ទាត់ (គិតជា USD)' : 'Verified Payment Volume (USD Equiv.)'}
          description={km ? 'មានតែការទូទាត់ PAID ដែលបានផ្ទៀងផ្ទាត់ត្រឹមត្រូវប៉ុណ្ណោះត្រូវបានរាប់បញ្ចូល។' : 'Only cryptographically verified PAID settlements contribute to volume.'}
        >
          <PaymentVolumeChart data={data.volumeSeries} />
        </BentoCard>

        <BentoCard
          colSpan={4}
          tint="soft"
          eyebrow={km ? 'អត្រាបំប្លែង' : 'Conversion'}
          title={km ? 'និន្នាការជោគជ័យនៃការទូទាត់' : 'Payment Success Trends'}
          description={km ? 'ប្រៀបធៀប PAID ប្រចាំថ្ងៃ និងកំពុងរង់ចាំ។' : 'Daily verified PAID vs pending/other sessions.'}
        >
          <PaymentSuccessTrendChart data={data.trendSeries} />
        </BentoCard>

        <BentoCard
          colSpan={4}
          tint="lavender"
          title={km ? 'ស្ថានភាពគណនី' : 'Account Status'}
          description={km ? 'ស្ថានភាពការអនុម័ត និងការប្រើប្រាស់របស់អាជីវករ។' : 'Merchant compliance & live activation state.'}
          icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
        >
          <div className="space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/85 px-3.5 py-2.5">
              <span className="text-sakura-muted">{km ? 'ស្ថានភាពគណនី' : 'Workspace Status'}</span>
              <MerchantStatusBadge status={merchant.status} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/85 px-3.5 py-2.5">
              <span className="text-sakura-muted">{km ? 'រូបិយប័ណ្ណលំនាំដើម' : 'Default Currency'}</span>
              <StatusBadge label={merchant.defaultCurrency} tone="purple" showDot={false} />
            </div>
          </div>
        </BentoCard>

        <BentoCard
          colSpan={4}
          title={km ? 'ស្ថានភាព API & Webhook' : 'API & Webhook Status'}
          description={km ? 'សោ API សកម្ម និងសុខភាពការផ្ញើ Webhook។' : 'Active credentials and transactional outbox health.'}
          icon={<Webhook className="h-4 w-4" aria-hidden="true" />}
        >
          <div className="space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-sakura-primary/10 bg-sakura-soft/60 px-3.5 py-2.5">
              <span className="flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 shrink-0 text-sakura-primary" />
                <span>{km ? `សោ API សកម្ម (${environment})` : `Active ${environment} API Keys`}</span>
              </span>
              <span className="font-semibold">{kpis.activeApiKeysCount}</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-sakura-primary/10 bg-sakura-soft/60 px-3.5 py-2.5">
              <span>{km ? 'ចំណុចទទួល Webhook' : 'Webhook Endpoints'}</span>
              <StatusBadge
                label={km ? `${kpis.activeWebhooksCount} សកម្ម · ${kpis.retryingWebhooksCount} កំពុងព្យាយាមម្តងទៀត` : `${kpis.activeWebhooksCount} Active · ${kpis.retryingWebhooksCount} Retrying`}
                tone={kpis.retryingWebhooksCount > 0 ? 'warning' : 'success'}
              />
            </div>
          </div>
        </BentoCard>

        <BentoCard
          colSpan={4}
          title={km ? 'សកម្មភាពរហ័ស' : 'Quick Actions'}
          description={km ? 'កំណត់តំណភ្ជាប់ទូទាត់ សោ API ឬតេស្តការបង់ប្រាក់។' : 'Configure payment links, keys, or test checkouts.'}
          icon={<Link2 className="h-4 w-4" aria-hidden="true" />}
        >
          <div className="flex flex-wrap gap-2 pt-1">
            <Link href="/dashboard/payments">
              <Button size="sm" variant="primary">
                {km ? 'គ្រប់គ្រងការបង់ប្រាក់' : 'Manage Payments'}
              </Button>
            </Link>
            <Link href="/dashboard/api-keys">
              <Button size="sm" variant="secondary">
                {km ? 'សោ API និងតំណ ABA' : 'API Keys & ABA Links'}
              </Button>
            </Link>
            <Link href="/dashboard/webhooks">
              <Button size="sm" variant="glass">
                {km ? 'Webhooks' : 'Webhooks'}
              </Button>
            </Link>
          </div>
        </BentoCard>
      </BentoGrid>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-sakura-text">
            {km ? 'ប្រតិបត្តិការថ្មីៗ' : 'Recent Transactions'}
          </h2>
          <Link href="/dashboard/payments">
            <Button variant="ghost" size="sm">
              {km ? 'មើលទាំងអស់' : 'View All'}
            </Button>
          </Link>
        </div>
        <DataTable
          columns={columns}
          data={data.recentTransactions}
          getRowKey={(r) => r.payment_id}
          emptyTitle={km ? 'មិនទាន់មានការបង់ប្រាក់ក្នុងមុខងារនេះទេ' : 'No payments in this environment yet'}
          emptyDescription={km ? 'សូមកំណត់ ABA Link ឬ TEST MockProvider រួចបង្កើតការបង់ប្រាក់ដំបូង។' : 'Configure your ABA Link or TEST MockProvider and create your first payment session.'}
        />
      </section>
    </PageTransition>
  );
}

export default function MerchantDashboardOverviewPage(): React.ReactElement {
  const { km } = useSakuraLang();
  return (
    <MerchantWorkspaceShell
      pageTitle={km ? 'ទិដ្ឋភាពទូទៅនៃប្រព័ន្ធ' : 'Gateway Overview'}
      pageSubtitle={km ? 'ទិន្នន័យពេលវេលាពិត ស្ថានភាពផ្ទៀងផ្ទាត់ និងប្រតិបត្តិការថ្មីៗ។' : 'Live metrics, settlement verification status, and recent payment activity.'}
      headerActions={
        <Link href="/dashboard/payments">
          <Button
            variant="primary"
            leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
          >
            {km ? 'បង្កើតការបង់ប្រាក់ថ្មី' : 'New Payment'}
          </Button>
        </Link>
      }
    >
      <OverviewInner />
    </MerchantWorkspaceShell>
  );
}
