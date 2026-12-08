'use client';

import {
  Button,
  DataTable,
  type DataTableColumn,
  PageTransition,
  StatusBadge,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import * as React from 'react';
import { AdminWorkspaceShell } from '../../components/admin-workspace-shell';
import { adminApiFetch } from '../../lib/admin-client';

interface AdminApiKeyRow {
  id: string;
  name: string;
  environment: string;
  maskedKey: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  merchant: { businessName: string };
}

export default function AdminApiKeysPage(): React.ReactElement {
  const { pushToast } = useToast();
  const { km } = useSakuraLang();
  const [rows, setRows] = React.useState<AdminApiKeyRow[]>([]);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(async () => {
    setLoading(true);
    adminApiFetch<AdminApiKeyRow[]>('/admin/api-keys')
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const emergencyRevoke = async (id: string) => {
    try {
      await adminApiFetch(`/admin/api-keys/${id}/revoke`, {
        method: 'POST',
        body: JSON.stringify({
          reason: 'Emergency revocation from Admin Console',
        }),
      });
      pushToast({
        title: km ? 'បានបិទសិទ្ធិសោ និងកត់ត្រាសវនកម្ម' : 'Key revoked & audited',
        variant: 'info',
      });
      void load();
    } catch (e) {
      pushToast({
        title: km ? 'ការបិទសិទ្ធិបរាជ័យ' : 'Revocation failed',
        description: e instanceof Error ? e.message : km ? 'កំហុស' : 'Error',
        variant: 'danger',
      });
    }
  };

  const columns: readonly DataTableColumn<AdminApiKeyRow>[] = [
    {
      key: 'merchant',
      header: km ? 'អាជីវករ' : 'Merchant',
      render: (r) => <span className="font-medium">{r.merchant.businessName}</span>,
    },
    {
      key: 'masked',
      header: km ? 'កូដសោបិទបាំង' : 'Masked Key',
      render: (r) => (
        <span className="font-mono text-xs text-sakura-deep">{r.maskedKey}</span>
      ),
    },
    {
      key: 'status',
      header: km ? 'ស្ថានភាព' : 'State',
      render: (r) => (
        <StatusBadge
          label={r.revokedAt ? (km ? 'បានបិទសិទ្ធិ' : 'REVOKED') : r.environment}
          tone={r.revokedAt ? 'neutral' : 'success'}
        />
      ),
    },
    {
      key: 'action',
      header: km ? 'សកម្មភាពបន្ទាន់' : 'Emergency Action',
      align: 'right',
      render: (r) =>
        !r.revokedAt ? (
          <Button
            size="sm"
            variant="danger"
            onClick={() => void emergencyRevoke(r.id)}
          >
            {km ? 'បិទសិទ្ធិ' : 'Revoke'}
          </Button>
        ) : (
          <span className="text-xs text-sakura-muted">{km ? 'បានបិទសិទ្ធិ' : 'Revoked'}</span>
        ),
    },
  ];

  return (
    <AdminWorkspaceShell
      pageTitle={km ? 'គ្រប់គ្រងសោ API' : 'API Key Management'}
      pageSubtitle={km ? 'តាមដានសោ API ទូទាំងអាជីវករ និងបិទសិទ្ធិជាបន្ទាន់ដោយមានការកត់ត្រា។' : 'Monitor masked credentials across tenants and execute emergency audited revocations.'}
    >
      <PageTransition>
        <DataTable
          columns={columns}
          data={rows}
          isLoading={loading}
          getRowKey={(r) => r.id}
          emptyTitle={km ? 'មិនទាន់មានសោ API ត្រូវបានបង្កើតទេ' : 'No API keys issued'}
        />
      </PageTransition>
    </AdminWorkspaceShell>
  );
}
