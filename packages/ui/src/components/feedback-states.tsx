'use client';

import { AlertOctagon, Inbox } from 'lucide-react';
import * as React from 'react';
import { cn } from '../lib/cn';
import { useSakuraLang } from '../lib/i18n';
import { Button } from './button';
import { GlassCard } from './cards';

export function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>): React.ReactElement {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'animate-pulse rounded-xl bg-sakura-lavender/70 motion-reduce:animate-none',
        className,
      )}
      {...props}
    />
  );
}

export function StatCardSkeleton(): React.ReactElement {
  return (
    <GlassCard padding="md" className="space-y-4">
      <div className="flex items-center justify-between">
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="h-9 w-9 rounded-2xl" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-3.5 w-20" />
      </div>
    </GlassCard>
  );
}

export interface EmptyStateProps {
  readonly icon?: React.ReactNode;
  readonly title: string;
  readonly description: string;
  readonly action?: React.ReactNode;
  readonly className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps): React.ReactElement {
  return (
    <GlassCard
      tint="soft"
      padding="lg"
      className={cn(
        'flex flex-col items-center justify-center text-center',
        className,
      )}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sakura-lavender text-sakura-primary shadow-soft">
        {icon ?? <Inbox className="h-6 w-6" aria-hidden="true" />}
      </div>
      <h3 className="mt-4 text-base font-semibold text-sakura-text">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm leading-relaxed text-sakura-muted">
        {description}
      </p>
      {action && <div className="mt-5">{action}</div>}
    </GlassCard>
  );
}

export interface ErrorStateProps {
  readonly title?: string;
  readonly description: string;
  readonly requestId?: string;
  readonly onRetry?: () => void;
  readonly className?: string;
}

export function ErrorState({
  title,
  description,
  requestId,
  onRetry,
  className,
}: ErrorStateProps): React.ReactElement {
  const { km } = useSakuraLang();
  const resolvedTitle = title ?? (km ? 'មិនអាចផ្ទុកទិន្នន័យបានទេ' : 'Unable to load data');
  return (
    <div
      role="alert"
      className={cn(
        'rounded-3xl border border-sakura-danger/25 bg-white/90 p-6 shadow-soft backdrop-blur-md',
        className,
      )}
    >
      <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-sakura-danger/10 text-sakura-danger">
            <AlertOctagon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-sakura-text">{resolvedTitle}</h3>
            <p className="mt-1 text-sm text-sakura-muted">{description}</p>
            {requestId && (
              <p className="mt-2 font-mono text-xs text-sakura-muted">
                {km ? 'លេខសម្គាល់សំណើ (Request ID):' : 'Request ID:'} {requestId}
              </p>
            )}
          </div>
        </div>
        {onRetry && (
          <Button variant="outline" size="sm" onClick={onRetry}>
            {km ? 'ព្យាយាមម្តងទៀត' : 'Try again'}
          </Button>
        )}
      </div>
    </div>
  );
}
