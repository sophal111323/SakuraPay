'use client';

import { Loader2 } from 'lucide-react';
import * as React from 'react';
import { cn } from '../lib/cn';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'glass'
  | 'outline'
  | 'ghost'
  | 'danger';

export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly isLoading?: boolean;
  readonly leftIcon?: React.ReactNode;
  readonly rightIcon?: React.ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-sakura-pill text-white shadow-soft hover:opacity-95 focus-visible:ring-sakura-primary/40',
  secondary:
    'bg-sakura-lavender text-sakura-deep hover:bg-sakura-lavender/80 focus-visible:ring-sakura-primary/30',
  glass:
    'border border-sakura-primary/15 bg-white/75 text-sakura-text backdrop-blur-md shadow-soft hover:bg-white/95 hover:border-sakura-primary/25 focus-visible:ring-sakura-primary/30',
  outline:
    'border border-sakura-primary/20 bg-transparent text-sakura-text hover:bg-sakura-soft focus-visible:ring-sakura-primary/30',
  ghost:
    'bg-transparent text-sakura-muted hover:bg-sakura-soft hover:text-sakura-text focus-visible:ring-sakura-primary/25',
  danger:
    'bg-sakura-danger text-white shadow-soft hover:bg-sakura-danger/90 focus-visible:ring-sakura-danger/40',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 rounded-xl px-3.5 text-xs font-medium gap-1.5',
  md: 'h-10 rounded-xl px-4 text-sm font-medium gap-2',
  lg: 'h-12 rounded-2xl px-6 text-sm font-semibold gap-2.5',
  icon: 'h-10 w-10 rounded-xl p-0 justify-center',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'primary',
      size = 'md',
      isLoading = false,
      disabled,
      leftIcon,
      rightIcon,
      children,
      type = 'button',
      ...props
    },
    ref,
  ) => {
    const isDisabled = disabled || isLoading;

    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={isLoading || undefined}
        className={cn(
          'inline-flex items-center justify-center whitespace-nowrap transition-all duration-150 ease-out',
          'active:scale-[0.985] motion-reduce:transition-none motion-reduce:active:scale-100',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-sakura-bg',
          'disabled:pointer-events-none disabled:opacity-55',
          VARIANT_CLASSES[variant],
          SIZE_CLASSES[size],
          className,
        )}
        {...props}
      >
        {isLoading ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          leftIcon
        )}
        {children}
        {!isLoading && rightIcon}
      </button>
    );
  },
);

Button.displayName = 'Button';
