'use client';

import {
  DataTable,
  type DataTableColumn,
  Input,
  PageTransition,
  Select,
  StatusBadge,
  useSakuraLang,
} from '@sakurapay/ui';
import * as React from 'react';
import { AdminWorkspaceShell } from '../../components/admin-workspace-shell';
import { adminApiFetch } from '../../lib/admin-client';

interface AuditRow {
  id: string;
  actorType: string;
  action: string;
  entityType: string;
  entityId: string;
  ipAddress: string | null;
  createdAt: string;
}

export default function AdminAuditLogsPage(): React.ReactElement {
  const { km } = useSakuraLang();
  const [actorType, setActorType] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [rows, setRows] = React.useState<AuditRow[]>([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    setLoading(true);
    const qs = new URLSearchParams();
    if (actorType) qs.set('actorType', actorType);
    if (search.trim()) qs.set('search', search.trim());
    adminApiFetch<AuditRow[]>(`/admin/audit-logs?${qs.toString()}`)
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, [actorType, search]);

  const columns: readonly DataTableColumn<AuditRow>[] = [
    {
      key: 'action',
      header: km ? 'សកម្មភាព' : 'Action',
      render: (r) => (
        <span className="font-mono text-xs font-semibold text-sakura-deep">
          {r.action}
        </span>
      ),
    },
    {
      key: 'actor',
      header: km ? 'ប្រភេទអ្នកអនុវត្ត' : 'Actor Realm',
      render: (r) => (
        <StatusBadge label={r.actorType} tone="purple" showDot={false} />
      ),
    },
    {
      key: 'entity',
      header: km ? 'ប្រភេទទិន្នន័យ' : 'Entity',
      render: (r) => (
        <span className="font-mono text-xs">
          {r.entityType} ({r.entityId.slice(0, 8)})
        </span>
      ),
    },
    {
      key: 'time',
      header: km ? 'ពេលវេលា' : 'Timestamp',
      align: 'right',
      render: (r) => (
        <span className="text-xs text-sakura-muted">
          {new Date(r.createdAt).toLocaleString()}
        </span>
      ),
    },
  ];

  return (
    <AdminWorkspaceShell
      pageTitle={km ? 'កំណត់ត្រាសវនកម្ម (Audit Logs)' : 'Audit Logs'}
      pageSubtitle={km ? 'កំណត់ត្រាអចិន្ត្រៃយ៍នៃរាល់សកម្មភាពអាជីវករ សោ API ប្រព័ន្ធ និងអ្នកគ្រប់គ្រង។' : 'Immutable append-only record of all merchant, API key, system, and administrative actions.'}
    >
      <PageTransition className="space-y-4">
        <div className="grid max-w-xl grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            placeholder={km ? 'ស្វែងរកតាមសកម្មភាព (ឧ. merchant.registered)' : 'Filter by action (e.g. merchant.registered)'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select
            value={actorType}
            onChange={(e) => setActorType(e.target.value)}
            options={[
              { value: '', label: km ? 'ប្រភេទអ្នកអនុវត្តទាំងអស់' : 'All Actor Types' },
              { value: 'ADMIN_USER', label: 'ADMIN_USER' },
              { value: 'MERCHANT_USER', label: 'MERCHANT_USER' },
              { value: 'API_KEY', label: 'API_KEY' },
              { value: 'SYSTEM', label: 'SYSTEM' },
            ]}
          />
        </div>
        <DataTable
          columns={columns}
          data={rows}
          isLoading={loading}
          getRowKey={(r) => r.id}
          emptyTitle={km ? 'រកមិនឃើញកំណត់ត្រាសវនកម្មទេ' : 'No matching audit records'}
        />
      </PageTransition>
    </AdminWorkspaceShell>
  );
}
