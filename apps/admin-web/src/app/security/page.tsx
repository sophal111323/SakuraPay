'use client';

import {
  Button,
  FormField,
  GlassCard,
  Input,
  PageTransition,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import * as React from 'react';
import { AdminWorkspaceShell } from '../../components/admin-workspace-shell';
import { adminApiFetch } from '../../lib/admin-client';

export default function AdminSecuritySettingsPage(): React.ReactElement {
  const { pushToast } = useToast();
  const { km } = useSakuraLang();
  const [ttlSeconds, setTtlSeconds] = React.useState('900');
  const [settings, setSettings] = React.useState<
    Array<{ id: string; key: string; value: unknown }>
  >([]);

  const load = React.useCallback(async () => {
    try {
      const rows = await adminApiFetch<typeof settings>(
        '/admin/system-settings',
      );
      setSettings(rows);
      const ttlRow = rows.find(
        (r) => r.key === 'platform.payment_default_ttl_seconds',
      );
      if (ttlRow && typeof ttlRow.value === 'number') {
        setTtlSeconds(String(ttlRow.value));
      }
    } catch {
      setSettings([]);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleSaveTtl = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number.parseInt(ttlSeconds, 10);
    if (!Number.isFinite(num) || num < 60 || num > 86400) {
      pushToast({
        title: km ? 'តម្លៃ TTL មិនត្រឹមត្រូវ' : 'Invalid TTL',
        description: km ? 'សូមបញ្ចូលចន្លោះពី 60 ដល់ 86400 វិនាទី។' : 'Enter between 60 and 86400 seconds.',
        variant: 'warning',
      });
      return;
    }

    try {
      await adminApiFetch('/admin/system-settings', {
        method: 'PUT',
        body: JSON.stringify({
          key: 'platform.payment_default_ttl_seconds',
          value: num,
        }),
      });
      pushToast({
        title: km ? 'បានកែប្រែ TTL ប្រព័ន្ធ និងកត់ត្រាសវនកម្ម' : 'Platform TTL updated & audited',
        variant: 'success',
      });
      void load();
    } catch (err) {
      pushToast({
        title: km ? 'ការកែប្រែត្រូវបានបដិសេធ' : 'Update rejected',
        description: err instanceof Error ? err.message : km ? 'ត្រូវការសិទ្ធិ SUPER_ADMIN' : 'Requires SUPER_ADMIN',
        variant: 'danger',
      });
    }
  };

  return (
    <AdminWorkspaceShell
      pageTitle={km ? 'សុវត្ថិភាព និងការកំណត់ប្រព័ន្ធ' : 'Security & Platform Settings'}
      pageSubtitle={km ? 'កំណត់រយៈពេលផុតកំណត់ Checkout TTL និងគោលការណ៍ប្រព័ន្ធ (សម្រាប់ SUPER_ADMIN)។' : 'Configure platform-wide checkout TTL and transaction guardrails (SUPER_ADMIN only, audited).'}
    >
      <PageTransition className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <GlassCard padding="lg">
          <form onSubmit={handleSaveTtl} className="space-y-4">
            <h2 className="text-base font-semibold">
              {km ? 'រយៈពេលផុតកំណត់វគ្គទូទាត់ (TTL)' : 'Checkout Session Expiry TTL'}
            </h2>
            <FormField
              id="sys-ttl"
              label={km ? 'រយៈពេលផុតកំណត់លំនាំដើម (វិនាទី)' : 'Default Payment Expiry (Seconds)'}
              hint={km ? 'លំនាំដើម៖ 900 វិនាទី (១៥ នាទី)។' : 'Default: 900 seconds (15 minutes).'}
            >
              <Input
                id="sys-ttl"
                type="number"
                value={ttlSeconds}
                onChange={(e) => setTtlSeconds(e.target.value)}
              />
            </FormField>
            <Button type="submit" variant="primary" size="sm">
              {km ? 'ធ្វើបច្ចុប្បន្នភាព TTL ប្រព័ន្ធ' : 'Update Platform TTL'}
            </Button>
          </form>
        </GlassCard>

        <GlassCard tint="soft" padding="lg" className="space-y-3">
          <h2 className="text-base font-semibold">
            {km ? 'ការកំណត់ប្រព័ន្ធដែលកំពុងសកម្ម' : 'Active System Settings'}
          </h2>
          <pre className="overflow-x-auto rounded-2xl bg-white/85 p-4 font-mono text-xs text-sakura-deep">
            {JSON.stringify(settings, null, 2)}
          </pre>
        </GlassCard>
      </PageTransition>
    </AdminWorkspaceShell>
  );
}
