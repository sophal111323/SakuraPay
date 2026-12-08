'use client';

import {
  BentoCard,
  BentoGrid,
  Button,
  GlassCard,
  PaymentStatusBadge,
  RevealUp,
  StatusBadge,
  useSakuraLang,
} from '@sakurapay/ui';
import {
  ArrowRight,
  Code2,
  KeyRound,
  Lock,
  ShieldCheck,
  Webhook,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { PublicSiteShell } from '../components/public-site-shell';

export default function LandingPage(): React.ReactElement {
  const { km } = useSakuraLang();

  return (
    <PublicSiteShell>
      <section className="mx-auto max-w-7xl px-4 pb-12 pt-10 sm:px-6 sm:pb-16 sm:pt-16 lg:px-8 lg:pt-24">
        <div className="mx-auto max-w-3xl text-center">
          <RevealUp delay={0.05} y={34} duration={0.85}>
            <StatusBadge
              label={
                km
                  ? 'ហេដ្ឋារចនាសម្ព័ន្ធទូទាត់ពហុអាជីវករ · កម្ពុជា'
                  : 'Multi-Merchant Payment Infrastructure · Cambodia'
              }
              tone="purple"
            />
          </RevealUp>
          <RevealUp delay={0.18} y={34} duration={0.95}>
            <h1 className="mt-5 text-3xl font-bold leading-[1.28] tracking-tight text-sakura-text sm:mt-6 sm:text-5xl sm:leading-[1.28] lg:text-6xl lg:leading-[1.26]">
              {km ? (
                <>
                  ប្រព័ន្ធទូទាត់ប្រាក់ USD &amp; KHR{' '}
                  <span className="bg-gradient-to-r from-[#7C3AED] via-[#9333EA] to-[#DB2777] bg-clip-text text-transparent">
                    ដែលផ្ទៀងផ្ទាត់បានពិតប្រាកដសម្រាប់អាជីវករកម្ពុជា
                  </span>
                </>
              ) : (
                <>
                  Verifiable USD &amp; KHR Checkout for{' '}
                  <span className="bg-gradient-to-r from-[#7C3AED] via-[#9333EA] to-[#DB2777] bg-clip-text text-transparent">
                    Modern Cambodian Merchants
                  </span>
                </>
              )}
            </h1>
          </RevealUp>
          <RevealUp delay={0.32} y={34} duration={0.95}>
            <p className="mt-5 text-base leading-relaxed text-sakura-muted sm:text-lg">
              {km
                ? 'ភ្ជាប់តំណភ្ជាប់ ABA Merchant Link របស់អ្នក បង្កើតវគ្គទូទាត់តាម REST API ផ្ទៀងផ្ទាត់ប្រាក់ចូលដោយសុក្រឹត្យភាព និងផ្ញើ Webhook HMAC-SHA256 ពេលវេលាពិត។'
                : 'Connect your authorized ABA Merchant Payment Link, issue idempotent REST payment sessions, verify settlement with zero guesswork, and deliver HMAC-SHA256 webhooks from a transactional outbox.'}
            </p>
          </RevealUp>
          <RevealUp delay={0.46} y={34} duration={0.98}>
            <div className="mt-7 flex flex-col items-stretch justify-center gap-3 sm:mt-8 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3.5">
              <Link href="/register" className="w-full sm:w-auto">
                <Button
                  variant="primary"
                  size="lg"
                  className="w-full sm:w-auto"
                  rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                >
                  {km ? 'បង្កើតគណនីអាជីវករ' : 'Create Merchant Account'}
                </Button>
              </Link>
              <Link href="/docs" className="w-full sm:w-auto">
                <Button variant="glass" size="lg" className="w-full sm:w-auto">
                  {km ? 'មើលឯកសារ REST API v1' : 'Explore REST API v1'}
                </Button>
              </Link>
            </div>
          </RevealUp>
        </div>

        <RevealUp delay={0.6} y={34} duration={1.05} className="mt-12 sm:mt-16">
          <BentoGrid>
            <BentoCard
              colSpan={7}
              tint="soft"
              eyebrow={km ? 'សុក្រឹត្យភាពនៃការទូទាត់ជាចម្បង' : 'Payment Correctness First'}
              title={km ? 'ការផ្ទៀងផ្ទាត់តឹងរ៉ឹង — គ្មានការក្លែងបន្លំស្ថានភាពបង់ប្រាក់' : 'Strict Verification — Zero Fabricated Settlements'}
              description={
                km
                  ? 'SakuraPay មិនដែលកំណត់ស្ថានភាព PAID ដោយគ្រាន់តែចុច ឬប្តូរទិស browser ដោយគ្មានភស្តុតាងពិតប្រាកដឡើយ។'
                  : 'SakuraPay never marks a payment PAID from a browser redirect, click, or unverified static link.'
              }
              icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
            >
              <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
                <GlassCard padding="sm" className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">ABA Static Link</span>
                    <PaymentStatusBadge status="PENDING" />
                  </div>
                  <p className="text-xs text-sakura-muted">
                    {km
                      ? 'រក្សាទុកដោយអ៊ិនគ្រីប AES-256-GCM ការណែនាំទូទាត់ច្បាស់លាស់ និងការត្រួតពិនិត្យពេលវេលាពិត។'
                      : 'Encrypted AES-256-GCM storage, clean hosted instructions, explicit capability status.'}
                  </p>
                </GlassCard>
                <GlassCard padding="sm" className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">{km ? 'Callback បានផ្ទៀងផ្ទាត់' : 'Signed Callback'}</span>
                    <PaymentStatusBadge status="PAID" />
                  </div>
                  <p className="text-xs text-sakura-muted">
                    {km
                      ? 'ផ្ទៀងផ្ទាត់ចំនួនទឹកប្រាក់ពិតប្រាកដ រូបិយប័ណ្ណ លេខយោង និងហត្ថលេខាសុវត្ថិភាព។'
                      : 'Exact Decimal amount, currency, reference, and replay-window verification.'}
                  </p>
                </GlassCard>
              </div>
            </BentoCard>

            <BentoCard
              colSpan={5}
              tint="lavender"
              eyebrow={km ? 'បទពិសោធន៍ Developer' : 'Developer Experience'}
              title={km ? 'REST API Idempotent & សោ API សុវត្ថិភាព' : 'Idempotent REST API & Scoped Keys'}
              description={
                km
                  ? 'បំបែកសោ sk_test_ និង sk_live_ ដែលត្រូវបាន hash ដោយ HMAC-SHA256។'
                  : 'Separate sk_test_ and sk_live_ credentials hashed with HMAC-SHA256.'
              }
              icon={<Code2 className="h-4 w-4" aria-hidden="true" />}
            >
              <pre className="overflow-x-auto rounded-2xl bg-[#211B35] p-4 font-mono text-xs leading-relaxed text-[#EDE9FE]">
                {`POST /api/v1/payments
Authorization: Bearer sk_test_...
Idempotency-Key: ord-1001

{ "amount": 5.00, "currency": "USD", "reference_id": "ORDER-1001" }`}
              </pre>
            </BentoCard>

            <BentoCard
              colSpan={4}
              icon={<Webhook className="h-4 w-4" aria-hidden="true" />}
              title={km ? 'ប្រព័ន្ធ Webhook Outbox ស្វ័យប្រវត្តិ' : 'Transactional Outbox Webhooks'}
              description={
                km
                  ? 'ការផ្លាស់ប្តូរស្ថានភាពទូទាត់ និងព្រឹត្តិការណ៍ Webhook ត្រូវបានកត់ត្រាក្នុង ACID transaction តែមួយ។'
                  : 'Payment state transitions and webhook events commit in the same ACID transaction with exponential backoff and DLQ.'
              }
            >
              <div className="flex flex-wrap gap-1.5 pt-1">
                <StatusBadge label="HMAC-SHA256" tone="purple" />
                <StatusBadge label={km ? 'ការពារ SSRF' : 'SSRF Guarded'} tone="success" />
              </div>
            </BentoCard>

            <BentoCard
              colSpan={4}
              icon={<KeyRound className="h-4 w-4" aria-hidden="true" />}
              title={km ? 'ការបែងចែកសិទ្ធិ និងអាជីវករដាច់ដោយឡែក' : 'Tenant & Role Isolation'}
              description={
                km
                  ? 'បែងចែកទិន្នន័យតាម UUID និងតួនាទី RBAC (OWNER, ADMIN, DEVELOPER, FINANCE, VIEWER)។'
                  : 'UUID tenant scoping, RBAC (OWNER, ADMIN, DEVELOPER, FINANCE, VIEWER), and one-time secret reveal.'
              }
            >
              <div className="flex flex-wrap gap-1.5 pt-1">
                <StatusBadge label="Argon2id" tone="purple" />
                <StatusBadge label={km ? 'គ្មាន IDOR' : 'Zero IDOR'} tone="success" />
              </div>
            </BentoCard>

            <BentoCard
              colSpan={4}
              icon={<Lock className="h-4 w-4" aria-hidden="true" />}
              title={km ? 'ត្រៀមរួចរាល់សម្រាប់ ABA PayWay API' : 'Future PayWay API Ready'}
              description={
                km
                  ? 'ស្ថាបត្យកម្ម Modular អនុញ្ញាតឱ្យដំឡើងពី Static Link ទៅ ABA PayWay API ផ្លូវការដោយមិនប្តូរកូដ។'
                  : 'Modular provider port lets merchants upgrade from static links to official ABA PayWay APIs without changing code.'
              }
            >
              <div className="flex flex-wrap gap-1.5 pt-1">
                <StatusBadge label="USD ($)" tone="purple" />
                <StatusBadge label="KHR (៛)" tone="purple" />
              </div>
            </BentoCard>
          </BentoGrid>
        </RevealUp>
      </section>
    </PublicSiteShell>
  );
}
