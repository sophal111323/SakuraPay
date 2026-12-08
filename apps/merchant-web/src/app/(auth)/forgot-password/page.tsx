'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  Button,
  FormField,
  GlassCard,
  Input,
  PageTransition,
  useSakuraLang,
} from '@sakurapay/ui';
import { CheckCircle2, Mail } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { postGatewayJson } from '../../../lib/auth-api';

const forgotSchema = z.object({
  email: z.string().email('សូមបញ្ចូលអ៊ីមែលឱ្យបានត្រឹមត្រូវ'),
});

type ForgotValues = z.infer<typeof forgotSchema>;

export default function ForgotPasswordPage(): React.ReactElement {
  const { km } = useSakuraLang();
  const [submitted, setSubmitted] = React.useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotValues>({
    resolver: zodResolver(forgotSchema),
    defaultValues: { email: '' },
  });

  const onSubmit = async (values: ForgotValues): Promise<void> => {
    await postGatewayJson('/auth/merchant/forgot-password', values).catch(
      () => undefined,
    );
    setSubmitted(true);
  };

  return (
    <PageTransition>
      <GlassCard padding="lg" className="sakura-stagger space-y-6">
        {submitted ? (
          <div className="space-y-4 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-sakura-success/10 text-sakura-success">
              <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="text-xl font-semibold text-sakura-text">
              {km ? 'សូមពិនិត្យប្រអប់សាររបស់អ្នក' : 'Check your inbox'}
            </h1>
            <p className="text-sm leading-relaxed text-sakura-muted">
              {km
                ? 'ប្រសិនបើមានគណនីអាជីវករត្រូវគ្នានឹងអ៊ីមែលនោះ តំណភ្ជាប់កំណត់ពាក្យសម្ងាត់ថ្មីរយៈពេល ១៥ នាទីត្រូវបានបង្កើតហើយ។'
                : 'If an active merchant account matches that email address, a single-use 15-minute reset link has been generated.'}
            </p>
            <Link href="/login" className="block pt-2">
              <Button variant="secondary" className="w-full">
                {km ? 'ត្រឡប់ទៅការចូលគណនី' : 'Return to Sign In'}
              </Button>
            </Link>
          </div>
        ) : (
          <>
            <div className="space-y-1.5 text-center">
              <h1 className="text-2xl font-semibold tracking-tight text-sakura-text">
                {km ? 'កំណត់ពាក្យសម្ងាត់ឡើងវិញ' : 'Reset Password'}
              </h1>
              <p className="text-sm text-sakura-muted">
                {km
                  ? 'បញ្ចូលអ៊ីមែលការងាររបស់អ្នក ដើម្បីទទួលសិទ្ធិកំណត់ពាក្យសម្ងាត់ថ្មី។'
                  : 'Enter your work email to receive a single-use recovery token.'}
              </p>
            </div>

            <form
              onSubmit={handleSubmit(onSubmit)}
              className="space-y-4"
              noValidate
            >
              <FormField
                id="forgot-email"
                label={km ? 'អ៊ីមែលការងារ' : 'Work Email'}
                required
                error={errors.email?.message}
              >
                <Input
                  id="forgot-email"
                  type="email"
                  placeholder="merchant@company.kh"
                  hasError={Boolean(errors.email)}
                  leadingIcon={<Mail className="h-4 w-4" aria-hidden="true" />}
                  {...register('email')}
                />
              </FormField>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                isLoading={isSubmitting}
                className="w-full"
              >
                {km ? 'ផ្ញើការណែនាំកំណត់ពាក្យសម្ងាត់' : 'Send Reset Instructions'}
              </Button>
            </form>

            <p className="text-center text-xs text-sakura-muted">
              {km ? 'ចងចាំពាក្យសម្ងាត់ហើយមែនទេ?' : 'Remembered your password?'}{' '}
              <Link
                href="/login"
                className="font-semibold text-sakura-primary hover:text-sakura-deep"
              >
                {km ? 'ត្រឡប់ទៅចូលគណនី' : 'Back to sign in'}
              </Link>
            </p>
          </>
        )}
      </GlassCard>
    </PageTransition>
  );
}
