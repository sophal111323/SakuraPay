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
import {
  Copy,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Webhook,
} from 'lucide-react';
import * as React from 'react';
import {
  MerchantWorkspaceShell,
  useMerchantWorkspace,
} from '../../../components/dashboard/merchant-workspace-shell';
import { merchantApiFetch } from '../../../lib/merchant-client';

interface ApiKeyWebhookSummary {
  id: string;
  url: string;
  isActive: boolean;
}

interface ApiKeyItem {
  id: string;
  name: string;
  environment: 'LIVE' | 'TEST';
  maskedKey: string;
  abaDisplayName: string | null;
  abaMaskedDisplayUrl: string | null;
  abaLinkFormat: string | null;
  webhookEndpoint: ApiKeyWebhookSummary | null;
  status: string;
  lastUsedAt: string | null;
  createdAt: string;
}

interface RevealedKeyState {
  name: string;
  plainTextKey: string;
  abaDisplayName?: string | null;
  abaMaskedDisplayUrl?: string | null;
  webhookEndpoint?: {
    id: string;
    url: string;
    signingSecret: string;
  } | null;
}

function ApiKeysInner(): React.ReactElement {
  const { environment } = useMerchantWorkspace();
  const { pushToast } = useToast();
  const { km } = useSakuraLang();
  const [keys, setKeys] = React.useState<ApiKeyItem[]>([]);
  const [loading, setLoading] = React.useState(true);

  // Create API Key modal state (1 API Key = 1 ABA Merchant Link)
  const [createModalOpen, setCreateModalOpen] = React.useState(false);
  const [label, setLabel] = React.useState('');
  const [abaStaticLink, setAbaStaticLink] = React.useState('');
  const [displayName, setDisplayName] = React.useState('');
  const [webhookUrl, setWebhookUrl] = React.useState('');
  const [webhookSecret, setWebhookSecret] = React.useState('');
  const [formError, setFormError] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);

  const [revealedSecret, setRevealedSecret] =
    React.useState<RevealedKeyState | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const all = await merchantApiFetch<ApiKeyItem[]>('/api-keys');
      setKeys(all.filter((k) => k.environment === environment));
    } catch {
      setKeys([]);
    } finally {
      setLoading(false);
    }
  }, [environment]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const resetCreateForm = () => {
    setLabel('');
    setAbaStaticLink('');
    setDisplayName('');
    setWebhookUrl('');
    setWebhookSecret('');
    setFormError(null);
  };

  const openCreateModal = () => {
    resetCreateForm();
    setCreateModalOpen(true);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedLabel = label.trim();
    const trimmedAbaLink = abaStaticLink.trim();
    const trimmedDisplayName = displayName.trim();
    const trimmedWebhookUrl = webhookUrl.trim();
    const trimmedWebhookSecret = webhookSecret.trim();

    if (!trimmedLabel) {
      setFormError(
        km ? 'សូមបញ្ចូលឈ្មោះសម្គាល់ (Label)។' : 'Label is required.',
      );
      return;
    }
    if (!trimmedAbaLink) {
      setFormError(
        km
          ? 'សូមបញ្ចូលតំណភ្ជាប់ ABA Static Link ។'
          : 'ABA static link is required.',
      );
      return;
    }
    if (!trimmedDisplayName) {
      setFormError(
        km
          ? 'សូមបញ្ចូលឈ្មោះបង្ហាញ (Display name)។'
          : 'Display name is required.',
      );
      return;
    }
    if (trimmedWebhookSecret && !trimmedWebhookUrl) {
      setFormError(
        km
          ? 'សូមបញ្ចូល Webhook URL មុនពេលកំណត់ Webhook secret ។'
          : 'Webhook URL is required when providing a custom webhook secret.',
      );
      return;
    }
    if (trimmedWebhookSecret && trimmedWebhookSecret.length < 16) {
      setFormError(
        km
          ? 'Webhook secret ត្រូវតែមានយ៉ាងតិច ១៦ តួអក្សរ។'
          : 'Webhook secret must be at least 16 characters.',
      );
      return;
    }

    setFormError(null);
    setCreating(true);
    try {
      const created = await merchantApiFetch<RevealedKeyState>('/api-keys', {
        method: 'POST',
        body: JSON.stringify({
          name: trimmedLabel,
          environment,
          abaStaticLink: trimmedAbaLink,
          displayName: trimmedDisplayName,
          ...(trimmedWebhookUrl ? { webhookUrl: trimmedWebhookUrl } : {}),
          ...(trimmedWebhookSecret
            ? { webhookSecret: trimmedWebhookSecret }
            : {}),
        }),
      });
      setCreateModalOpen(false);
      resetCreateForm();
      setRevealedSecret(created);
      void load();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : km
            ? 'មិនអាចបង្កើតសោ API បានទេ'
            : 'Cannot generate API key';
      setFormError(msg);
      pushToast({
        title: km ? 'មិនអាចបង្កើតសោ API បានទេ' : 'Cannot generate API key',
        description: msg,
        variant: 'danger',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleRotate = async (id: string) => {
    try {
      const rotated = await merchantApiFetch<RevealedKeyState>(
        `/api-keys/${id}/rotate`,
        { method: 'POST' },
      );
      setRevealedSecret(rotated);
      void load();
    } catch (err) {
      pushToast({
        title: km ? 'ការប្តូរសោ API បរាជ័យ' : 'Key rotation failed',
        description: err instanceof Error ? err.message : km ? 'កំហុស' : 'Error',
        variant: 'danger',
      });
    }
  };

  const handleRevoke = async (id: string) => {
    try {
      await merchantApiFetch(`/api-keys/${id}`, { method: 'DELETE' });
      pushToast({
        title: km ? 'បានលុបសិទ្ធិសោ API ភ្លាមៗ' : 'API key revoked immediately',
        variant: 'info',
      });
      void load();
    } catch (err) {
      pushToast({
        title: km ? 'ការលុបសិទ្ធិបរាជ័យ' : 'Revocation failed',
        description: err instanceof Error ? err.message : km ? 'កំហុស' : 'Error',
        variant: 'danger',
      });
    }
  };

  const columns: readonly DataTableColumn<ApiKeyItem>[] = [
    {
      key: 'name',
      header: km ? 'ឈ្មោះសោ & ឈ្មោះបង្ហាញ' : 'Label & Display Name',
      render: (k) => (
        <div className="space-y-0.5">
          <p className="font-semibold text-sakura-text">{k.name}</p>
          {k.abaDisplayName && (
            <p className="text-xs text-sakura-muted">{k.abaDisplayName}</p>
          )}
        </div>
      ),
    },
    {
      key: 'abaLink',
      header: km ? 'តំណ ABA Merchant' : 'ABA Merchant Link',
      render: (k) =>
        k.abaMaskedDisplayUrl ? (
          <div className="space-y-0.5">
            <span className="inline-flex items-center gap-1 rounded-lg bg-sakura-soft px-2 py-0.5 font-mono text-[11px] text-sakura-deep">
              <Link2 className="h-3 w-3 shrink-0" aria-hidden="true" />
              {k.abaMaskedDisplayUrl}
            </span>
          </div>
        ) : (
          <span className="text-xs text-sakura-muted">—</span>
        ),
    },
    {
      key: 'webhook',
      header: km ? 'Webhook (ស្រេចចិត្ត)' : 'Webhook (Optional)',
      render: (k) =>
        k.webhookEndpoint ? (
          <div className="max-w-[220px] space-y-0.5">
            <p
              className="truncate font-mono text-[11px] text-sakura-deep"
              title={k.webhookEndpoint.url}
            >
              {k.webhookEndpoint.url}
            </p>
            <StatusBadge
              label={k.webhookEndpoint.isActive ? 'ACTIVE' : 'DISABLED'}
              tone={k.webhookEndpoint.isActive ? 'success' : 'neutral'}
            />
          </div>
        ) : (
          <span className="text-xs text-sakura-muted">—</span>
        ),
    },
    {
      key: 'masked',
      header: km ? 'កូដសោបិទបាំង' : 'Masked Key',
      render: (k) => (
        <span className="font-mono text-xs text-sakura-deep">{k.maskedKey}</span>
      ),
    },
    {
      key: 'status',
      header: km ? 'ស្ថានភាព' : 'Status',
      render: (k) => (
        <StatusBadge
          label={k.status}
          tone={k.status === 'ACTIVE' ? 'success' : 'neutral'}
        />
      ),
    },
    {
      key: 'used',
      header: km ? 'ប្រើប្រាស់ចុងក្រោយ' : 'Last Used',
      render: (k) => (
        <span className="text-xs text-sakura-muted">
          {k.lastUsedAt
            ? new Date(k.lastUsedAt).toLocaleString()
            : km
              ? 'មិនទាន់ប្រើ'
              : 'Never'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: km ? 'សកម្មភាព' : 'Actions',
      align: 'right',
      render: (k) =>
        k.status === 'ACTIVE' ? (
          <div className="flex justify-end gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => void handleRotate(k.id)}
            >
              {km ? 'ប្តូរសោថ្មី' : 'Rotate'}
            </Button>
            <Button
              size="sm"
              variant="danger"
              leftIcon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => void handleRevoke(k.id)}
            >
              {km ? 'បិទសិទ្ធិ' : 'Revoke'}
            </Button>
          </div>
        ) : (
          <span className="text-xs text-sakura-muted">
            {km ? 'បានបិទសិទ្ធិ' : 'Revoked'}
          </span>
        ),
    },
  ];

  return (
    <PageTransition className="space-y-6">
      <GlassCard padding="lg">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-sakura-text">
                {km
                  ? `សោ API និងតំណ ABA Merchant ១-ទល់-១ (${environment})`
                  : `1:1 API Key & ABA Merchant Link (${environment})`}
              </h2>
              <StatusBadge
                label={km ? '១ សោ API = ១ តំណ ABA' : '1 Key = 1 ABA Link'}
                tone="purple"
              />
            </div>
            <p className="text-xs leading-relaxed text-sakura-muted">
              {km
                ? 'សោ API នីមួយៗភ្ជាប់ជាមួយតំណភ្ជាប់ ABA Static Link ឈ្មោះបង្ហាញហាង និង Webhook ផ្ទាល់ខ្លួនដោយអ៊ិនគ្រីប AES-256-GCM ។'
                : 'Each API key owns one encrypted ABA static merchant link, store display name, and optional dedicated webhook endpoint.'}
            </p>
          </div>
          <Button
            type="button"
            variant="primary"
            className="w-full shrink-0 sm:w-auto"
            leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
            onClick={openCreateModal}
          >
            {km ? `បង្កើតសោ API (${environment})` : `Create ${environment} API Key`}
          </Button>
        </div>
      </GlassCard>

      <DataTable
        columns={columns}
        data={keys}
        isLoading={loading}
        getRowKey={(k) => k.id}
        emptyTitle={
          km
            ? `មិនទាន់មានសោ API (${environment}) ទេ`
            : `No ${environment} API keys generated`
        }
        emptyDescription={
          km
            ? 'ចុច "បង្កើតសោ API" ខាងលើ ដើម្បីភ្ជាប់ Label, តំណ ABA Static Link និង Display name របស់អ្នក។'
            : 'Click "Create API Key" above and complete Label, ABA static link, and Display name to start accepting payments.'
        }
      />

      {/* Create API Key + 1:1 ABA Static Link Modal */}
      <Modal
        open={createModalOpen}
        size="lg"
        onClose={() => !creating && setCreateModalOpen(false)}
        title={
          km
            ? `បង្កើតសោ API ថ្មី (${environment})`
            : `Create ${environment} API Key`
        }
        description={
          km
            ? 'សោ API មួយអាចភ្ជាប់ជាមួយតំណ ABA Merchant Link មួយ។ តំណ ABA ត្រូវបានរក្សាទុកដោយអ៊ិនគ្រីប និងបិទបាំងជានិច្ច។'
            : 'One API key binds to one ABA merchant link. Your ABA link and secrets are encrypted at rest with AES-256-GCM.'
        }
      >
        <form onSubmit={handleGenerate} className="space-y-4">
          {formError && (
            <div className="rounded-2xl border border-sakura-danger/30 bg-red-50 px-4 py-3 text-xs font-medium text-sakura-danger">
              {formError}
            </div>
          )}

          <FormField
            id="new-key-label"
            label={km ? 'ឈ្មោះសម្គាល់ (Label) *' : 'Label *'}
            hint={
              km
                ? 'ឈ្មោះសម្រាប់សម្គាល់សេវាកម្ម ឬសាខារបស់អ្នក។'
                : 'Internal label identifying this API key or integration.'
            }
          >
            <Input
              id="new-key-label"
              required
              placeholder={
                km ? 'ឧ. សេវា Checkout ហាងកាហ្វេ' : 'e.g. Backend Checkout Service'
              }
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </FormField>

          <FormField
            id="new-key-aba-link"
            label={km ? 'តំណភ្ជាប់ ABA Static Link *' : 'ABA Static Link *'}
            hint={
              km
                ? 'ទម្រង់គាំទ្រ៖ https://link.payway.com.kh/ABAPAY<token> ឬ https://pay.ababank.com/<merchant>/<linkId>'
                : 'Supported HTTPS formats: https://link.payway.com.kh/ABAPAY<token> or https://pay.ababank.com/<merchant>/<linkId>'
            }
          >
            <Input
              id="new-key-aba-link"
              required
              type="url"
              placeholder="https://link.payway.com.kh/ABAPAYid418966O"
              value={abaStaticLink}
              onChange={(e) => setAbaStaticLink(e.target.value)}
            />
          </FormField>

          <FormField
            id="new-key-display-name"
            label={km ? 'ឈ្មោះបង្ហាញ (Display Name) *' : 'Display Name *'}
            hint={
              km
                ? 'ឈ្មោះហាង ឬបញ្ជរដែលនឹងបង្ហាញលើទំព័រទូទាត់សម្រាប់សោ API នេះ។'
                : 'Merchant / counter name displayed on hosted checkout sessions created by this key.'
            }
          >
            <Input
              id="new-key-display-name"
              required
              placeholder={km ? 'ឧ. ហាងកាហ្វេ សាខាភ្នំពេញ' : 'e.g. Phnom Penh Flagship Store'}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </FormField>

          <div className="space-y-4 rounded-2xl border border-sakura-primary/15 bg-sakura-soft/50 p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-sakura-deep">
              <Webhook className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {km
                  ? 'ការកំណត់ Webhook សម្រាប់សោ API នេះ (ស្រេចចិត្ត)'
                  : 'Dedicated Webhook Settings (Optional)'}
              </span>
            </div>

            <FormField
              id="new-key-webhook-url"
              label={km ? 'Webhook URL (ស្រេចចិត្ត)' : 'Webhook URL (Optional)'}
              hint={
                km
                  ? 'ទទួលការជូនដំណឹង HMAC-SHA256 ពេលការបង់ប្រាក់ពីសោ API នេះបានបញ្ចប់។'
                  : 'Receives signed HMAC-SHA256 payment events specifically for this API key.'
              }
            >
              <Input
                id="new-key-webhook-url"
                type="url"
                placeholder="https://merchant.example/webhooks/sakurapay"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
              />
            </FormField>

            <FormField
              id="new-key-webhook-secret"
              label={km ? 'Webhook Secret (ស្រេចចិត្ត)' : 'Webhook Secret (Optional)'}
              hint={
                km
                  ? 'ទុកទទេដើម្បីឱ្យប្រព័ន្ធបង្កើតដោយស្វ័យប្រវត្តិ (ឬបញ្ចូលយ៉ាងតិច ១៦ តួអក្សរ)។'
                  : 'Leave blank to auto-generate a secure secret, or enter a custom secret (>= 16 chars).'
              }
            >
              <Input
                id="new-key-webhook-secret"
                type="password"
                autoComplete="new-password"
                placeholder={
                  km
                    ? 'ទុកទទេដើម្បីបង្កើតស្វ័យប្រវត្តិ'
                    : 'Leave blank to auto-generate'
                }
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
              />
            </FormField>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              disabled={creating}
              onClick={() => setCreateModalOpen(false)}
            >
              {km ? 'បោះបង់' : 'Cancel'}
            </Button>
            <Button
              type="submit"
              variant="primary"
              isLoading={creating}
              leftIcon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
            >
              {km ? `បង្កើតសោ API (${environment})` : `Generate ${environment} Key`}
            </Button>
          </div>
        </form>
      </Modal>

      {/* One-Time Key + Webhook Secret Reveal Modal */}
      <Modal
        open={Boolean(revealedSecret)}
        onClose={() => setRevealedSecret(null)}
        title={
          km
            ? 'សូមចម្លងសោ API ឥឡូវនេះ (បង្ហាញតែម្តងគត់)'
            : 'Copy Your API Key Now (Shown Only Once)'
        }
        description={
          km
            ? 'ដើម្បីសុវត្ថិភាព SakuraPay រក្សាទុកតែ hash និងមិនអាចបង្ហាញសោនេះម្តងទៀតបានទេ។'
            : 'For security, SakuraPay stores only an irreversible hash and can never display this secret again.'
        }
      >
        {revealedSecret && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-sakura-primary/20 bg-sakura-soft p-4">
              <code className="break-all font-mono text-xs font-semibold text-sakura-deep">
                {revealedSecret.plainTextKey}
              </code>
              <Button
                size="sm"
                variant="secondary"
                leftIcon={<Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={() => {
                  void navigator.clipboard?.writeText(
                    revealedSecret.plainTextKey,
                  );
                  pushToast({
                    title: km ? 'បានចម្លងសោ API' : 'API key copied',
                    variant: 'success',
                  });
                }}
              >
                {km ? 'ចម្លង' : 'Copy'}
              </Button>
            </div>

            {revealedSecret.abaMaskedDisplayUrl && (
              <div className="rounded-2xl border border-sakura-primary/12 bg-sakura-soft/60 p-3 text-xs">
                <p className="font-semibold text-sakura-text">
                  {revealedSecret.abaDisplayName ?? revealedSecret.name}
                </p>
                <p className="mt-1 font-mono text-sakura-deep">
                  {revealedSecret.abaMaskedDisplayUrl}
                </p>
              </div>
            )}

            {revealedSecret.webhookEndpoint && (
              <div className="space-y-2 rounded-2xl border border-sakura-primary/20 bg-sakura-soft/75 p-4">
                <p className="text-xs font-semibold text-sakura-text">
                  {km
                    ? 'Webhook Signing Secret (បង្ហាញតែម្តងគត់)'
                    : 'Webhook Signing Secret (Shown Only Once)'}
                </p>
                <p className="truncate font-mono text-[11px] text-sakura-muted">
                  {revealedSecret.webhookEndpoint.url}
                </p>
                <div className="flex items-center justify-between gap-2">
                  <code className="break-all font-mono text-xs font-semibold text-sakura-deep">
                    {revealedSecret.webhookEndpoint.signingSecret}
                  </code>
                  <Button
                    size="sm"
                    variant="secondary"
                    leftIcon={<Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={() => {
                      void navigator.clipboard?.writeText(
                        revealedSecret.webhookEndpoint!.signingSecret,
                      );
                      pushToast({
                        title: km
                          ? 'បានចម្លង Webhook secret'
                          : 'Webhook secret copied',
                        variant: 'success',
                      });
                    }}
                  >
                    {km ? 'ចម្លង' : 'Copy'}
                  </Button>
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 text-xs text-sakura-muted">
              <KeyRound className="h-4 w-4 text-sakura-primary" />
              <span>
                {km
                  ? 'រក្សាទុកសោសម្ងាត់នេះក្នុង Environment Variable នៃ Backend របស់អ្នក។'
                  : 'Store this secret in your backend environment variables.'}
              </span>
            </div>
          </div>
        )}
      </Modal>
    </PageTransition>
  );
}

export default function MerchantApiKeysPage(): React.ReactElement {
  const { km } = useSakuraLang();
  return (
    <MerchantWorkspaceShell
      pageTitle={km ? 'សោ API និងតំណ ABA (API Keys)' : 'API Keys & ABA Links'}
      pageSubtitle={
        km
          ? 'បង្កើតសោ API ដែលភ្ជាប់ ១-ទល់-១ ជាមួយតំណ ABA Merchant Link ឈ្មោះបង្ហាញ និង Webhook របស់អ្នក។'
          : 'Create and manage API keys, each bound 1:1 with its own ABA static link, display name, and optional webhook.'
      }
    >
      <ApiKeysInner />
    </MerchantWorkspaceShell>
  );
}
