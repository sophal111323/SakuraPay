'use client';

import {
  DataTable,
  type DataTableColumn,
  PageTransition,
  Select,
  StatusBadge,
  useSakuraLang,
} from '@sakurapay/ui';
import * as React from 'react';
import { AdminWorkspaceShell } from '../../components/admin-workspace-shell';
import { adminApiFetch } from '../../lib/admin-client';

interface AdminDeliveryRow {
  id: string;
  deliveryEventId: string;
  merchantId: string;
  attemptCount: number;
  httpStatus: number | null;
  status: string;
  paymentEvent: { eventType: string };
}

export default function AdminWebhooksPage(): React.ReactElement {
  const { km } = useSakuraLang();
  const [status, setStatus] = React.useState('');
  const [rows, setRows] = React.useState<AdminDeliveryRow[]>([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    setLoading(true);
    const qs = status ? `?status=${status}` : '';
    adminApiFetch<AdminDeliveryRow[]>(`/admin/webhooks/deliveries${qs}`)
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, [status]);

  const columns: readonly DataTableColumn<AdminDeliveryRow>[] = [
    {
      key: 'id',
      header: km ? 'លេខសម្គាល់ការផ្ញើ' : 'Delivery Event ID',
      render: (r) => (
        <span className="font-mono text-xs text-sakura-deep">
          {r.deliveryEventId}
        </span>
      ),
    },
    {
      key: 'type',
      header: km ? 'ប្រភេទព្រឹត្តិការណ៍' : 'Event Type',
      render: (r) => (
        <span className="font-mono text-xs font-semibold">
          {r.paymentEvent.eventType}
        </span>
      ),
    },
    {
      key: 'attempts',
      header: km ? 'ចំនួនព្យាយាម / HTTP' : 'Attempts / HTTP',
      render: (r) => (
        <span className="text-xs">
          {km ? `${r.attemptCount} ដង` : `${r.attemptCount} attempts`} · HTTP {r.httpStatus ?? 'ERR'}
        </span>
      ),
    },
    {
      key: 'status',
      header: km ? 'ស្ថានភាព' : 'Status',
      render: (r) => (
        <StatusBadge
          label={r.status}
          tone={
            r.status === 'DELIVERED'
              ? 'success'
              : r.status === 'DEAD_LETTER'
                ? 'danger'
                : 'warning'
          }
        />
      ),
    },
  ];

  return (
    <AdminWorkspaceShell
      pageTitle={km ? 'តាមដាន Webhook' : 'Webhook Monitoring'}
      pageSubtitle={km ? 'តាមដានការផ្ញើ Outbox Webhook ឆ្លងអាជីវករ និងកំណត់ត្រាបរាជ័យ។' : 'Cross-tenant Outbox delivery monitor and dead-letter inspection.'}
    >
      <PageTransition className="space-y-4">
        <div className="max-w-xs">
          <Select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            options={[
              { value: '', label: km ? 'ស្ថានភាពផ្ញើទាំងអស់' : 'All Delivery States' },
              { value: 'DELIVERED', label: km ? 'បានផ្ញើជោគជ័យ (Delivered)' : 'Delivered' },
              { value: 'RETRYING', label: km ? 'កំពុងព្យាយាមម្តងទៀត' : 'Retrying' },
              { value: 'DEAD_LETTER', label: km ? 'បរាជ័យអចិន្ត្រៃយ៍' : 'Dead Letter' },
            ]}
          />
        </div>
        <DataTable
          columns={columns}
          data={rows}
          isLoading={loading}
          getRowKey={(r) => r.id}
          emptyTitle={km ? 'មិនទាន់មានកំណត់ត្រាការផ្ញើ Webhook ទេ' : 'No webhook deliveries recorded'}
        />
      </PageTransition>
    </AdminWorkspaceShell>
  );
}
