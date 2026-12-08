'use client';

import { GlassCard, PageTransition, StatusBadge, useSakuraLang } from '@sakurapay/ui';
import * as React from 'react';
import { PublicSiteShell } from '../../components/public-site-shell';

export default function PublicDocsPage(): React.ReactElement {
  const { km } = useSakuraLang();
  return (
    <PublicSiteShell>
      <PageTransition className="mx-auto max-w-5xl space-y-6 px-4 py-10 sm:space-y-8 sm:px-6 sm:py-14 lg:px-8">
        <div>
          <StatusBadge
            label={km ? 'ឯកសារ Developer · v1' : 'Developer Reference · v1'}
            tone="purple"
          />
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-sakura-text sm:text-3xl">
            {km ? 'មគ្គុទ្ទេសក៍ SakuraPay REST API & Webhook' : 'SakuraPay REST API & Webhook Guide'}
          </h1>
          <p className="mt-2 text-sm text-sakura-muted">
            {km ? 'ឯកសារ OpenAPI / Swagger មាននៅក្នុងប្រព័ន្ធអភិវឌ្ឍន៍ត្រង់ ' : 'Interactive OpenAPI / Swagger specs are available in development at '}
            <code className="font-mono text-sakura-deep">/api/docs</code>.
          </p>
        </div>

        <GlassCard padding="lg" className="space-y-4">
          <h2 className="text-lg font-semibold text-sakura-text">
            {km ? '១. ការផ្ទៀងផ្ទាត់សិទ្ធិ និង Idempotency' : '1. Authentication & Idempotency'}
          </h2>
          <p className="text-sm leading-relaxed text-sakura-muted">
            {km ? (
              <>
                ផ្ទៀងផ្ទាត់ការហៅ API ពី Server ដោយប្រើសោ{' '}
                <code className="font-mono text-sakura-deep">sk_test_...</code> ឬ{' '}
                <code className="font-mono text-sakura-deep">sk_live_...</code> ក្នុង header{' '}
                <code className="font-mono">Authorization: Bearer</code>។ សូមភ្ជាប់ header{' '}
                <code className="font-mono">Idempotency-Key</code> ជានិច្ចលើ{' '}
                <code className="font-mono">POST /api/v1/payments</code> ដើម្បីការពារការគិតប្រាក់ស្ទួន។
              </>
            ) : (
              <>
                Authenticate server-to-server calls using your{' '}
                <code className="font-mono text-sakura-deep">sk_test_...</code> or{' '}
                <code className="font-mono text-sakura-deep">sk_live_...</code> API
                key in the <code className="font-mono">Authorization: Bearer</code>{' '}
                header. Always pass an <code className="font-mono">Idempotency-Key</code>{' '}
                header on <code className="font-mono">POST /api/v1/payments</code>{' '}
                to prevent duplicate charges across retries.
              </>
            )}
          </p>
          <pre className="overflow-x-auto rounded-2xl bg-[#211B35] p-4 font-mono text-xs text-[#EDE9FE]">
            {`curl -X POST http://localhost:4000/api/v1/payments \\
  -H "Authorization: Bearer sk_test_YOUR_KEY" \\
  -H "Idempotency-Key: order-1001-attempt-1" \\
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

        <GlassCard padding="lg" className="space-y-4">
          <h2 className="text-lg font-semibold text-sakura-text">
            {km ? '២. ការផ្ទៀងផ្ទាត់ Webhook ដោយ HMAC-SHA256' : '2. Verifying HMAC-SHA256 Merchant Webhooks'}
          </h2>
          <p className="text-sm leading-relaxed text-sakura-muted">
            {km ? (
              <>
                រាល់ Webhook មានភ្ជាប់{' '}
                <code className="font-mono">X-SakuraPay-Signature: t=&lt;unix&gt;,v1=&lt;hex&gt;</code>{' '}
                និង <code className="font-mono">X-SakuraPay-Delivery-Id</code>។ សូមផ្ទៀងផ្ទាត់ហត្ថលេខាជាមួយ raw request body និងបដិសេធ timestamp ដែលចាស់ជាង ៥ នាទី៖
              </>
            ) : (
              <>
                Every webhook includes{' '}
                <code className="font-mono">X-SakuraPay-Signature: t=&lt;unix&gt;,v1=&lt;hex&gt;</code>{' '}
                and <code className="font-mono">X-SakuraPay-Delivery-Id</code>.
                Verify signatures against the raw request body and reject timestamps
                older than 5 minutes:
              </>
            )}
          </p>
          <pre className="overflow-x-auto rounded-2xl bg-[#211B35] p-4 font-mono text-xs text-[#EDE9FE]">
            {`import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifySakuraWebhook(rawBody: string, header: string, secret: string): boolean {
  const [tPart, v1Part] = header.split(',');
  const timestamp = Number(tPart?.split('=')[1]);
  const signature = v1Part?.split('=')[1] ?? '';
  if (Math.abs(Math.floor(Date.now() / 1000) - timestamp) > 300) return false;
  const expected = createHmac('sha256', secret).update(\`\${timestamp}.\${rawBody}\`).digest('hex');
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(signature, 'hex'));
}`}
          </pre>
        </GlassCard>

        <GlassCard tint="soft" padding="lg" className="space-y-3">
          <h2 className="text-lg font-semibold text-sakura-text">
            {km ? '៣. សម្គាល់សមត្ថភាព ABA Static Link' : '3. ABA Static Link Capability Notice'}
          </h2>
          <p className="text-sm leading-relaxed text-sakura-muted">
            {km ? (
              <>
                តំណភ្ជាប់ ABA Static Merchant Link (<code className="font-mono">link.payway.com.kh/ABAPAY...</code>) ត្រូវបានតាមដានដោយប្រព័ន្ធ SakuraPay Browser Monitoring ដើម្បីទាញយកលេខប្រតិបត្តិការ និងផ្ទៀងផ្ទាត់ស្ថានភាពទូទាត់។ កុំផ្តល់ទំនិញដោយគ្រាន់តែអាស្រ័យលើការប្តូរទិស browser ដោយគ្មានការផ្ទៀងផ្ទាត់ឡើយ។
              </>
            ) : (
              <>
                Pure ABA Static Merchant Links (<code className="font-mono">link.payway.com.kh/ABAPAY...</code>)
                do not support cryptographic URL amount locking or automated bank
                pushbacks. Payments created against a pure static link return{' '}
                <code className="font-mono">qr_string: null</code> and remain{' '}
                <code className="font-mono">PENDING</code> unless verified by an
                authorized source. Never fulfill orders solely from client-side
                redirects.
              </>
            )}
          </p>
        </GlassCard>
      </PageTransition>
    </PublicSiteShell>
  );
}
