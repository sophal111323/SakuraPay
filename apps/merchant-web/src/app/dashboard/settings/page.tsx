'use client';

import {
  Button,
  FormField,
  GlassCard,
  Input,
  PageTransition,
  Select,
  StatusBadge,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import Link from 'next/link';
import * as React from 'react';
import {
  MerchantWorkspaceShell,
  useMerchantWorkspace,
} from '../../../components/dashboard/merchant-workspace-shell';
import { merchantApiFetch } from '../../../lib/merchant-client';

function PaymentSettingsInner(): React.ReactElement {
  const { merchant, refreshMe } = useMerchantWorkspace();
  const { pushToast } = useToast();
  const { km } = useSakuraLang();
  const defaultCurrency = 'USD' as const;
  const [mockSecret, setMockSecret] = React.useState(
    'mock_whsec_sandbox_signing_secret_2026',
  );
  const [providers, setProviders] = React.useState<
    Array<{
      id: string;
      environment: string;
      provider: string;
      maskedDisplayUrl: string | null;
      connectionStatus: string;
      isEnabled: boolean;
    }>
  >([]);

  const loadSettings = React.useCallback(async () => {
    try {
      const res = await merchantApiFetch<{ providers: typeof providers }>(
        '/merchant/settings',
      );
      setProviders(res.providers);
    } catch {
      setProviders([]);
    }
  }, []);

  React.useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSaveCurrency = async () => {
    try {
      await merchantApiFetch('/merchant/profile', {
        method: 'PATCH',
        body: JSON.stringify({ defaultCurrency }),
      });
      await refreshMe();
      pushToast({
        title: km ? 'បានកែប្រែរូបិយប័ណ្ណលំនាំដើម' : 'Default currency updated',
        description: km ? `បានកំណត់ជា ${defaultCurrency}` : `Set to ${defaultCurrency}`,
        variant: 'success',
      });
    } catch (e) {
      pushToast({
        title: km ? 'មិនអាចកែប្រែរូបិយប័ណ្ណបានទេ' : 'Unable to update currency',
        description: e instanceof Error ? e.message : km ? 'កំហុស' : 'Error',
        variant: 'danger',
      });
    }
  };

  const handleEnableMockSandbox = async () => {
    try {
      await merchantApiFetch('/merchant/mock-provider', {
        method: 'PUT',
        body: JSON.stringify({ signingSecret: mockSecret, isEnabled: true }),
      });
      pushToast({
        title: km ? 'បានបើក TEST MockPaymentProvider' : 'TEST MockPaymentProvider enabled',
        description: km ? 'រួចរាល់សម្រាប់តេស្ត QR និង signed callback។' : 'Ready for local QR & signed callback testing.',
        variant: 'success',
      });
      void loadSettings();
    } catch (e) {
      pushToast({
        title: km ? 'ការកំណត់ MockProvider បរាជ័យ' : 'Failed to configure MockProvider',
        description: e instanceof Error ? e.message : km ? 'កំហុស' : 'Error',
        variant: 'danger',
      });
    }
  };

  return (
    <PageTransition className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <GlassCard padding="lg" className="space-y-4">
          <h2 className="text-base font-semibold text-sakura-text">
            {km ? 'រូបិយប័ណ្ណទូទាត់លំនាំដើម' : 'Default Settlement Currency'}
          </h2>
          <FormField
            id="def-currency"
            label={km ? 'រូបិយប័ណ្ណលំនាំដើមនៃគណនី' : 'Workspace Default Currency'}
            hint={km ? 'USD ($) គាំទ្រខ្ទង់សេន ២ ខ្ទង់។' : 'USD ($) supports 2 decimal places.'}
          >
            <Select
              id="def-currency"
              value={defaultCurrency}
              disabled
              options={[
                { value: 'USD', label: km ? 'USD ($) — ដុល្លារអាមេរិក' : 'USD ($) — US Dollar' },
              ]}
            />
          </FormField>
          <Button variant="primary" size="sm" onClick={() => void handleSaveCurrency()}>
            {km ? 'រក្សាទុកជម្រើសរូបិយប័ណ្ណ' : 'Save Currency Preference'}
          </Button>
        </GlassCard>

        <GlassCard tint="soft" padding="lg" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-sakura-text">
              {km ? 'កម្មវិធីតេស្ត Sandbox (MockProvider)' : 'TEST Sandbox Simulator (MockProvider)'}
            </h2>
            <StatusBadge label={km ? 'សម្រាប់ TEST ប៉ុណ្ណោះ' : 'TEST Only'} tone="purple" />
          </div>
          <FormField
            id="mock-secret"
            label={km ? 'លេខសម្ងាត់ហត្ថលេខា HMAC Sandbox' : 'Sandbox HMAC Signing Secret'}
            hint={km ? 'ប្រើសម្រាប់តែមុខងារ TEST ដើម្បីចុះហត្ថលេខាតេស្ត callback (យ៉ាងតិច ១៦ តួអក្សរ)។' : 'Used exclusively in TEST mode to sign simulated callbacks (>= 16 chars).'}
          >
            <Input
              id="mock-secret"
              value={mockSecret}
              onChange={(e) => setMockSecret(e.target.value)}
            />
          </FormField>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleEnableMockSandbox()}
            >
              {km ? 'រក្សាទុក និងបើក Sandbox Simulator' : 'Save & Enable Sandbox Simulator'}
            </Button>
            <Link href="/dashboard/api-keys">
              <Button variant="glass" size="sm">
                {km ? 'បង្កើតសោ API និងតំណ ABA →' : 'Configure API Key & ABA Link →'}
              </Button>
            </Link>
          </div>
        </GlassCard>
      </div>

      <GlassCard padding="lg" className="space-y-3">
        <h2 className="text-base font-semibold text-sakura-text">
          {km ? `អ្នកផ្តល់សេវាទូទាត់ដែលបានកំណត់ (${providers.length})` : `Configured Payment Providers (${providers.length})`}
        </h2>
        {providers.length === 0 ? (
          <p className="text-xs text-sakura-muted">
            {km
              ? 'មិនទាន់មានអ្នកផ្តល់សេវាទូទាត់បានកំណត់នៅឡើយទេ។ សូមបើក Sandbox Simulator ខាងលើ ឬភ្ជាប់ ABA Merchant Link។'
              : 'No payment providers configured yet. Enable the TEST simulator above or connect an ABA Merchant Link.'}
          </p>
        ) : (
          <div className="space-y-2">
            {providers.map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-sakura-primary/10 bg-sakura-soft/50 px-4 py-3 text-xs"
              >
                <div>
                  <span className="font-semibold text-sakura-text">
                    {p.provider}
                  </span>{' '}
                  <span className="text-sakura-muted">({p.environment})</span>
                  {p.maskedDisplayUrl && (
                    <p className="font-mono text-sakura-deep">
                      {p.maskedDisplayUrl}
                    </p>
                  )}
                </div>
                <StatusBadge
                  label={p.isEnabled ? p.connectionStatus : km ? 'បានបិទ' : 'DISABLED'}
                  tone={p.isEnabled ? 'success' : 'neutral'}
                />
              </div>
            ))}
          </div>
        )}
      </GlassCard>
    </PageTransition>
  );
}

export default function MerchantPaymentSettingsPage(): React.ReactElement {
  const { km } = useSakuraLang();
  return (
    <MerchantWorkspaceShell
      pageTitle={km ? 'ការកំណត់ការទូទាត់' : 'Payment Settings'}
      pageSubtitle={km ? 'គ្រប់គ្រងរូបិយប័ណ្ណលំនាំដើម Sandbox Simulator និងអ្នកផ្តល់សេវាទូទាត់។' : 'Manage default currency, sandbox simulator, and active payment adapters.'}
    >
      <PaymentSettingsInner />
    </MerchantWorkspaceShell>
  );
}
