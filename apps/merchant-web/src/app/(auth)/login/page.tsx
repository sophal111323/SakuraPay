'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  Button,
  FormField,
  GlassCard,
  Input,
  PageTransition,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import { Lock, Mail } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { GatewayApiClientError, postGatewayJson } from '../../../lib/auth-api';
import { API_BASE_URL, saveMerchantTokens } from '../../../lib/merchant-client';

const loginSchema = z.object({
  email: z.string().email('សូមបញ្ចូលអ៊ីមែលអាជីវករឱ្យបានត្រឹមត្រូវ'),
  password: z.string().min(1, 'សូមបញ្ចូលពាក្យសម្ងាត់'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export default function MerchantLoginPage(): React.ReactElement {
  const router = useRouter();
  const { pushToast } = useToast();
  const { km } = useSakuraLang();
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [googleBusy, setGoogleBusy] = React.useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const handleGoogleLogin = () => {
    setGoogleBusy(true);
    window.location.href = `${API_BASE_URL}/auth/merchant/google`;
  };

  const onSubmit = async (values: LoginFormValues): Promise<void> => {
    setServerError(null);
    try {
      const result = await postGatewayJson<{
        merchant: { businessName: string; status: string };
        tokens: { accessToken: string; refreshToken: string };
      }>('/auth/merchant/login', values);

      saveMerchantTokens(result.tokens);
      pushToast({
        title: km
          ? `បានចូលទៅកាន់ ${result.merchant.businessName}`
          : `Signed in to ${result.merchant.businessName}`,
        description: km
          ? `ស្ថានភាពគណនី៖ ${result.merchant.status}`
          : `Account state: ${result.merchant.status}`,
        variant: 'success',
      });
      router.push('/dashboard');
    } catch (err) {
      const msg =
        err instanceof GatewayApiClientError
          ? err.message
          : km
            ? 'មិនអាចតភ្ជាប់ទៅសេវាផ្ទៀងផ្ទាត់ SakuraPay បានទេ'
            : 'Unable to reach SakuraPay authentication service';
      setServerError(msg);
    }
  };

  return (
    <PageTransition>
      <GlassCard padding="lg" className="sakura-stagger space-y-6">
        <div className="space-y-1.5 text-center">
          <h1 className="bg-gradient-to-r from-[#7C3AED] via-[#9333EA] to-[#DB2777] bg-clip-text text-2xl font-bold tracking-tight text-transparent">
            {km ? 'ចូលគណនីអាជីវករ' : 'Sign in to Merchant Portal'}
          </h1>
          <p className="text-sm text-sakura-muted">
            {km
              ? 'គ្រប់គ្រងតំណភ្ជាប់ ABA API Key និងការផ្ញើ Webhook របស់អ្នក។'
              : 'Manage ABA payment links, API credentials, and webhook deliveries.'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={googleBusy}
          className="flex w-full items-center justify-center gap-3 rounded-2xl border border-sakura-primary/20 bg-white px-4 py-3 text-sm font-semibold text-sakura-text shadow-sm transition-all duration-300 hover:-translate-y-0.5 hover:border-sakura-primary/35 hover:bg-sakura-soft/60 disabled:opacity-70"
        >
          <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
            <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
            <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
            <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
          </svg>
          <span>
            {googleBusy
              ? km
                ? 'កំពុងភ្ជាប់ទៅ Google...'
                : 'Redirecting to Google...'
              : km
                ? 'ចូលដោយប្រើគណនី Google'
                : 'Continue with Google'}
          </span>
        </button>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-sakura-primary/12" />
          <span className="mx-3 shrink-0 text-[11px] font-medium text-sakura-muted">
            {km ? 'ឬចូលដោយប្រើអ៊ីមែល' : 'or sign in with email'}
          </span>
          <div className="flex-grow border-t border-sakura-primary/12" />
        </div>

        {serverError && (
          <div
            role="alert"
            className="rounded-2xl border border-sakura-danger/30 bg-sakura-danger/10 px-4 py-3 text-xs font-medium text-sakura-danger"
          >
            {serverError}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <FormField
            id="login-email"
            label={km ? 'អ៊ីមែលការងារ' : 'Work Email'}
            required
            error={errors.email?.message}
          >
            <Input
              id="login-email"
              type="email"
              autoComplete="email"
              placeholder="merchant@company.kh"
              hasError={Boolean(errors.email)}
              leadingIcon={<Mail className="h-4 w-4" aria-hidden="true" />}
              {...register('email')}
            />
          </FormField>

          <FormField
            id="login-password"
            label={km ? 'ពាក្យសម្ងាត់' : 'Password'}
            required
            error={errors.password?.message}
            optionalLabel={km ? 'ប្រកាន់អក្សរធំ/តូច' : 'Case-sensitive'}
          >
            <Input
              id="login-password"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••••••"
              hasError={Boolean(errors.password)}
              leadingIcon={<Lock className="h-4 w-4" aria-hidden="true" />}
              {...register('password')}
            />
          </FormField>

          <div className="flex items-center justify-end">
            <Link
              href="/forgot-password"
              className="text-xs font-medium text-sakura-primary hover:text-sakura-deep"
            >
              {km ? 'ភ្លេចពាក្យសម្ងាត់?' : 'Forgot password?'}
            </Link>
          </div>

          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={isSubmitting}
            className="w-full"
          >
            {km ? 'ចូលប្រព័ន្ធ' : 'Sign In'}
          </Button>
        </form>

        <p className="text-center text-xs text-sakura-muted">
          {km ? 'ទើបប្រើប្រាស់ SakuraPay មែនទេ?' : 'New to SakuraPay?'}{' '}
          <Link
            href="/register"
            className="font-semibold text-sakura-primary hover:text-sakura-deep"
          >
            {km ? 'ចុះឈ្មោះដោយគណនី Google' : 'Register with Google'}
          </Link>
        </p>
      </GlassCard>
    </PageTransition>
  );
}
