'use client';

import {
  Button,
  GlassCard,
  PageTransition,
  StatusBadge,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import { LogOut, ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { MerchantWorkspaceShell } from '../../../components/dashboard/merchant-workspace-shell';
import {
  clearMerchantTokens,
  merchantApiFetch,
} from '../../../lib/merchant-client';

export default function MerchantSecurityPage(): React.ReactElement {
  const router = useRouter();
  const { pushToast } = useToast();
  const { km } = useSakuraLang();
  const [revoking, setRevoking] = React.useState(false);

  const handleRevokeAll = async () => {
    setRevoking(true);
    try {
      await merchantApiFetch('/auth/merchant/logout-all', { method: 'POST' });
      clearMerchantTokens();
      pushToast({
        title: km ? 'បានបិទសម័យចូលសកម្មទាំងអស់' : 'All active sessions revoked',
        variant: 'info',
      });
      router.replace('/login');
    } finally {
      setRevoking(false);
    }
  };

  return (
    <MerchantWorkspaceShell
      pageTitle={km ? 'សុវត្ថិភាព' : 'Security'}
      pageSubtitle={km ? 'ការគ្រប់គ្រងសម័យចូលប្រើ ប្រព័ន្ធអ៊ិនគ្រីប និងដែនសិទ្ធិ RBAC។' : 'Session controls, cryptographic posture, and RBAC permission boundaries.'}
    >
      <PageTransition className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <GlassCard padding="lg" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-sakura-text">
              {km ? 'ការគ្រប់គ្រងសម័យចូលសកម្ម' : 'Active Session Management'}
            </h2>
            <StatusBadge label={km ? 'សម័យ Redis សុវត្ថិភាព' : 'Redis Stateful Sessions'} tone="success" />
          </div>
          <p className="text-xs leading-relaxed text-sakura-muted">
            {km
              ? 'ការបិទសម័យទាំងអស់នឹងលុប refresh token សកម្មទាំងអស់ក្នុង Redis ភ្លាមៗ និងបិទ access JWT JTI បច្ចុប្បន្ន។'
              : 'Revoking all sessions immediately deletes every active refresh token in Redis and blacklists the current access JWT JTI.'}
          </p>
          <Button
            variant="danger"
            size="sm"
            isLoading={revoking}
            leftIcon={<LogOut className="h-4 w-4" aria-hidden="true" />}
            onClick={() => void handleRevokeAll()}
          >
            {km ? 'ចាកចេញ និងបិទសម័យចូលទាំងអស់' : 'Sign Out & Revoke All Sessions'}
          </Button>
        </GlassCard>

        <GlassCard tint="soft" padding="lg" className="space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-sakura-primary" />
            <h2 className="text-base font-semibold text-sakura-text">
              {km ? 'ការធានាសុវត្ថិភាពរបស់ប្រព័ន្ធ' : 'Platform Security Guarantees'}
            </h2>
          </div>
          <ul className="space-y-2 text-xs text-sakura-muted">
            <li>• {km ? 'ពាក្យសម្ងាត់ត្រូវបាន hash ដោយ Argon2id (19 MiB memory-hard KDF)' : 'Passwords hashed with Argon2id (19 MiB memory-hard KDF)'}</li>
            <li>• {km ? 'សោ API ត្រូវបាន hash ដោយ HMAC-SHA256 ជាមួយ server pepper' : 'API keys hashed with server-peppered HMAC-SHA256'}</li>
            <li>• {km ? 'តំណ ABA Link និងលេខសម្ងាត់ Webhook ត្រូវបានអ៊ិនគ្រីបដោយ AES-256-GCM' : 'ABA Link & Webhook secrets encrypted with AES-256-GCM'}</li>
            <li>• {km ? 'ការផ្ញើ Webhook ចេញក្រៅត្រូវបានការពារប្រឆាំង SSRF និង DNS rebinding' : 'Outgoing webhooks protected against SSRF & DNS rebinding'}</li>
          </ul>
        </GlassCard>
      </PageTransition>
    </MerchantWorkspaceShell>
  );
}
