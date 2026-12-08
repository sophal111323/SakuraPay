'use client';

import {
  Button,
  ErrorState,
  GlassCard,
  MerchantStatusBadge,
  PageTransition,
  Skeleton,
  StatusBadge,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import * as React from 'react';
import { AdminWorkspaceShell } from '../../../components/admin-workspace-shell';
import { adminApiFetch } from '../../../lib/admin-client';

export default function AdminMerchantDetailsPage(): React.ReactElement {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? '';
  const { pushToast } = useToast();
  const { km } = useSakuraLang();
  const [detail, setDetail] = React.useState<{
    id: string;
    businessName: string;
    contactEmail: string;
    websiteUrl: string | null;
    defaultCurrency: string;
    status: string;
    paymentSettings: Array<{
      id: string;
      environment: string;
      provider: string;
      maskedDisplayUrl: string | null;
      verificationCapability: string;
      connectionStatus: string;
    }>;
    apiKeys: Array<{
      id: string;
      name: string;
      environment: string;
      maskedKey: string;
      revokedAt: string | null;
    }>;
    webhookEndpoints: Array<{
      id: string;
      environment: string;
      url: string;
      isActive: boolean;
    }>;
  } | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [err, setErr] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await adminApiFetch<NonNullable<typeof detail>>(
        `/admin/merchants/${encodeURIComponent(id)}/details`,
      );
      setDetail(res);
    } catch (e) {
      setErr(
        e instanceof Error
          ? e.message
          : km
            ? 'រកមិនឃើញអាជីវករទេ'
            : 'Merchant not found',
      );
    } finally {
      setLoading(false);
    }
  }, [id, km]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const changeState = async (status: string) => {
    try {
      await adminApiFetch(`/admin/merchants/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      pushToast({
        title: km ? `បានប្តូរស្ថានភាពអាជីវករទៅជា ${status}` : `Merchant set to ${status}`,
        variant: 'success',
      });
      void load();
    } catch (e) {
      pushToast({
        title: km ? 'កំហុសការគ្រប់គ្រង' : 'Governance error',
        description: e instanceof Error ? e.message : km ? 'កំហុស' : 'Error',
        variant: 'danger',
      });
    }
  };

  return (
    <AdminWorkspaceShell
      pageTitle={km ? 'ព័ត៌មានលម្អិតអាជីវករ' : 'Merchant Details'}
      pageSubtitle={km ? 'ពិនិត្យការកំណត់ដែលបានបិទបាំងសម្ងាត់ (លេខសម្ងាត់ និង hash មិនត្រូវបានបង្ហាញទេ)។' : 'Redacted configuration review (secrets and hashes are never exposed to administrators).'}
      headerActions={
        <Link href="/merchants">
          <Button size="sm" variant="ghost">
            {km ? '← ត្រឡប់ទៅបញ្ជីអាជីវករ' : '← Back to Merchants'}
          </Button>
        </Link>
      }
    >
      {loading ? (
        <Skeleton className="h-64 w-full rounded-3xl" />
      ) : err || !detail ? (
        <ErrorState description={err ?? (km ? 'រកមិនឃើញ' : 'Not found')} />
      ) : (
        <PageTransition className="space-y-6">
          <GlassCard padding="lg" className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-sakura-text">
                {detail.businessName}
              </h2>
              <p className="text-xs text-sakura-muted">
                {detail.contactEmail} · {km ? 'រូបិយប័ណ្ណ៖' : 'Currency:'} {detail.defaultCurrency}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <MerchantStatusBadge status={detail.status} />
              <Button size="sm" variant="primary" onClick={() => void changeState('ACTIVE')}>
                {km ? 'អនុម័ត (ACTIVE)' : 'Approve ACTIVE'}
              </Button>
              <Button size="sm" variant="danger" onClick={() => void changeState('SUSPENDED')}>
                {km ? 'ផ្អាក' : 'Suspend'}
              </Button>
              <Button size="sm" variant="outline" onClick={() => void changeState('REJECTED')}>
                {km ? 'បដិសេធ' : 'Reject'}
              </Button>
            </div>
          </GlassCard>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <GlassCard padding="md" className="min-w-0 space-y-2.5">
              <h3 className="text-sm font-semibold">
                {km ? `អ្នកផ្តល់សេវាទូទាត់ (${detail.paymentSettings.length})` : `Payment Providers (${detail.paymentSettings.length})`}
              </h3>
              {detail.paymentSettings.map((ps) => (
                <div
                  key={ps.id}
                  className="rounded-2xl bg-sakura-soft/65 p-3 text-xs"
                >
                  <p className="font-semibold">
                    {ps.provider} ({ps.environment})
                  </p>
                  {ps.maskedDisplayUrl && (
                    <p className="truncate font-mono text-sakura-deep">
                      {ps.maskedDisplayUrl}
                    </p>
                  )}
                  <div className="mt-1.5 flex gap-1.5">
                    <StatusBadge label={ps.connectionStatus} tone="purple" />
                  </div>
                </div>
              ))}
            </GlassCard>

            <GlassCard padding="md" className="min-w-0 space-y-2.5">
              <h3 className="text-sm font-semibold">
                {km ? `សោ API បិទបាំង (${detail.apiKeys.length})` : `Masked API Keys (${detail.apiKeys.length})`}
              </h3>
              {detail.apiKeys.map((k) => (
                <div
                  key={k.id}
                  className="rounded-2xl border border-sakura-primary/10 p-3 text-xs"
                >
                  <p className="font-medium">{k.name}</p>
                  <p className="font-mono text-sakura-deep">{k.maskedKey}</p>
                </div>
              ))}
            </GlassCard>

            <GlassCard padding="md" className="min-w-0 space-y-2.5">
              <h3 className="text-sm font-semibold">
                {km ? `តំណភ្ជាប់ Webhook (${detail.webhookEndpoints.length})` : `Webhook Endpoints (${detail.webhookEndpoints.length})`}
              </h3>
              {detail.webhookEndpoints.map((w) => (
                <div
                  key={w.id}
                  className="rounded-2xl border border-sakura-primary/10 p-3 text-xs"
                >
                  <p className="truncate font-mono text-sakura-deep">{w.url}</p>
                  <p className="text-sakura-muted">{w.environment}</p>
                </div>
              ))}
            </GlassCard>
          </div>
        </PageTransition>
      )}
    </AdminWorkspaceShell>
  );
}
