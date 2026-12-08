import * as React from 'react';
import { cn } from '../lib/cn';

export interface GlassCardProps extends React.HTMLAttributes<HTMLDivElement> {
  readonly interactive?: boolean;
  readonly padding?: 'none' | 'sm' | 'md' | 'lg';
  readonly tint?: 'white' | 'soft' | 'lavender';
}

const PADDING_MAP = {
  none: 'p-0',
  sm: 'p-3.5 sm:p-4',
  md: 'p-4 sm:p-6',
  lg: 'p-5 sm:p-6 lg:p-8',
} as const;

const TINT_MAP = {
  white: 'bg-white/80 ring-1 ring-inset ring-white/90',
  soft: 'bg-gradient-to-br from-white/92 via-white/84 to-sakura-soft/80 ring-1 ring-inset ring-white/85',
  lavender:
    'bg-gradient-to-br from-sakura-lavender/65 via-white/86 to-sakura-soft/75 ring-1 ring-inset ring-white/85',
} as const;

export const GlassCard = React.forwardRef<HTMLDivElement, GlassCardProps>(
  (
    {
      className,
      interactive = false,
      padding = 'md',
      tint = 'white',
      children,
      ...props
    },
    ref,
  ) => {
    return (
      <div
        ref={ref}
        className={cn(
          'rounded-3xl border border-sakura-primary/12 shadow-glass backdrop-blur-xl',
          PADDING_MAP[padding],
          TINT_MAP[tint],
          interactive &&
            'transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:border-sakura-primary/25 hover:shadow-glass-hover motion-reduce:transition-none motion-reduce:hover:translate-y-0',
          className,
        )}
        {...props}
      >
        {children}
      </div>
    );
  },
);

GlassCard.displayName = 'GlassCard';

export interface StatCardProps {
  readonly label: string;
  readonly value: string;
  readonly subtitle?: string;
  readonly trend?: {
    readonly value: string;
    readonly direction: 'up' | 'down' | 'neutral';
  };
  readonly icon?: React.ReactNode;
  readonly className?: string;
}

export function StatCard({
  label,
  value,
  subtitle,
  trend,
  icon,
  className,
}: StatCardProps): React.ReactElement {
  const trendColor =
    trend?.direction === 'up'
      ? 'bg-sakura-success/10 text-sakura-success'
      : trend?.direction === 'down'
        ? 'bg-sakura-danger/10 text-sakura-danger'
        : 'bg-sakura-lavender text-sakura-deep';

  return (
    <GlassCard interactive padding="md" className={cn('flex flex-col justify-between gap-4', className)}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-semibold uppercase tracking-wider text-sakura-muted">
          {label}
        </span>
        {icon && (
          <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-sakura-soft text-sakura-primary ring-1 ring-sakura-primary/10">
            {icon}
          </span>
        )}
      </div>
      <div>
        <p className="text-2xl font-semibold tracking-tight text-sakura-text sm:text-3xl">
          {value}
        </p>
        {(trend || subtitle) && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {trend && (
              <span
                className={cn(
                  'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold',
                  trendColor,
                )}
              >
                {trend.value}
              </span>
            )}
            {subtitle && (
              <span className="text-xs text-sakura-muted">{subtitle}</span>
            )}
          </div>
        )}
      </div>
    </GlassCard>
  );
}

export interface BentoGridProps extends React.HTMLAttributes<HTMLDivElement> {
  readonly children: React.ReactNode;
}

export function BentoGrid({
  className,
  children,
  ...props
}: BentoGridProps): React.ReactElement {
  return (
    <div
      className={cn(
        'sakura-stagger-grid grid grid-cols-1 gap-4 md:grid-cols-6 xl:grid-cols-12',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export type BentoColSpan = 3 | 4 | 5 | 6 | 7 | 8 | 12;

const BENTO_SPAN_CLASSES: Record<BentoColSpan, string> = {
  3: 'md:col-span-3 xl:col-span-3',
  4: 'md:col-span-3 xl:col-span-4',
  5: 'md:col-span-6 xl:col-span-5',
  6: 'md:col-span-6 xl:col-span-6',
  7: 'md:col-span-6 xl:col-span-7',
  8: 'md:col-span-6 xl:col-span-8',
  12: 'md:col-span-6 xl:col-span-12',
};

export interface BentoCardProps {
  readonly title: string;
  readonly description?: string;
  readonly eyebrow?: string;
  readonly icon?: React.ReactNode;
  readonly action?: React.ReactNode;
  readonly colSpan?: BentoColSpan;
  readonly tint?: 'white' | 'soft' | 'lavender';
  readonly interactive?: boolean;
  readonly className?: string;
  readonly children: React.ReactNode;
}

export function BentoCard({
  title,
  description,
  eyebrow,
  icon,
  action,
  colSpan = 4,
  tint = 'white',
  interactive = true,
  className,
  children,
}: BentoCardProps): React.ReactElement {
  return (
    <GlassCard
      tint={tint}
      interactive={interactive}
      padding="md"
      className={cn(
        'flex min-w-0 flex-col justify-between gap-4 sm:gap-5',
        BENTO_SPAN_CLASSES[colSpan],
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {icon && (
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-sakura-lavender/80 text-sakura-deep">
              {icon}
            </span>
          )}
          <div className="min-w-0 flex-1">
            {eyebrow && (
              <p className="text-[11px] font-semibold uppercase tracking-wider text-sakura-primary">
                {eyebrow}
              </p>
            )}
            <h3 className="text-base font-semibold tracking-tight text-sakura-text">
              {title}
            </h3>
            {description && (
              <p className="mt-0.5 text-xs leading-relaxed text-sakura-muted">
                {description}
              </p>
            )}
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </GlassCard>
  );
}
