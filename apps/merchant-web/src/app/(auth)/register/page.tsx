'use client';

import {
  GlassCard,
  PageTransition,
  StatusBadge,
  useSakuraLang,
} from '@sakurapay/ui';
import { AlertCircle, ArrowRight, CheckCircle2, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import * as React from 'react';
import { API_BASE_URL } from '../../../lib/merchant-client';

function GoogleColorIcon(): React.ReactElement {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

function RegisterWithGoogleInner(): React.ReactElement {
  const { km } = useSakuraLang();
  const searchParams = useSearchParams();
  const errorParam = searchParams.get('error');
  const [oauthStatus, setOauthStatus] = React.useState<{
    configured: boolean;
    redirectUri: string;
  } | null>(null);
  const [redirecting, setRedirecting] = React.useState(false);

  React.useEffect(() => {
    fetch(`${API_BASE_URL}/auth/merchant/google/status`)
      .then((r) => r.json())
      .then((body: { success?: boolean; data?: { configured: boolean; redirectUri: string } }) => {
        if (body.success && body.data) {
          setOauthStatus(body.data);
        }
      })
      .catch(() => undefined);
  }, []);

  const handleGoogleRegister = () => {
    setRedirecting(true);
    window.location.href = `${API_BASE_URL}/auth/merchant/google`;
  };

  const errorMessage = React.useMemo(() => {
    if (!errorParam) return null;
    if (errorParam === 'google_not_configured') {
      return km
        ? 'Google OAuth មិនទាន់បានកំណត់នៅលើ Server នៅឡើយទេ (សូមបន្ថែម GOOGLE_CLIENT_ID និង GOOGLE_CLIENT_SECRET ក្នុង .env)។'
        : 'Google OAuth is not configured on the server yet (add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env).';
    }
    if (errorParam === 'merchant_rejected') {
      return km
        ? 'គណនីអាជីវករនេះត្រូវបានបដិសេធ។ សូមទាក់ទងក្រុមការងារ SakuraPay។'
        : 'This merchant workspace was rejected. Please contact SakuraPay compliance.';
    }
    if (errorParam === 'google_email_unverified') {
      return km
        ? 'អ៊ីមែល Google របស់អ្នកមិនទាន់បានផ្ទៀងផ្ទាត់ទេ។'
        : 'Your Google account email is not verified.';
    }
    return km
      ? `ការចុះឈ្មោះតាម Google មិនជោគជ័យ (${errorParam})។ សូមព្យាយាមម្តងទៀត។`
      : `Google registration failed (${errorParam}). Please try again.`;
  }, [errorParam, km]);

  return (
    <PageTransition>
      <GlassCard padding="lg" className="sakura-stagger space-y-6">
        <div className="space-y-2 text-center">
          <div className="flex justify-center">
            <StatusBadge
              label={km ? 'ចុះឈ្មោះដោយគណនី Google តែមួយគត់' : 'Google Account Only'}
              tone="purple"
            />
          </div>
          <h1 className="bg-gradient-to-r from-[#7C3AED] via-[#9333EA] to-[#DB2777] bg-clip-text pt-1 text-2xl font-bold tracking-tight text-transparent">
            {km ? 'បង្កើតគណនីអាជីវករ' : 'Create Merchant Account'}
          </h1>
          <p className="text-sm leading-relaxed text-sakura-muted">
            {km
              ? 'ចុះឈ្មោះអាជីវកម្មរបស់អ្នកដោយស្វ័យប្រវត្តិ ១០០% តាមរយៈគណនី Google ដើម្បីទទួលការបង់ប្រាក់ USD & KHR ទូទាំងកម្ពុជា។'
              : 'Onboard your business automatically via Google OAuth to accept USD & KHR payments across Cambodia.'}
          </p>
        </div>

        {(errorMessage || (oauthStatus && !oauthStatus.configured)) && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-sakura-warning/35 bg-sakura-warning/10 px-4 py-3 text-xs leading-relaxed text-[#92400E]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-sakura-warning" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold">
                {errorMessage ??
                  (km
                    ? 'ត្រូវការកំណត់ Google OAuth ក្នុង .env មុនពេលប្រើប្រាស់៖'
                    : 'Google OAuth requires configuration in .env:')}
              </p>
              <p className="font-mono text-[11px]">
                GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
                {oauthStatus?.redirectUri ? ` · Redirect: ${oauthStatus.redirectUri}` : ''}
              </p>
            </div>
          </div>
        )}

        <div className="space-y-3 rounded-2xl border border-sakura-primary/12 bg-sakura-soft/60 p-4 text-xs text-sakura-text">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-sakura-success" aria-hidden="true" />
            <span>
              {km
                ? 'មិនចាំបាច់បង្កើតពាក្យសម្ងាត់ថ្មី — ប្រើ Google OAuth 2.0 + PKCE'
                : 'No separate password needed — secured with Google OAuth 2.0 + PKCE'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-sakura-success" aria-hidden="true" />
            <span>
              {km
                ? 'ទទួលបានសោ API Test Mode (sk_test_) ភ្លាមៗក្រោយភ្ជាប់'
                : 'Instant TEST mode workspace & sk_test_ API keys after sign-in'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-sakura-primary" aria-hidden="true" />
            <span>
              {km
                ? 'អ៊ីមែលត្រូវបានផ្ទៀងផ្ទាត់ដោយស្វ័យប្រវត្តិពី Google'
                : 'Verified email identity directly from Google'}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleGoogleRegister}
          disabled={redirecting}
          className="group flex w-full items-center justify-center gap-3 rounded-2xl border border-sakura-primary/20 bg-white px-5 py-3.5 text-sm font-semibold text-sakura-text shadow-glass transition-all duration-300 ease-out hover:-translate-y-0.5 hover:border-sakura-primary/35 hover:bg-sakura-soft/60 hover:shadow-glass-hover active:scale-[0.99] disabled:cursor-wait disabled:opacity-70"
        >
          <GoogleColorIcon />
          <span>
            {redirecting
              ? km
                ? 'កំពុងភ្ជាប់ទៅ Google...'
                : 'Redirecting to Google...'
              : km
                ? 'ចុះឈ្មោះដោយប្រើគណនី Google'
                : 'Continue with Google'}
          </span>
          <ArrowRight
            className="h-4 w-4 text-sakura-primary transition-transform duration-300 group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </button>

        <p className="text-center text-xs text-sakura-muted">
          {km ? 'មានគណនីរួចហើយមែនទេ?' : 'Already registered?'}{' '}
          <Link
            href="/login"
            className="font-semibold text-sakura-primary hover:text-sakura-deep"
          >
            {km ? 'ចូលគណនី' : 'Sign in'}
          </Link>
        </p>
      </GlassCard>
    </PageTransition>
  );
}

export default function MerchantRegisterPage(): React.ReactElement {
  return (
    <React.Suspense fallback={<div className="h-72 rounded-3xl bg-white/60" />}>
      <RegisterWithGoogleInner />
    </React.Suspense>
  );
}
