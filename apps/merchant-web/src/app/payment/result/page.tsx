'use client';

import { Button, EmptyState, useSakuraLang } from '@sakurapay/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';

function PaymentResultQueryRedirectInner(): React.ReactElement {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { km } = useSakuraLang();
  const paymentId = searchParams.get('payment_id')?.trim() ?? '';

  React.useEffect(() => {
    if (paymentId && /^PAY-[A-Za-z0-9_-]{4,40}$/.test(paymentId)) {
      router.replace(`/checkout/${encodeURIComponent(paymentId)}/result`);
    }
  }, [paymentId, router]);

  return (
    <main className="mx-auto flex min-h-screen max-w-lg items-center justify-center px-4">
      <EmptyState
        title={km ? 'ស្វែងរកលទ្ធផលការបង់ប្រាក់' : 'Payment Result Lookup'}
        description={
          paymentId
            ? km
              ? `កំពុងផ្ទុកវិក្កយបត្រផ្លូវការសម្រាប់ ${paymentId}...`
              : `Loading authoritative receipt for ${paymentId}...`
            : km
              ? 'សូមផ្តល់លេខ payment_id ត្រឹមត្រូវដើម្បីពិនិត្យវិក្កយបត្ររបស់អ្នក។'
              : 'Provide a valid payment_id parameter to inspect your transaction receipt.'
        }
        action={
          <Link href="/">
            <Button variant="secondary">
              {km ? 'ត្រឡប់ទៅទំព័រដើម' : 'Return Home'}
            </Button>
          </Link>
        }
      />
    </main>
  );
}

export default function PaymentResultQueryPage(): React.ReactElement {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-sakura-bg" />}>
      <PaymentResultQueryRedirectInner />
    </React.Suspense>
  );
}
