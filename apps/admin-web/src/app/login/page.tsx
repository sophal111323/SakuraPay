'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { ApiResponseEnvelope } from '@sakurapay/shared';
import {
  Button,
  FormField,
  GlassCard,
  Input,
  PageTransition,
  SakuraBrandMark,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import { Globe, Lock, Mail, ShieldAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { saveAdminTokens } from '../../lib/admin-client';

const adminLoginSchema = z.object({
  email: z.string().email('សូមបញ្ចូលអ៊ីមែលអ្នកគ្រប់គ្រងឱ្យបានត្រឹមត្រូវ'),
  password: z.string().min(1, 'សូមបញ្ចូលពាក្យសម្ងាត់'),
});

type AdminLoginValues = z.infer<typeof adminLoginSchema>;

export default function AdminLoginPage(): React.ReactElement {
  const router = useRouter();
  const { pushToast } = useToast();
  const { km, toggleLang } = useSakuraLang();
  const [errorText, setErrorText] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<AdminLoginValues>({
    resolver: zodResolver(adminLoginSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = async (values: AdminLoginValues): Promise<void> => {
    setErrorText(null);
    try {
      const apiBase =
        process.env['NEXT_PUBLIC_API_BASE_URL'] ??
        'http://localhost:4000/api/v1';
      const res = await fetch(`${apiBase}/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });

      const body = (await res.json()) as ApiResponseEnvelope<{
        admin: { fullName: string; role: string };
        tokens: { accessToken: string; refreshToken: string };
      }>;

      if (!res.ok || !body.success) {
        setErrorText(
          !body.success
            ? body.error.message
            : km
              ? 'ការផ្ទៀងផ្ទាត់សិទ្ធិ Admin បរាជ័យ'
              : 'Admin authentication failed',
        );
        return;
      }

      saveAdminTokens(body.data.tokens);
      pushToast({
        title: km
          ? `បានចូលក្នុងនាម ${body.data.admin.role}`
          : `Authenticated as ${body.data.admin.role}`,
        description: km
          ? 'រាល់សកម្មភាពគ្រប់គ្រងត្រូវបានកត់ត្រាក្នុង AuditLog។'
          : 'All administrative actions are recorded in AuditLog.',
        variant: 'info',
      });
      router.push('/');
    } catch {
      setErrorText(
        km
          ? 'មិនអាចតភ្ជាប់ទៅសេវាគ្រប់គ្រង SakuraPay បានទេ'
          : 'Unable to reach SakuraPay administration service',
      );
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-sakura-bg bg-sakura-ambient px-4 py-8 sm:py-12">
      <div className="mb-6 flex flex-wrap items-center justify-center gap-3 sm:mb-8 sm:gap-4">
        <SakuraBrandMark
          subtitle={km ? 'ការគ្រប់គ្រងប្រព័ន្ធ' : 'Platform Administration'}
          badgeText="ADMIN"
        />
        <button
          type="button"
          onClick={toggleLang}
          className="inline-flex items-center gap-1 rounded-full border border-sakura-primary/15 bg-white/80 px-2.5 py-1 text-xs font-semibold text-sakura-deep backdrop-blur-md hover:bg-sakura-soft"
        >
          <Globe className="h-3.5 w-3.5 text-sakura-primary" aria-hidden="true" />
          <span>{km ? 'ខ្មែរ' : 'EN'}</span>
        </button>
      </div>

      <PageTransition className="w-full max-w-md">
        <GlassCard padding="lg" className="sakura-stagger space-y-6 border-sakura-deep/20">
          <div className="space-y-1.5 text-center">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sakura-lavender px-3 py-1 text-xs font-semibold text-sakura-deep">
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{km ? 'ប្រព័ន្ធគ្រប់គ្រងដាច់ដោយឡែក' : 'Isolated Governance Realm'}</span>
            </span>
            <h1 className="bg-gradient-to-r from-[#7C3AED] via-[#9333EA] to-[#DB2777] bg-clip-text pt-2 text-2xl font-semibold tracking-tight text-transparent">
              {km ? 'ចូលប្រព័ន្ធអ្នកគ្រប់គ្រង (Admin)' : 'Administrator Sign In'}
            </h1>
            <p className="text-xs text-sakura-muted">
              {km
                ? 'Token របស់អាជីវករត្រូវបានបដិសេធដោយស្វ័យប្រវត្តិនៅលើផ្ទាំងនេះ។'
                : 'Merchant tokens are cryptographically rejected on this console.'}
            </p>
          </div>

          {errorText && (
            <div
              role="alert"
              className="rounded-2xl border border-sakura-danger/30 bg-sakura-danger/10 px-4 py-3 text-xs font-medium text-sakura-danger"
            >
              {errorText}
            </div>
          )}

          <form
            onSubmit={handleSubmit(onSubmit)}
            className="space-y-4"
            noValidate
          >
            <FormField
              id="admin-email"
              label={km ? 'អ៊ីមែលអ្នកគ្រប់គ្រង' : 'Administrator Email'}
              required
              error={errors.email?.message}
            >
              <Input
                id="admin-email"
                type="email"
                autoComplete="email"
                placeholder="compliance@sakurapay.kh"
                hasError={Boolean(errors.email)}
                leadingIcon={<Mail className="h-4 w-4" aria-hidden="true" />}
                {...register('email')}
              />
            </FormField>

            <FormField
              id="admin-password"
              label={km ? 'ពាក្យសម្ងាត់' : 'Password'}
              required
              error={errors.password?.message}
            >
              <Input
                id="admin-password"
                type="password"
                autoComplete="current-password"
                placeholder="••••••••••••"
                hasError={Boolean(errors.password)}
                leadingIcon={<Lock className="h-4 w-4" aria-hidden="true" />}
                {...register('password')}
              />
            </FormField>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={isSubmitting}
              className="w-full"
            >
              {km ? 'ចូលគណនីអ្នកគ្រប់គ្រង' : 'Authenticate Admin Session'}
            </Button>
          </form>
        </GlassCard>
      </PageTransition>
    </div>
  );
}
