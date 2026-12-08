'use client';

import { Button, GlassCard, PageTransition, StatusBadge, useSakuraLang } from '@sakurapay/ui';
import { Check } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { PublicSiteShell } from '../../components/public-site-shell';

export default function PricingPage(): React.ReactElement {
  const { km } = useSakuraLang();

  const tiers = [
    {
      name: km ? 'ប្រអប់សាកល្បង Developer Sandbox' : 'Developer Sandbox',
      price: '$0',
      period: km ? 'ឥតគិតថ្លៃរហូតក្នុងមុខងារ TEST' : 'forever in TEST mode',
      badge: km ? 'ប្រើបានភ្លាមៗ' : 'Instant Access',
      features: km
        ? [
            'បង្កើតការបង់ប្រាក់ TEST និង MockPaymentProvider QR គ្មានដែនកំណត់',
            'កម្មវិធីក្លែងធ្វើ callback មានហត្ថលេខា HMAC-SHA256',
            'REST API v1 Idempotent និងឯកសារ OpenAPI',
            'ប្រព័ន្ធ Webhook Outbox និងកំណត់ត្រាការផ្ញើ',
          ]
        : [
            'Unlimited TEST payments & MockPaymentProvider QR',
            'Signed HMAC-SHA256 callback simulator',
            'Idempotent REST API v1 & OpenAPI docs',
            'Webhook Outbox & delivery history logs',
          ],
    },
    {
      name: km ? 'គម្រោងអាជីវករស្តង់ដារ' : 'Merchant Standard',
      price: '0.5%',
      period: km ? 'ក្នុង ១ ប្រតិបត្តិការជោគជ័យ' : 'per verified transaction',
      badge: km ? 'អាជីវករកម្ពុជា' : 'Cambodia SMEs',
      highlighted: true,
      features: km
        ? [
            'រក្សាទុកតំណភ្ជាប់ ABA Merchant Link ដោយអ៊ិនគ្រីបសុវត្ថិភាព',
            'ទទួលទូទាត់ទាំង USD ($) និង KHR (៛)',
            'គ្រប់គ្រងក្រុមការងារតាមតួនាទី RBAC (Owner, Admin, Developer, Finance, Viewer)',
            'ប្តូរសោ API និងការពារ SSRF សម្រាប់ Webhooks',
          ]
        : [
            'Authorized ABA Merchant Link encrypted hosting',
            'USD ($) & KHR (៛) multi-currency checkout',
            'Team RBAC (Owner, Admin, Developer, Finance, Viewer)',
            'API key rotation & SSRF-protected webhooks',
          ],
    },
    {
      name: km ? 'គម្រោង Enterprise PayWay API' : 'Enterprise PayWay API',
      price: km ? 'កំណត់ផ្ទាល់' : 'Custom',
      period: km ? 'តាមកិច្ចព្រមព្រៀងទំហំប្រតិបត្តិការ' : 'volume agreement',
      badge: km ? 'API ផ្ទាល់' : 'Direct API Ready',
      features: km
        ? [
            'ដំឡើងទៅ AbaOfficialApiProvider dynamic KHQR ផ្លូវការ',
            'ការជូនដំណឹងពីធនាគារ និងការផ្ទៀងផ្ទាត់ស្ថានភាពស្វ័យប្រវត្តិ',
            'ប្រព័ន្ធជួររង់ចាំដាច់ដោយឡែក និងការត្រួតពិនិត្យ SLA',
            'ការគាំទ្រអាទិភាពសម្រាប់អនុលោមភាព និង IP allowlisting',
          ]
        : [
            'Staged AbaOfficialApiProvider dynamic KHQR adapter',
            'Automated bank pushback & status query reconciliation',
            'Dedicated queue concurrency & SLA monitoring',
            'Priority compliance & IP allowlisting onboarding',
          ],
    },
  ];

  return (
    <PublicSiteShell>
      <section className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-16 lg:px-8">
        <PageTransition className="space-y-9 sm:space-y-12">
          <div className="sakura-stagger mx-auto max-w-2xl text-center">
            <StatusBadge
              label={km ? 'តម្លៃសេវាកម្មតម្លាភាព' : 'Transparent Gateway Pricing'}
              tone="purple"
            />
            <h1 className="mt-4 text-3xl font-bold leading-[1.3] tracking-tight text-sakura-text sm:text-4xl">
              {km ? (
                <>
                  តម្លៃសាមញ្ញសម្រាប់{' '}
                  <span className="bg-gradient-to-r from-[#7C3AED] via-[#9333EA] to-[#DB2777] bg-clip-text text-transparent">
                    គ្រប់ដំណាក់កាលអាជីវកម្ម
                  </span>
                </>
              ) : (
                <>
                  Simple Pricing for{' '}
                  <span className="bg-gradient-to-r from-[#7C3AED] via-[#9333EA] to-[#DB2777] bg-clip-text text-transparent">
                    Every Growth Stage
                  </span>
                </>
              )}
            </h1>
            <p className="mt-3 text-sm text-sakura-muted sm:text-base">
              {km
                ? 'ចាប់ផ្តើមអភិវឌ្ឍក្នុងមុខងារ Test Mode ភ្លាមៗ — មិនគិតថ្លៃរហូតដល់គណនីអាជីវកររបស់អ្នកត្រូវបានអនុម័តសម្រាប់ប្រតិបត្តិការពិត។'
                : 'Start building in Test Mode immediately—pay nothing until your merchant account is approved for live transactions.'}
            </p>
          </div>

          <div className="sakura-stagger-grid grid grid-cols-1 gap-6 lg:grid-cols-3">
          {tiers.map((tier) => (
            <GlassCard
              key={tier.name}
              tint={tier.highlighted ? 'lavender' : 'white'}
              padding="lg"
              className="flex flex-col justify-between gap-6"
            >
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="text-lg font-semibold text-sakura-text">
                    {tier.name}
                  </h2>
                  <StatusBadge label={tier.badge} tone="purple" showDot={false} />
                </div>
                <div>
                  <span className="text-4xl font-bold text-sakura-text">
                    {tier.price}
                  </span>
                  <span className="ml-2 text-xs text-sakura-muted">
                    {tier.period}
                  </span>
                </div>
                <ul className="space-y-2.5 pt-2 text-sm text-sakura-text">
                  {tier.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5">
                      <Check
                        className="mt-0.5 h-4 w-4 shrink-0 text-sakura-primary"
                        aria-hidden="true"
                      />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <Link href="/register">
                <Button
                  variant={tier.highlighted ? 'primary' : 'secondary'}
                  className="w-full"
                >
                  {km ? 'ចាប់ផ្តើមឥឡូវនេះ' : 'Get Started'}
                </Button>
              </Link>
            </GlassCard>
          ))}
          </div>
        </PageTransition>
      </section>
    </PublicSiteShell>
  );
}
