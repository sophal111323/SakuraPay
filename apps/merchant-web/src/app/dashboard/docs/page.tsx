'use client';

import { GlassCard, PageTransition, StatusBadge, useSakuraLang } from '@sakurapay/ui';
import * as React from 'react';
import { MerchantWorkspaceShell } from '../../../components/dashboard/merchant-workspace-shell';
import { API_BASE_URL } from '../../../lib/merchant-client';

export default function DashboardDocsPage(): React.ReactElement {
  const { km } = useSakuraLang();
  return (
    <MerchantWorkspaceShell
      pageTitle={km ? 'ឯកសារបច្ចេកទេស API' : 'API Documentation'}
      pageSubtitle={km ? 'មគ្គុទ្ទេសក៍រហ័សសម្រាប់ SakuraPay REST API v1 និងការផ្ទៀងផ្ទាត់ Webhook HMAC-SHA256។' : 'Quick-start reference for SakuraPay REST API v1 and HMAC-SHA256 webhook verification.'}
    >
      <PageTransition className="space-y-6">
        <GlassCard padding="lg" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-sakura-text">
              {km ? 'បង្កើតវគ្គទូទាត់ (Create Payment Session)' : 'Create Payment Session'}
            </h2>
            <StatusBadge label="POST /payments" tone="purple" showDot={false} />
          </div>
          <pre className="overflow-x-auto rounded-2xl bg-[#211B35] p-4 font-mono text-xs text-[#EDE9FE]">
            {`curl -X POST ${API_BASE_URL}/payments \\
  -H "Authorization: Bearer sk_test_YOUR_KEY" \\
  -H "Idempotency-Key: ord-1001" \\
  -H "Content-Type: application/json" \\
  -d '{
    "amount": 5.00,
    "currency": "USD",
    "reference_id": "ORDER-1001",
    "description": "Game Top Up",
    "return_url": "https://merchant.example/payment/result"
  }'`}
          </pre>
        </GlassCard>

        <GlassCard padding="lg" className="space-y-3">
          <h2 className="text-base font-semibold text-sakura-text">
            {km ? 'ចំណុចតភ្ជាប់ API សំខាន់ៗ (Core Merchant Endpoints)' : 'Core Merchant Endpoints'}
          </h2>
          <ul className="space-y-2 break-words font-mono text-xs text-sakura-deep">
            <li>POST /api/v1/payments</li>
            <li>GET /api/v1/payments</li>
            <li>GET /api/v1/payments/:id</li>
            <li>GET /api/v1/payments/reference/:referenceId</li>
            <li>POST /api/v1/webhooks · GET /api/v1/webhooks · DELETE /api/v1/webhooks/:id</li>
            <li>POST /api/v1/api-keys · GET /api/v1/api-keys · DELETE /api/v1/api-keys/:id</li>
            <li>GET /api/v1/merchant/profile · GET /api/v1/merchant/settings</li>
          </ul>
        </GlassCard>
      </PageTransition>
    </MerchantWorkspaceShell>
  );
}
