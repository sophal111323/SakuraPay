'use client';

import {
  DataTable,
  type DataTableColumn,
  PageTransition,
  StatusBadge,
  useSakuraLang,
} from '@sakurapay/ui';
import * as React from 'react';
import { AdminWorkspaceShell } from '../../components/admin-workspace-shell';
import { adminApiFetch } from '../../lib/admin-client';

interface ProviderConfigRow {
  id: string;
  environment: string;
  provider: string;
  maskedDisplayUrl: string | null;
  verificationCapability: string;
  connectionStatus: string;
  isEnabled: boolean;
  merchant: { businessName: string };
}

export default function AdminProvidersPage(): React.ReactElement {
  const { km } = useSakuraLang();
  const [rows, setRows] = React.useState<ProviderConfigRow[]>([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    adminApiFetch<ProviderConfigRow[]>('/admin/providers')
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, []);

  const columns: readonly DataTableColumn<ProviderConfigRow>[] = [
    {
      key: 'merchant',
      header: km ? 'អាជីវករ' : 'Merchant',
      render: (r) => <span className="font-medium">{r.merchant.businessName}</span>,
    },
    {
      key: 'provider',
      header: km ? 'ប្រភេទតភ្ជាប់' : 'Adapter',
      render: (r) => (
        <span className="font-mono text-xs">
          {r.provider} ({r.environment})
        </span>
      ),
    },
    {
      key: 'masked',
      header: km ? 'តំណភ្ជាប់បិទបាំង' : 'Masked Endpoint / Link',
      render: (r) => (
        <span className="font-mono text-xs text-sakura-deep">
          {r.maskedDisplayUrl ?? '—'}
        </span>
      ),
    },
    {
      key: 'cap',
      header: km ? 'សមត្ថភាពផ្ទៀងផ្ទាត់' : 'Verification Capability',
      render: (r) => (
        <StatusBadge label={r.verificationCapability} tone="purple" />
      ),
    },
    {
      key: 'status',
      header: km ? 'ស្ថានភាព' : 'State',
      render: (r) => (
        <StatusBadge
          label={r.isEnabled ? r.connectionStatus : km ? 'បានបិទ' : 'DISABLED'}
          tone={r.isEnabled ? 'success' : 'neutral'}
        />
      ),
    },
  ];

  return (
    <AdminWorkspaceShell
      pageTitle={km ? 'ការកំណត់អ្នកផ្តល់សេវា' : 'Provider Configuration'}
      pageSubtitle={km ? 'បញ្ជីតំណភ្ជាប់ទូទាត់អាជីវករទូទាំងប្រព័ន្ធ និងសមត្ថភាពផ្ទៀងផ្ទាត់។' : 'Platform-wide inventory of redacted merchant payment links and verification capabilities.'}
    >
      <PageTransition>
        <DataTable
          columns={columns}
          data={rows}
          isLoading={loading}
          getRowKey={(r) => r.id}
          emptyTitle={km ? 'មិនទាន់មានការកំណត់អ្នកផ្តល់សេវាទេ' : 'No merchant provider configurations yet'}
        />
      </PageTransition>
    </AdminWorkspaceShell>
  );
}
