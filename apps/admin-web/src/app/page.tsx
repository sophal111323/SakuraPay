'use client';

import {
  BentoCard,
  BentoGrid,
  Button,
  DataTable,
  type DataTableColumn,
  ErrorState,
  PageTransition,
  StatCard,
  StatCardSkeleton,
  StatusBadge,
  useSakuraLang,
} from '@sakurapay/ui';
import {
  Building2,
  CheckCircle2,
  DollarSign,
  ShieldAlert,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { AdminWorkspaceShell } from '../components/admin-workspace-shell';
import { adminApiFetch } from '../lib/admin-client';

interface AdminOverviewData {
  merchants: {
    total: number;
    byStatus: Record<string, number>;
  };
  payments: {
    total: number;
    paid: number;
    pending: number;
    reviewRequired: number;
    failed: number;
    usdPaidVolume: string;
    khrPaidVolume: string;
  };
  securityAndWebhooks: {
    activeApiKeys: number;
    retryingWebhooks: number;
    deadLetterWebhooks: number;
  };
  recentAudits: Array<{
    id: string;
    actorType: string;
    action: string;
    entityType: string;
    createdAt: string;
  }>;
}

export default function AdminOverviewPage(): React.ReactElement {
  const { km } = useSakuraLang();
  const [data, setData] = React.useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApiFetch<AdminOverviewData>('/admin/overview');
      setData(res);
      setError(null);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : km
            ? 'មិនអាចផ្ទុកទិដ្ឋភាពទូទៅបានទេ'
            : 'Unable to load overview',
      );
    } finally {
      setLoading(false);
    }
  }, [km]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const auditCols: readonly DataTableColumn<
    AdminOverviewData['recentAudits'][number]
  >[] = [
    {
      key: 'action',
      header: km ? 'សកម្មភាពសវនកម្ម' : 'Audited Action',
      render: (a) => (
        <span className="font-mono text-xs font-semibold text-sakura-deep">
          {a.action}
        </span>
      ),
    },
    {
      key: 'actor',
      header: km ? 'ប្រភេទអ្នកអនុវត្ត' : 'Actor Realm',
      render: (a) => (
        <StatusBadge label={a.actorType} tone="purple" showDot={false} />
      ),
    },
    {
      key: 'entity',
      header: km ? 'ប្រភេទទិន្នន័យ' : 'Entity',
      render: (a) => <span className="text-xs">{a.entityType}</span>,
    },
    {
      key: 'time',
      header: km ? 'ពេលវេលា' : 'Timestamp',
      align: 'right',
      render: (a) => (
        <span className="text-xs text-sakura-muted">
          {new Date(a.createdAt).toLocaleString()}
        </span>
      ),
    },
  ];

  const stateLabel = (st: string) => {
    if (!km) return st;
    if (st === 'PENDING') return 'រង់ចាំអនុម័ត (PENDING)';
    if (st === 'ACTIVE') return 'សកម្ម (ACTIVE)';
    if (st === 'SUSPENDED') return 'ផ្អាក (SUSPENDED)';
    if (st === 'REJECTED') return 'បដិសេធ (REJECTED)';
    return st;
  };

  return (
    <AdminWorkspaceShell
      pageTitle={km ? 'ទិដ្ឋភាពទូទៅនៃប្រព័ន្ធ' : 'Platform Overview'}
      pageSubtitle={km ? 'ការគ្រប់គ្រងអាជីវករទាំងអស់ ស្ថិតិការទូទាត់ និងកំណត់ត្រាសវនកម្ម។' : 'Cross-tenant merchant governance, payment settlement telemetry, and immutable audit stream.'}
    >
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCardSkeleton />
          <StatCardSkeleton />
          <StatCardSkeleton />
          <StatCardSkeleton />
        </div>
      ) : error || !data ? (
        <ErrorState
          description={error ?? (km ? 'បរាជ័យ' : 'Failed')}
          onRetry={() => void load()}
        />
      ) : (
        <PageTransition className="space-y-7">
          <section className="sakura-stagger-grid grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label={km ? 'អាជីវករសរុប' : 'Total Merchants'}
              value={String(data.merchants.total)}
              subtitle={km ? `${data.merchants.byStatus['PENDING'] ?? 0} កំពុងរង់ចាំអនុម័ត` : `${data.merchants.byStatus['PENDING'] ?? 0} awaiting approval`}
              icon={<Building2 className="h-4 w-4" aria-hidden="true" />}
            />
            <StatCard
              label={km ? 'ទំហំទឹកប្រាក់ USD បានផ្ទៀងផ្ទាត់' : 'Verified USD Volume'}
              value={`$${data.payments.usdPaidVolume}`}
              subtitle={`+ ៛${Number(data.payments.khrPaidVolume).toLocaleString()} KHR`}
              icon={<DollarSign className="h-4 w-4" aria-hidden="true" />}
            />
            <StatCard
              label={km ? 'ការបញ្ជាទិញបានបង់ជោគជ័យ' : 'Verified Paid Orders'}
              value={String(data.payments.paid)}
              subtitle={km ? `ក្នុងចំណោម ${data.payments.total} វគ្គសរុប` : `of ${data.payments.total} total sessions`}
              icon={<CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
            />
            <StatCard
              label={km ? 'ការជូនដំណឹងត្រួតពិនិត្យ / DLQ' : 'Review / DLQ Alerts'}
              value={String(
                data.payments.reviewRequired +
                  data.securityAndWebhooks.deadLetterWebhooks,
              )}
              subtitle={km ? `${data.payments.reviewRequired} ការបង់ប្រាក់ · ${data.securityAndWebhooks.deadLetterWebhooks} webhooks` : `${data.payments.reviewRequired} payments · ${data.securityAndWebhooks.deadLetterWebhooks} webhooks`}
              icon={<ShieldAlert className="h-4 w-4" aria-hidden="true" />}
            />
          </section>

          <BentoGrid>
            <BentoCard
              colSpan={8}
              eyebrow={km ? 'សវនកម្មអចិន្ត្រៃយ៍' : 'Immutable Governance'}
              title={km ? 'កំណត់ត្រាសវនកម្មថ្មីៗ' : 'Recent Platform Audit Trail'}
              action={
                <Link href="/audit-logs">
                  <Button size="sm" variant="ghost">
                    {km ? 'មើលទាំងអស់ →' : 'All Logs →'}
                  </Button>
                </Link>
              }
            >
              <DataTable
                columns={auditCols}
                data={data.recentAudits}
                getRowKey={(a) => a.id}
              />
            </BentoCard>

            <BentoCard
              colSpan={4}
              tint="soft"
              eyebrow={km ? 'បែងចែកតាមស្ថានភាព' : 'Tenant Breakdown'}
              title={km ? 'អាជីវករតាមស្ថានភាព' : 'Merchants by State'}
            >
              <div className="space-y-2.5 text-xs">
                {(['PENDING', 'ACTIVE', 'SUSPENDED', 'REJECTED'] as const).map(
                  (st) => (
                    <div
                      key={st}
                      className="flex items-center justify-between rounded-2xl bg-white/85 px-3.5 py-2.5"
                    >
                      <span className="font-medium text-sakura-text">
                        {stateLabel(st)}
                      </span>
                      <span className="font-mono font-bold text-sakura-deep">
                        {data.merchants.byStatus[st] ?? 0}
                      </span>
                    </div>
                  ),
                )}
              </div>
            </BentoCard>
          </BentoGrid>
        </PageTransition>
      )}
    </AdminWorkspaceShell>
  );
}
