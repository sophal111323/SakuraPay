'use client';

import {
  Button,
  DataTable,
  type DataTableColumn,
  GlassCard,
  Input,
  PageTransition,
  PaymentStatusBadge,
  Select,
  useSakuraLang,
} from '@sakurapay/ui';
import Link from 'next/link';
import * as React from 'react';
import { AdminWorkspaceShell } from '../../components/admin-workspace-shell';
import { adminApiFetch } from '../../lib/admin-client';

interface AdminPaymentRow {
  payment_id: string;
  merchant_name: string;
  environment: string;
  reference_id: string;
  amount_decimal: string;
  currency: string;
  provider: string;
  status: string;
}

export default function AdminPaymentsMonitoringPage(): React.ReactElement {
  const { km } = useSakuraLang();
  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState('');
  const [rows, setRows] = React.useState<AdminPaymentRow[]>([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    setLoading(true);
    const qs = new URLSearchParams();
    if (search.trim()) qs.set('search', search.trim());
    if (status) qs.set('status', status);
    adminApiFetch<AdminPaymentRow[]>(`/admin/payments?${qs.toString()}`)
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, [search, status]);

  const columns: readonly DataTableColumn<AdminPaymentRow>[] = [
    {
      key: 'id',
      header: km ? 'លេខសម្គាល់ការបង់ប្រាក់' : 'Payment ID',
      render: (r) => (
        <span className="font-mono text-xs font-semibold text-sakura-deep">
          {r.payment_id}
        </span>
      ),
    },
    {
      key: 'merchant',
      header: km ? 'អាជីវករ' : 'Merchant',
      render: (r) => <span className="font-medium">{r.merchant_name}</span>,
    },
    {
      key: 'amount',
      header: km ? 'ទឹកប្រាក់ (មិនអាចកែប្រែ)' : 'Amount (Immutable)',
      render: (r) => (
        <span className="font-mono font-semibold">
          {r.amount_decimal} {r.currency}
        </span>
      ),
    },
    {
      key: 'status',
      header: km ? 'ស្ថានភាព' : 'Status',
      render: (r) => <PaymentStatusBadge status={r.status} />,
    },
    {
      key: 'inspect',
      header: km ? 'សវនកម្ម' : 'Audit',
      align: 'right',
      render: (r) => (
        <Link href={`/payments/${r.payment_id}`}>
          <Button size="sm" variant="outline">
            {km ? 'ព្រឹត្តិការណ៍ និងភស្តុតាង' : 'Events & Proofs'}
          </Button>
        </Link>
      ),
    },
  ];

  return (
    <AdminWorkspaceShell
      pageTitle={km ? 'តាមដានការបង់ប្រាក់' : 'Payment Monitoring'}
      pageSubtitle={km ? 'កម្មវិធីត្រួតពិនិត្យការបង់ប្រាក់ឆ្លងអាជីវករ (សម្រាប់តែអានប៉ុណ្ណោះ)។' : 'Read-only cross-tenant payment inspector. Administrators cannot mutate amounts or fabricate PAID statuses.'}
    >
      <PageTransition className="space-y-5">
        <GlassCard padding="md" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            placeholder={km ? 'ស្វែងរក PAY-... ឬ លេខយោង...' : 'Search PAY-... or Reference...'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            options={[
              { value: '', label: km ? 'ស្ថានភាពទូទាត់ទាំងអស់' : 'All Payment States' },
              { value: 'PENDING', label: km ? 'កំពុងរង់ចាំ' : 'Pending' },
              { value: 'PAID', label: km ? 'បានបង់ប្រាក់' : 'Paid' },
              { value: 'REVIEW_REQUIRED', label: km ? 'ត្រូវការត្រួតពិនិត្យ' : 'Review Required' },
              { value: 'FAILED', label: km ? 'បរាជ័យ' : 'Failed' },
              { value: 'EXPIRED', label: km ? 'ផុតកំណត់' : 'Expired' },
            ]}
          />
        </GlassCard>

        <DataTable
          columns={columns}
          data={rows}
          isLoading={loading}
          getRowKey={(r) => r.payment_id}
          emptyTitle={km ? 'រកមិនឃើញការបង់ប្រាក់ទេ' : 'No platform payments found'}
        />
      </PageTransition>
    </AdminWorkspaceShell>
  );
}
