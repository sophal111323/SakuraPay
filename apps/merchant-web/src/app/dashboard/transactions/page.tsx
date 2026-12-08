'use client';

import {
  Button,
  DataTable,
  type DataTableColumn,
  PageTransition,
  PaymentStatusBadge,
  useSakuraLang,
} from '@sakurapay/ui';
import { Download } from 'lucide-react';
import * as React from 'react';
import {
  MerchantWorkspaceShell,
  useMerchantWorkspace,
} from '../../../components/dashboard/merchant-workspace-shell';
import { formatCheckoutMoney } from '../../../lib/checkout-utils';
import { merchantApiFetch } from '../../../lib/merchant-client';
import { useMerchantRealtimeEvents } from '../../../lib/use-realtime-payments';

interface TxRow {
  payment_id: string;
  reference_id: string;
  amount_decimal: string;
  currency: 'USD' | 'KHR';
  provider: string;
  status: string;
  paid_at: string | null;
  created_at: string;
}

function TransactionsInner(): React.ReactElement {
  const { environment } = useMerchantWorkspace();
  const { km } = useSakuraLang();
  const [rows, setRows] = React.useState<TxRow[]>([]);
  const [loading, setLoading] = React.useState(true);

  const loadRows = React.useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await merchantApiFetch<{ items: TxRow[] }>(
          `/payments?environment=${environment}&status=PAID&limit=50`,
        );
        setRows(res.items);
      } catch {
        if (!silent) setRows([]);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [environment],
  );

  React.useEffect(() => {
    void loadRows();
  }, [loadRows]);

  useMerchantRealtimeEvents(
    React.useCallback(() => {
      void loadRows(true);
    }, [loadRows]),
  );

  const exportCsv = () => {
    const header = 'payment_id,reference_id,amount,currency,provider,paid_at\n';
    const body = rows
      .map(
        (r) =>
          `${r.payment_id},${r.reference_id},${r.amount_decimal},${r.currency},${r.provider},${r.paid_at ?? ''}`,
      )
      .join('\n');
    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sakurapay-settled-${environment.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const columns: readonly DataTableColumn<TxRow>[] = [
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
      key: 'ref',
      header: km ? 'លេខយោង Order' : 'Order Reference',
      render: (r) => <span className="font-mono text-xs">{r.reference_id}</span>,
    },
    {
      key: 'amt',
      header: km ? 'ទឹកប្រាក់បានទូទាត់' : 'Settled Amount',
      render: (r) => (
        <span className="font-semibold">
          {formatCheckoutMoney(r.amount_decimal, r.currency)} {r.currency}
        </span>
      ),
    },
    {
      key: 'status',
      header: km ? 'ការផ្ទៀងផ្ទាត់' : 'Verification',
      render: (r) => <PaymentStatusBadge status={r.status} />,
    },
    {
      key: 'paid_at',
      header: km ? 'ម៉ោងទូទាត់ជោគជ័យ' : 'Settled Timestamp',
      align: 'right',
      render: (r) => (
        <span className="text-xs text-sakura-muted">
          {r.paid_at ? new Date(r.paid_at).toLocaleString() : '—'}
        </span>
      ),
    },
  ];

  return (
    <PageTransition className="space-y-4">
      <div className="flex justify-end">
        <Button
          variant="glass"
          size="sm"
          disabled={rows.length === 0}
          leftIcon={<Download className="h-4 w-4" aria-hidden="true" />}
          onClick={exportCsv}
        >
          {km ? 'ទាញយក CSV ប្រតិបត្តិការជោគជ័យ' : 'Export Settled CSV'}
        </Button>
      </div>
      <DataTable
        columns={columns}
        data={rows}
        isLoading={loading}
        getRowKey={(r) => r.payment_id}
        emptyTitle={km ? 'មិនទាន់មានប្រតិបត្តិការជោគជ័យទេ' : 'No settled transactions yet'}
        emptyDescription={km ? 'មានតែប្រតិបត្តិការ PAID ដែលបានផ្ទៀងផ្ទាត់ត្រឹមត្រូវប៉ុណ្ណោះត្រូវបានបង្ហាញនៅទីនេះ។' : 'Only cryptographically verified PAID transactions appear in the settlement ledger.'}
      />
    </PageTransition>
  );
}

export default function MerchantTransactionsPage(): React.ReactElement {
  const { km } = useSakuraLang();
  return (
    <MerchantWorkspaceShell
      pageTitle={km ? 'ប្រតិបត្តិការជោគជ័យ' : 'Settled Transactions'}
      pageSubtitle={km ? 'បញ្ជីប្រតិបត្តិការដែលបានផ្ទៀងផ្ទាត់ និងទាញយក CSV សម្រាប់ផ្ទៀងផ្ទាត់គណនេយ្យ។' : 'Verified settlement ledger with CSV reconciliation export.'}
    >
      <TransactionsInner />
    </MerchantWorkspaceShell>
  );
}
