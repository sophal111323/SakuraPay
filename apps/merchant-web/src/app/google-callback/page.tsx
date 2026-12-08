'use client';

import {
  Button,
  ErrorState,
  GlassCard,
  PageTransition,
  Skeleton,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { postGatewayJson } from '../../lib/auth-api';
import { saveMerchantTokens } from '../../lib/merchant-client';

function GoogleCallbackInner(): React.ReactElement {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { pushToast } = useToast();
  const { km } = useSakuraLang();
  const code = searchParams.get('code');
  const [error, setError] = React.useState<string | null>(null);
  const exchanged = React.useRef(false);

  React.useEffect(() => {
    if (!code) {
      setError(
        km
          ? 'បាត់កូដផ្ទៀងផ្ទាត់ពី Google OAuth។ សូមព្យាយាមម្តងទៀត។'
          : 'Missing Google OAuth exchange code. Please try again.',
      );
      return;
    }
    if (exchanged.current) return;
    exchanged.current = true;

    postGatewayJson<{
      merchant: { businessName: string; status: string };
      tokens: { accessToken: string; refreshToken: string };
    }>('/auth/merchant/google/exchange', { code })
      .then((res) => {
        saveMerchantTokens(res.tokens);
        pushToast({
          title: km
            ? `បានចូលប្រព័ន្ធតាម Google (${res.merchant.businessName})`
            : `Signed in with Google (${res.merchant.businessName})`,
          description: km
            ? `ស្ថានភាពគណនី៖ ${res.merchant.status}`
            : `Workspace status: ${res.merchant.status}`,
          variant: 'success',
        });
        router.replace('/dashboard');
      })
      .catch((err) => {
        setError(
          err instanceof Error
            ? err.message
            : km
              ? 'មិនអាចបញ្ចប់ការចូលគណនី Google បានទេ។'
              : 'Could not complete Google authentication.',
        );
      });
  }, [code, km, pushToast, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-sakura-bg bg-sakura-ambient px-4">
      <PageTransition className="w-full max-w-md">
        {error ? (
          <div className="space-y-4">
            <ErrorState
              title={km ? 'ការផ្ទៀងផ្ទាត់ Google បរាជ័យ' : 'Google Authentication Failed'}
              description={error}
            />
            <div className="flex justify-center">
              <Link href="/register">
                <Button variant="primary">
                  {km ? 'ត្រឡប់ទៅទំព័រចុះឈ្មោះ' : 'Back to Register'}
                </Button>
              </Link>
            </div>
          </div>
        ) : (
          <GlassCard padding="lg" className="space-y-4 text-center">
            <Skeleton className="mx-auto h-10 w-10 rounded-2xl" />
            <h1 className="text-lg font-semibold text-sakura-text">
              {km ? 'កំពុងភ្ជាប់គណនី Google របស់អ្នក...' : 'Completing Google sign-in...'}
            </h1>
            <p className="text-xs text-sakura-muted">
              {km
                ? 'សូមរង់ចាំបន្តិច កំពុងបង្កើតសម័យសុវត្ថិភាព SakuraPay។'
                : 'Establishing your secure SakuraPay merchant session.'}
            </p>
          </GlassCard>
        )}
      </PageTransition>
    </div>
  );
}

export default function GoogleOAuthCallbackPage(): React.ReactElement {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-sakura-bg" />}>
      <GoogleCallbackInner />
    </React.Suspense>
  );
}
