'use client';

import { AlertCircle, ChevronDown } from 'lucide-react';
import * as React from 'react';
import { cn } from '../lib/cn';

export interface FormFieldProps {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly error?: string;
  readonly required?: boolean;
  readonly optionalLabel?: string;
  readonly className?: string;
  readonly children: React.ReactNode;
}

export function FormField({
  id,
  label,
  hint,
  error,
  required,
  optionalLabel,
  className,
  children,
}: FormFieldProps): React.ReactElement {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="text-sm font-medium leading-none text-sakura-text"
        >
          {label}
          {required && (
            <span className="ml-1 text-sakura-danger" aria-hidden="true">
              *
            </span>
          )}
        </label>
        {optionalLabel && (
          <span className="text-xs text-sakura-muted">{optionalLabel}</span>
        )}
      </div>
      {children}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="flex items-center gap-1.5 text-xs font-medium text-sakura-danger"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p id={hintId} className="text-xs text-sakura-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  readonly hasError?: boolean;
  readonly leadingIcon?: React.ReactNode;
  readonly trailingElement?: React.ReactNode;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    { className, hasError = false, leadingIcon, trailingElement, ...props },
    ref,
  ) => {
    return (
      <div className="relative flex items-center">
        {leadingIcon && (
          <span className="pointer-events-none absolute left-3.5 text-sakura-muted">
            {leadingIcon}
          </span>
        )}
        <input
          ref={ref}
          aria-invalid={hasError || undefined}
          className={cn(
            'flex h-10 w-full rounded-xl border bg-white/85 px-3.5 py-2 text-sm text-sakura-text backdrop-blur-sm transition-colors',
            'placeholder:text-sakura-muted/75',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-0',
            'disabled:cursor-not-allowed disabled:bg-sakura-soft/60 disabled:opacity-65',
            hasError
              ? 'border-sakura-danger/60 focus-visible:border-sakura-danger focus-visible:ring-sakura-danger/20'
              : 'border-sakura-primary/15 hover:border-sakura-primary/30 focus-visible:border-sakura-primary focus-visible:ring-sakura-primary/20',
            leadingIcon ? 'pl-10' : undefined,
            trailingElement ? 'pr-10' : undefined,
            className,
          )}
          {...props}
        />
        {trailingElement && (
          <span className="absolute right-3 flex items-center text-sakura-muted">
            {trailingElement}
          </span>
        )}
      </div>
    );
  },
);

Input.displayName = 'Input';

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  readonly hasError?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, hasError = false, ...props }, ref) => {
    return (
      <textarea
        ref={ref}
        aria-invalid={hasError || undefined}
        className={cn(
          'flex min-h-[96px] w-full rounded-xl border bg-white/85 px-3.5 py-2.5 text-sm text-sakura-text backdrop-blur-sm transition-colors',
          'placeholder:text-sakura-muted/75',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-0',
          'disabled:cursor-not-allowed disabled:bg-sakura-soft/60 disabled:opacity-65',
          hasError
            ? 'border-sakura-danger/60 focus-visible:border-sakura-danger focus-visible:ring-sakura-danger/20'
            : 'border-sakura-primary/15 hover:border-sakura-primary/30 focus-visible:border-sakura-primary focus-visible:ring-sakura-primary/20',
          className,
        )}
        {...props}
      />
    );
  },
);

Textarea.displayName = 'Textarea';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

export interface SelectProps
  extends React.SelectHTMLAttributes<HTMLSelectElement> {
  readonly options: readonly SelectOption[];
  readonly placeholder?: string;
  readonly hasError?: boolean;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  (
    { className, options, placeholder, hasError = false, ...props },
    ref,
  ) => {
    return (
      <div className="relative flex items-center">
        <select
          ref={ref}
          aria-invalid={hasError || undefined}
          className={cn(
            'flex h-10 w-full appearance-none rounded-xl border bg-white/85 pl-3.5 pr-9 py-2 text-sm text-sakura-text backdrop-blur-sm transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-0',
            'disabled:cursor-not-allowed disabled:bg-sakura-soft/60 disabled:opacity-65',
            hasError
              ? 'border-sakura-danger/60 focus-visible:border-sakura-danger focus-visible:ring-sakura-danger/20'
              : 'border-sakura-primary/15 hover:border-sakura-primary/30 focus-visible:border-sakura-primary focus-visible:ring-sakura-primary/20',
            className,
          )}
          {...props}
        >
          {placeholder && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {options.map((opt) => (
            <option key={opt.value} value={opt.value} disabled={opt.disabled}>
              {opt.label}
            </option>
          ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-3 h-4 w-4 text-sakura-muted"
          aria-hidden="true"
        />
      </div>
    );
  },
);

Select.displayName = 'Select';
