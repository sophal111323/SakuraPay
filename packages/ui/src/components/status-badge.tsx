'use client';

import * as React from 'react';
import { cn } from '../lib/cn';
import { type SakuraLang, useSakuraLang } from '../lib/i18n';

export type BadgeTone =
  | 'purple'
  | 'success'
  | 'warning'
  | 'danger'
  | 'neutral';

export interface StatusBadgeProps {
  readonly label: string;
  readonly tone?: BadgeTone;
  readonly showDot?: boolean;
  readonly className?: string;
}

const TONE_CLASSES: Record<BadgeTone, { badge: string; dot: string }> = {
  purple: {
    badge:
      'border-sakura-primary/20 bg-sakura-lavender/75 text-sakura-deep',
    dot: 'bg-sakura-primary',
  },
  success: {
    badge:
      'border-sakura-success/25 bg-sakura-success/10 text-sakura-success',
    dot: 'bg-sakura-success',
  },
  warning: {
    badge:
      'border-sakura-warning/30 bg-sakura-warning/12 text-[#B45309]',
    dot: 'bg-sakura-warning',
  },
  danger: {
    badge:
      'border-sakura-danger/25 bg-sakura-danger/10 text-sakura-danger',
    dot: 'bg-sakura-danger',
  },
  neutral: {
    badge: 'border-sakura-muted/20 bg-sakura-soft text-sakura-muted',
    dot: 'bg-sakura-muted',
  },
};

export function StatusBadge({
  label,
  tone = 'neutral',
  showDot = true,
  className,
}: StatusBadgeProps): React.ReactElement {
  const styles = TONE_CLASSES[tone];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium leading-5',
        styles.badge,
        className,
      )}
    >
      {showDot && (
        <span
          className={cn('h-1.5 w-1.5 rounded-full', styles.dot)}
          aria-hidden="true"
        />
      )}
      <span>{label}</span>
    </span>
  );
}

const PAYMENT_STATUS_META: Record<
  string,
  { label: string; kmLabel: string; tone: BadgeTone }
> = {
  CREATING: { label: 'Creating', kmLabel: 'កំពុងបង្កើត', tone: 'purple' },
  PENDING: { label: 'Pending', kmLabel: 'កំពុងរង់ចាំ', tone: 'purple' },
  PAID: { label: 'Paid', kmLabel: 'បានបង់ប្រាក់', tone: 'success' },
  FAILED: { label: 'Failed', kmLabel: 'បរាជ័យ', tone: 'danger' },
  EXPIRED: { label: 'Expired', kmLabel: 'ផុតកំណត់', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', kmLabel: 'បានបោះបង់', tone: 'neutral' },
  REVIEW_REQUIRED: { label: 'Review Required', kmLabel: 'ត្រូវការត្រួតពិនិត្យ', tone: 'warning' },
  UNKNOWN: { label: 'Unknown', kmLabel: 'មិនទាន់ផ្ទៀងផ្ទាត់', tone: 'warning' },
};

export function PaymentStatusBadge({
  status,
  lang,
  className,
}: {
  readonly status: string;
  readonly lang?: SakuraLang;
  readonly className?: string;
}): React.ReactElement {
  const { km: ctxKm } = useSakuraLang();
  const isKm = lang ? lang === 'km' : ctxKm;
  const meta = PAYMENT_STATUS_META[status] ?? {
    label: status,
    kmLabel: status,
    tone: 'neutral' as const,
  };
  return (
    <StatusBadge
      label={isKm ? meta.kmLabel : meta.label}
      tone={meta.tone}
      className={className}
    />
  );
}

const MERCHANT_STATUS_META: Record<
  string,
  { label: string; kmLabel: string; tone: BadgeTone }
> = {
  PENDING: { label: 'Pending Review', kmLabel: 'រង់ចាំអនុម័ត', tone: 'warning' },
  ACTIVE: { label: 'Active', kmLabel: 'សកម្ម', tone: 'success' },
  SUSPENDED: { label: 'Suspended', kmLabel: 'ត្រូវបានផ្អាក', tone: 'danger' },
  REJECTED: { label: 'Rejected', kmLabel: 'ត្រូវបានបដិសេធ', tone: 'neutral' },
};

export function MerchantStatusBadge({
  status,
  lang,
  className,
}: {
  readonly status: string;
  readonly lang?: SakuraLang;
  readonly className?: string;
}): React.ReactElement {
  const { km: ctxKm } = useSakuraLang();
  const isKm = lang ? lang === 'km' : ctxKm;
  const meta = MERCHANT_STATUS_META[status] ?? {
    label: status,
    kmLabel: status,
    tone: 'neutral' as const,
  };
  return (
    <StatusBadge
      label={isKm ? meta.kmLabel : meta.label}
      tone={meta.tone}
      className={className}
    />
  );
}

export function EnvironmentBadge({
  environment,
  lang,
  className,
}: {
  readonly environment: 'LIVE' | 'TEST';
  readonly lang?: SakuraLang;
  readonly className?: string;
}): React.ReactElement {
  const { km: ctxKm } = useSakuraLang();
  const isKm = lang ? lang === 'km' : ctxKm;
  return environment === 'LIVE' ? (
    <StatusBadge label={isKm ? 'ផ្ទាល់ (Live)' : 'Live'} tone="success" className={className} />
  ) : (
    <StatusBadge label={isKm ? 'សាកល្បង (Test)' : 'Test Mode'} tone="purple" className={className} />
  );
}
