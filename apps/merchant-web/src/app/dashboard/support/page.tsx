'use client';

import { GlassCard, PageTransition, StatusBadge, useSakuraLang } from '@sakurapay/ui';
import * as React from 'react';
import { MerchantWorkspaceShell } from '../../../components/dashboard/merchant-workspace-shell';

export default function MerchantSupportPage(): React.ReactElement {
  const { km } = useSakuraLang();
  return (
    <MerchantWorkspaceShell
      pageTitle={km ? 'ជំនួយអាជីវករ និងការអនុលោមតាមច្បាប់' : 'Merchant Support & Compliance'}
      pageSubtitle={km ? 'មគ្គុទ្ទេសក៍សម្រាប់ការបើកដំណើរការ LIVE នៅកម្ពុជា និងការដំឡើងទៅ ABA PayWay API ផ្លូវការ។' : 'Onboarding guidance for Cambodia LIVE activation and ABA PayWay API upgrades.'}
    >
      <PageTransition className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <GlassCard padding="lg" className="space-y-3">
          <StatusBadge label={km ? 'ការបើកគណនី LIVE' : 'LIVE Account Activation'} tone="purple" />
          <h2 className="text-base font-semibold text-sakura-text">
            {km ? 'ការផ្លាស់ប្តូរពី PENDING ទៅ ACTIVE' : 'Moving from PENDING to ACTIVE'}
          </h2>
          {km ? (
            <ol className="list-decimal space-y-2 pl-4 text-xs leading-relaxed text-sakura-muted">
              <li>បំពេញព័ត៌មានប្រវត្តិរូបអាជីវកម្ម និងអាសយដ្ឋានគេហទំព័រ HTTPS។</li>
              <li>សាកល្បងការតភ្ជាប់របស់អ្នកក្នុងមុខងារ TEST ដោយប្រើ MockPaymentProvider។</li>
              <li>
                ក្រុមការងារត្រួតពិនិត្យការចុះបញ្ជីអាជីវកម្មនៅកម្ពុជា និងអនុម័តគណនីរបស់អ្នកទៅជា <strong>ACTIVE</strong>។
              </li>
              <li>
                បង្កើតសោ API <code className="font-mono">sk_live_</code> ហើយបើកដំណើរការ ABA Merchant Link របស់អ្នក។
              </li>
            </ol>
          ) : (
            <ol className="list-decimal space-y-2 pl-4 text-xs leading-relaxed text-sakura-muted">
              <li>Complete your Business Profile and HTTPS website URL.</li>
              <li>Test your integration in TEST mode using MockPaymentProvider.</li>
              <li>
                Platform Compliance reviews your Cambodia business registration
                and approves your workspace to <strong>ACTIVE</strong>.
              </li>
              <li>
                Generate <code className="font-mono">sk_live_</code> API keys and
                enable your authorized ABA Merchant Link.
              </li>
            </ol>
          )}
        </GlassCard>

        <GlassCard tint="soft" padding="lg" className="space-y-3">
          <StatusBadge label={km ? 'វិស្វកម្មការទូទាត់' : 'Payment Engineering'} tone="success" />
          <h2 className="text-base font-semibold text-sakura-text">
            {km ? 'ការដំឡើងទៅ ABA PayWay Direct API ផ្លូវការ' : 'Upgrading to Official ABA PayWay Direct API'}
          </h2>
          <p className="text-xs leading-relaxed text-sakura-muted">
            {km ? (
              <>
                ត្រូវការកូដ KHQR ចំនួនទឹកប្រាក់ថាមវន្ត និងការបញ្ជាក់ webhook ស្វ័យប្រវត្តិពេលវេលាពិត? ស្នើសុំសោ ABA PayWay Merchant API ផ្លូវការជាមួយធនាគារ ABA កម្ពុជា —{' '}
                <code className="font-mono">AbaOfficialApiProvider</code> របស់ SakuraPay ដំឡើងគណនីរបស់អ្នកដោយមិនចាំបាច់កែកូដតភ្ជាប់របស់អ្នកឡើយ។
              </>
            ) : (
              <>
                Need dynamic amount KHQR codes and automated real-time webhook
                settlement? Apply for an official ABA PayWay Merchant API key with
                ABA Bank Cambodia—SakuraPay&apos;s isolated{' '}
                <code className="font-mono">AbaOfficialApiProvider</code> adapter
                upgrades your account without changing a single line of your
                merchant integration code.
              </>
            )}
          </p>
        </GlassCard>
      </PageTransition>
    </MerchantWorkspaceShell>
  );
}
