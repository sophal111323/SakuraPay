'use client';

import { GlassCard, PageTransition, useSakuraLang } from '@sakurapay/ui';
import * as React from 'react';
import { PublicSiteShell } from '../../components/public-site-shell';

export default function PrivacyPolicyPage(): React.ReactElement {
  const { km } = useSakuraLang();
  return (
    <PublicSiteShell>
      <PageTransition className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
        <GlassCard padding="lg" className="sakura-stagger space-y-5">
          <h1 className="text-2xl font-bold text-sakura-text">
            {km ? 'គោលការណ៍ឯកជនភាព' : 'Privacy Policy'}
          </h1>
          <p className="text-xs text-sakura-muted">
            {km ? 'កាលបរិច្ឆេទអនុវត្ត៖ ២៨ វិច្ឆិកា ២០២៦' : 'Effective Date: November 28, 2026'}
          </p>
          <p className="text-sm leading-relaxed text-sakura-muted">
            {km
              ? 'SakuraPay ប្រមូលតែព័ត៌មានទំនាក់ទំនងអាជីវកម្ម ទិន្នន័យការបង់ប្រាក់ និងកំណត់ត្រាត្រួតពិនិត្យបច្ចេកទេសដែលចាំបាច់សម្រាប់ដំណើរការប្រព័ន្ធទូទាត់ ការការពារការក្លែងបន្លំ និងសុវត្ថិភាពគណនីនៅកម្ពុជា។'
              : 'SakuraPay collects only the business contact details, payment metadata, and technical audit logs strictly required to operate multi-merchant payment routing, prevent fraud, and maintain tenant security in Cambodia.'}
          </p>
          <h2 className="text-base font-semibold text-sakura-text">
            {km ? 'ការការពារទិន្នន័យ និងការអ៊ិនគ្រីបលេខសម្ងាត់' : 'Data Protection & Secret Encryption'}
          </h2>
          <p className="text-sm leading-relaxed text-sakura-muted">
            {km
              ? 'ពាក្យសម្ងាត់ត្រូវបាន hash ដោយ Argon2id សោ API ត្រូវបាន hash ដោយ HMAC-SHA256 ហើយការកំណត់ការទូទាត់ និងលេខសម្ងាត់ Webhook ត្រូវបានអ៊ិនគ្រីបដោយ AES-256-GCM។ ទិន្នន័យសម្ងាត់ត្រូវបានបិទបាំងដោយស្វ័យប្រវត្តិពីកំណត់ត្រាប្រព័ន្ធ។'
              : 'Passwords are hashed using Argon2id, API keys are hashed using peppered HMAC-SHA256, and sensitive merchant payment configurations and webhook secrets are encrypted at rest with AES-256-GCM. Sensitive headers and tokens are automatically redacted from structured system logs.'}
          </p>
        </GlassCard>
      </PageTransition>
    </PublicSiteShell>
  );
}
