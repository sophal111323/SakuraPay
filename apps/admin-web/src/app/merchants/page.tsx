'use client';

import {
  Button,
  DataTable,
  type DataTableColumn,
  MerchantStatusBadge,
  PageTransition,
  Select,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import Link from 'next/link';
import * as React from 'react';
import { AdminWorkspaceShell } from '../../components/admin-workspace-shell';
import { adminApiFetch } from '../../lib/admin-client';

interface AdminMerchantRow {
  id: string;
  businessName: string;
  contactEmail: string;
  defaultCurrency: string;
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED';
  createdAt: string;
}

export default function AdminMerchantsPage(): React.ReactElement {
  const { pushToast } = useToast();
  const { km } = useSakuraLang();
  const [statusFilter, setStatusFilter] = React.useState('');
  const [rows, setRows] = React.useState<AdminMerchantRow[]>([]);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(async () => {
    setLoading(true);
    const qs = statusFilter ? `?status=${statusFilter}` : '';
    try {
      const data = await adminApiFetch<AdminMerchantRow[]>(
        `/admin/merchants${qs}`,
      );
      setRows(data);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const updateStatus = async (id: string, status: string) => {
    try {
      await adminApiFetch(`/admin/merchants/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          reason: `Updated to ${status} via Admin Console`,
        }),
      });
      pushToast({
        title: km ? `បានប្តូរស្ថានភាពអាជីវករទៅជា ${status}` : `Merchant marked ${status}`,
        description: km ? 'បានកត់ត្រាក្នុង AuditLog។' : 'Recorded in AuditLog.',
        variant: 'success',
      });
      void load();
    } catch (e) {
      pushToast({
        title: km ? 'សកម្មភាពត្រូវបានបដិសេធ' : 'Action rejected',
        description: e instanceof Error ? e.message : km ? 'កំហុស' : 'Error',
        variant: 'danger',
      });
    }
  };

  const columns: readonly DataTableColumn<AdminMerchantRow>[] = [
    {
      key: 'name',
      header: km ? 'ឈ្មោះអាជីវកម្ម' : 'Business Name',
      render: (m) => (
        <Link
          href={`/merchants/${m.id}`}
          className="font-semibold text-sakura-deep hover:underline"
        >
          {m.businessName}
        </Link>
      ),
    },
    {
      key: 'email',
      header: km ? 'អ៊ីមែលទំនាក់ទំនង' : 'Contact Email',
      render: (m) => (
        <span className="text-xs text-sakura-muted">{m.contactEmail}</span>
      ),
    },
    {
      key: 'status',
      header: km ? 'ស្ថានភាពគណនី' : 'Account State',
      render: (m) => <MerchantStatusBadge status={m.status} />,
    },
    {
      key: 'actions',
      header: km ? 'ការគ្រប់គ្រង' : 'Governance',
      align: 'right',
      render: (m) => (
        <div className="flex justify-end gap-1.5">
          {m.status !== 'ACTIVE' && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => void updateStatus(m.id, 'ACTIVE')}
            >
              {km ? 'អនុម័ត' : 'Approve'}
            </Button>
          )}
          {m.status !== 'SUSPENDED' && (
            <Button
              size="sm"
              variant="danger"
              onClick={() => void updateStatus(m.id, 'SUSPENDED')}
            >
              {km ? 'ផ្អាក' : 'Suspend'}
            </Button>
          )}
          <Link href={`/merchants/${m.id}`}>
            <Button size="sm" variant="outline">
              {km ? 'ពិនិត្យ' : 'Inspect'}
            </Button>
          </Link>
        </div>
      ),
    },
  ];

  return (
    <AdminWorkspaceShell
      pageTitle={km ? 'គ្រប់គ្រងអាជីវករ' : 'Merchant Management'}
      pageSubtitle={km ? 'ត្រួតពិនិត្យ អនុម័ត ឬផ្អាកគណនីអាជីវករជាមួយការកត់ត្រាសវនកម្ម។' : 'Review, approve, or suspend merchant workspaces with mandatory audit logging.'}
    >
      <PageTransition className="space-y-4">
        <div className="max-w-xs">
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={[
              { value: '', label: km ? 'ស្ថានភាពអាជីវករទាំងអស់' : 'All Merchant States' },
              { value: 'PENDING', label: km ? 'រង់ចាំអនុម័ត' : 'Pending Review' },
              { value: 'ACTIVE', label: km ? 'សកម្ម' : 'Active' },
              { value: 'SUSPENDED', label: km ? 'ត្រូវបានផ្អាក' : 'Suspended' },
              { value: 'REJECTED', label: km ? 'ត្រូវបានបដិសេធ' : 'Rejected' },
            ]}
          />
        </div>
        <DataTable
          columns={columns}
          data={rows}
          isLoading={loading}
          getRowKey={(m) => m.id}
          emptyTitle={km ? 'រកមិនឃើញអាជីវករទេ' : 'No merchants match filter'}
        />
      </PageTransition>
    </AdminWorkspaceShell>
  );
}
