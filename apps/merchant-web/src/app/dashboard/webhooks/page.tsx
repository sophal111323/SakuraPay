'use client';

import {
  Button,
  DataTable,
  type DataTableColumn,
  FormField,
  GlassCard,
  Input,
  Modal,
  PageTransition,
  StatusBadge,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import { Copy, Plus, RefreshCw, Send, Trash2 } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import {
  MerchantWorkspaceShell,
  useMerchantWorkspace,
} from '../../../components/dashboard/merchant-workspace-shell';
import { merchantApiFetch } from '../../../lib/merchant-client';

interface WebhookEndpointRow {
  id: string;
  environment: 'LIVE' | 'TEST';
  url: string;
  secretVersion: number;
  subscribedEvents: string[];
  isActive: boolean;
}

function WebhooksInner(): React.ReactElement {
  const { environment } = useMerchantWorkspace();
  const { pushToast } = useToast();
  const { km } = useSakuraLang();
  const [endpoints, setEndpoints] = React.useState<WebhookEndpointRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [url, setUrl] = React.useState('');
  const [creating, setCreating] = React.useState(false);
  const [revealedSecret, setRevealedSecret] = React.useState<string | null>(
    null,
  );

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const list = await merchantApiFetch<WebhookEndpointRow[]>(
        `/webhooks?environment=${environment}`,
      );
      setEndpoints(list);
    } catch {
      setEndpoints([]);
    } finally {
      setLoading(false);
    }
  }, [environment]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setCreating(true);
    try {
      const created = await merchantApiFetch<{ signingSecret: string }>(
        '/webhooks',
        {
          method: 'POST',
          body: JSON.stringify({ url: url.trim(), environment }),
        },
      );
      setUrl('');
      setRevealedSecret(created.signingSecret);
      void load();
    } catch (err) {
      pushToast({
        title: km ? 'តំណ Webhook ត្រូវបានបដិសេធ' : 'Webhook endpoint rejected',
        description: err instanceof Error ? err.message : km ? 'ការត្រួតពិនិត្យ URL បរាជ័យ' : 'SSRF / URL check failed',
        variant: 'danger',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleTestPing = async (id: string) => {
    try {
      const res = await merchantApiFetch<{
        ok: boolean;
        httpStatus: number | null;
        durationMs: number;
      }>(`/webhooks/${id}/test`, { method: 'POST' });
      pushToast({
        title: res.ok
          ? km ? `ផ្ញើ Test Ping ជោគជ័យ (HTTP ${res.httpStatus})` : `Test ping delivered (HTTP ${res.httpStatus})`
          : km ? `ការផ្ញើ Ping បរាជ័យ (${res.httpStatus ?? 'Network Error'})` : `Ping failed (${res.httpStatus ?? 'Network Error'})`,
        description: km ? `រយៈពេល៖ ${res.durationMs}ms` : `Latency: ${res.durationMs}ms`,
        variant: res.ok ? 'success' : 'warning',
      });
    } catch (err) {
      pushToast({
        title: km ? 'កំហុស Test Ping' : 'Test ping error',
        description: err instanceof Error ? err.message : km ? 'កំហុស' : 'Error',
        variant: 'danger',
      });
    }
  };

  const handleRotate = async (id: string) => {
    try {
      const res = await merchantApiFetch<{ signingSecret: string }>(
        `/webhooks/${id}/rotate-secret`,
        { method: 'POST' },
      );
      setRevealedSecret(res.signingSecret);
      void load();
    } catch (err) {
      pushToast({
        title: km ? 'ការប្តូរលេខសម្ងាត់បរាជ័យ' : 'Secret rotation failed',
        description: err instanceof Error ? err.message : km ? 'កំហុស' : 'Error',
        variant: 'danger',
      });
    }
  };

  const handleDelete = async (id: string) => {
    await merchantApiFetch(`/webhooks/${id}`, { method: 'DELETE' });
    pushToast({ title: km ? 'បានលុបតំណ Webhook' : 'Webhook endpoint removed', variant: 'info' });
    void load();
  };

  const columns: readonly DataTableColumn<WebhookEndpointRow>[] = [
    {
      key: 'url',
      header: km ? 'អាសយដ្ឋាន URL ទទួល' : 'Endpoint URL',
      render: (ep) => (
        <span className="font-mono text-xs text-sakura-deep">{ep.url}</span>
      ),
    },
    {
      key: 'ver',
      header: km ? 'កំណែលេខសម្ងាត់' : 'Secret Version',
      render: (ep) => (
        <StatusBadge label={`v${ep.secretVersion}`} tone="purple" showDot={false} />
      ),
    },
    {
      key: 'events',
      header: km ? 'ព្រឹត្តិការណ៍' : 'Events',
      render: (ep) => (
        <span className="text-xs text-sakura-muted">
          {km ? `${ep.subscribedEvents.length} បានជាវ` : `${ep.subscribedEvents.length} subscribed`}
        </span>
      ),
    },
    {
      key: 'actions',
      header: km ? 'ការគ្រប់គ្រង' : 'Controls',
      align: 'right',
      render: (ep) => (
        <div className="flex justify-end gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            leftIcon={<Send className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => void handleTestPing(ep.id)}
          >
            {km ? 'សាកល្បង Ping' : 'Test Ping'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => void handleRotate(ep.id)}
          >
            {km ? 'ប្តូរលេខសម្ងាត់' : 'Rotate Secret'}
          </Button>
          <Button
            size="sm"
            variant="danger"
            leftIcon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => void handleDelete(ep.id)}
          >
            {km ? 'លុប' : 'Delete'}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <PageTransition className="space-y-6">
      <GlassCard padding="lg">
        <form
          onSubmit={handleCreate}
          className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-end"
        >
          <div className="flex-1">
            <FormField
              id="wh-url"
              label={km ? `ចុះឈ្មោះតំណ Webhook (${environment})` : `Register ${environment} Webhook Endpoint`}
              hint={km ? 'ត្រូវតែជា URL HTTPS សាធារណៈ (Private/Loopback IP ត្រូវបានហាមឃាត់ដើម្បីសុវត្ថិភាព)។' : 'Must be a public HTTPS URL (private, loopback, and metadata IPs are blocked for SSRF safety).'}
            >
              <Input
                id="wh-url"
                placeholder="https://merchant.example/webhooks/sakurapay"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </FormField>
          </div>
          <Button
            type="submit"
            variant="primary"
            isLoading={creating}
            leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
          >
            {km ? 'បន្ថែមតំណ' : 'Add Endpoint'}
          </Button>
        </form>
      </GlassCard>

      <DataTable
        columns={columns}
        data={endpoints}
        isLoading={loading}
        getRowKey={(e) => e.id}
        emptyTitle={km ? 'មិនទាន់មានតំណ Webhook ទេ' : 'No webhook endpoints configured'}
        emptyDescription={km ? 'ចុះឈ្មោះ URL HTTPS ខាងលើដើម្បីទទួលព្រឹត្តិការណ៍ដែលមានហត្ថលេខា HMAC-SHA256។' : 'Register an HTTPS endpoint above to receive HMAC-SHA256 signed Outbox events.'}
      />

      <Modal
        open={Boolean(revealedSecret)}
        onClose={() => setRevealedSecret(null)}
        title={km ? 'លេខសម្ងាត់ Webhook (បង្ហាញតែម្តងគត់)' : 'Webhook Signing Secret (Shown Only Once)'}
        description={km ? 'ប្រើលេខសម្ងាត់ whsec_ នេះដើម្បីផ្ទៀងផ្ទាត់ X-SakuraPay-Signature header លើ Webhook។' : 'Use this whsec_ secret to verify the X-SakuraPay-Signature header on incoming webhooks.'}
      >
        {revealedSecret && (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-sakura-primary/20 bg-sakura-soft p-4">
            <code className="break-all font-mono text-xs font-semibold text-sakura-deep">
              {revealedSecret}
            </code>
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<Copy className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => {
                void navigator.clipboard?.writeText(revealedSecret);
                pushToast({ title: km ? 'បានចម្លងលេខសម្ងាត់' : 'Signing secret copied', variant: 'success' });
              }}
            >
              {km ? 'ចម្លង' : 'Copy'}
            </Button>
          </div>
        )}
      </Modal>
    </PageTransition>
  );
}

export default function MerchantWebhooksPage(): React.ReactElement {
  const { km } = useSakuraLang();
  return (
    <MerchantWorkspaceShell
      pageTitle={km ? 'Webhooks' : 'Webhooks'}
      pageSubtitle={km ? 'កំណត់តំណទទួល HMAC-SHA256 ប្តូរលេខសម្ងាត់ និងសាកល្បងផ្ញើ Ping។' : 'Configure HMAC-SHA256 endpoints, rotate secrets, and send test pings.'}
      headerActions={
        <Link href="/dashboard/webhooks/logs">
          <Button variant="glass" size="sm">
            {km ? 'កំណត់ត្រាការផ្ញើ →' : 'Delivery Logs →'}
          </Button>
        </Link>
      }
    >
      <WebhooksInner />
    </MerchantWorkspaceShell>
  );
}
