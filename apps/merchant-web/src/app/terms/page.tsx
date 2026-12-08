'use client';

import { GlassCard, PageTransition, useSakuraLang } from '@sakurapay/ui';
import * as React from 'react';
import { PublicSiteShell } from '../../components/public-site-shell';

export default function TermsOfServicePage(): React.ReactElement {
  const { km } = useSakuraLang();
  return (
    <PublicSiteShell>
      <PageTransition className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
        <GlassCard padding="lg" className="sakura-stagger space-y-5">
          <h1 className="text-2xl font-bold text-sakura-text">
            {km ? 'លក្ខខណ្ឌប្រើប្រាស់សេវាកម្ម' : 'Terms of Service'}
          </h1>
          <p className="text-xs text-sakura-muted">
            {km ? 'កាលបរិច្ឆេទអនុវត្ត៖ ២៨ វិច្ឆិកា ២០២៦' : 'Effective Date: November 28, 2026'}
          </p>
          <p className="text-sm leading-relaxed text-sakura-muted">
            {km
              ? 'អាជីវករដែលប្រើប្រាស់ SakuraPay ត្រូវភ្ជាប់តែតំណភ្ជាប់ទូទាត់ និងគណនីដែលជាកម្មសិទ្ធិស្របច្បាប់របស់អាជីវកម្មដែលបានចុះបញ្ជី និងអនុលោមតាមបទប្បញ្ញត្តិរបស់ធនាគារជាតិនៃកម្ពុជា (NBC) និងធនាគារ ABA។'
              : 'Merchants using SakuraPay must connect only authorized payment links and accounts legally owned by their registered business and comply with National Bank of Cambodia (NBC) and ABA Bank merchant terms.'}
          </p>
          <h2 className="text-base font-semibold text-sakura-text">
            {km ? 'ការទទួលខុសត្រូវលើការផ្ទៀងផ្ទាត់ប្រតិបត្តិការ' : 'Settlement Verification Responsibility'}
          </h2>
          <p className="text-sm leading-relaxed text-sakura-muted">
            {km ? (
              <>
                អាជីវករយល់ព្រមថាការផ្តល់សេវា ឬទំនិញដោយស្វ័យប្រវត្តិគួរតែធ្វើឡើងតែនៅពេលទទួលបានព្រឹត្តិការណ៍{' '}
                <code className="font-mono">payment.completed</code> ដែលបានផ្ទៀងផ្ទាត់ត្រឹមត្រូវប៉ុណ្ណោះ។
              </>
            ) : (
              <>
                Merchants acknowledge that static payment links without authorized
                bank API callbacks do not provide automated settlement confirmation.
                Automated goods fulfillment must only occur upon cryptographically
                verified <code className="font-mono">payment.completed</code> events.
              </>
            )}
          </p>
        </GlassCard>
      </PageTransition>
    </PublicSiteShell>
  );
}
