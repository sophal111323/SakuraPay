'use client';

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle,
} from 'lucide-react';
import * as React from 'react';
import { cn } from '../lib/cn';

export type ToastVariant = 'info' | 'success' | 'warning' | 'danger';

export interface ToastInput {
  readonly title: string;
  readonly description?: string;
  readonly variant?: ToastVariant;
  readonly durationMs?: number;
}

export interface ToastRecord extends ToastInput {
  readonly id: string;
}

interface ToastContextValue {
  readonly pushToast: (toast: ToastInput) => string;
  readonly dismissToast: (id: string) => void;
}

const ToastContext = React.createContext<ToastContextValue | null>(null);

const TOAST_STYLES: Record<
  ToastVariant,
  { border: string; icon: React.ReactNode }
> = {
  info: {
    border: 'border-sakura-primary/20',
    icon: <Info className="h-4 w-4 text-sakura-primary" aria-hidden="true" />,
  },
  success: {
    border: 'border-sakura-success/30',
    icon: (
      <CheckCircle2
        className="h-4 w-4 text-sakura-success"
        aria-hidden="true"
      />
    ),
  },
  warning: {
    border: 'border-sakura-warning/35',
    icon: (
      <AlertTriangle
        className="h-4 w-4 text-sakura-warning"
        aria-hidden="true"
      />
    ),
  },
  danger: {
    border: 'border-sakura-danger/35',
    icon: <XCircle className="h-4 w-4 text-sakura-danger" aria-hidden="true" />,
  },
};

export function ToastProvider({
  children,
}: {
  readonly children: React.ReactNode;
}): React.ReactElement {
  const [toasts, setToasts] = React.useState<ToastRecord[]>([]);
  const prefersReducedMotion = useReducedMotion();

  const dismissToast = React.useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = React.useCallback(
    (input: ToastInput): string => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const record: ToastRecord = {
        id,
        variant: 'info',
        durationMs: 4500,
        ...input,
      };
      setToasts((prev) => [...prev.slice(-4), record]);

      if (record.durationMs && record.durationMs > 0) {
        window.setTimeout(() => {
          dismissToast(id);
        }, record.durationMs);
      }

      return id;
    },
    [dismissToast],
  );

  const contextValue = React.useMemo(
    () => ({ pushToast, dismissToast }),
    [pushToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col gap-2.5 sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-full sm:max-w-sm"
      >
        <AnimatePresence>
          {toasts.map((toast) => {
            const style = TOAST_STYLES[toast.variant ?? 'info'];
            return (
              <motion.div
                key={toast.id}
                role={toast.variant === 'danger' ? 'alert' : 'status'}
                initial={
                  prefersReducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: 12, scale: 0.98 }
                }
                animate={
                  prefersReducedMotion
                    ? { opacity: 1 }
                    : { opacity: 1, y: 0, scale: 1 }
                }
                exit={
                  prefersReducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: 8, scale: 0.98 }
                }
                transition={{ duration: prefersReducedMotion ? 0 : 0.18 }}
                className={cn(
                  'pointer-events-auto flex items-start gap-3 rounded-2xl border bg-white/95 p-4 shadow-glass backdrop-blur-xl',
                  style.border,
                )}
              >
                <span className="mt-0.5 shrink-0">{style.icon}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-sakura-text">
                    {toast.title}
                  </p>
                  {toast.description && (
                    <p className="mt-0.5 text-xs leading-relaxed text-sakura-muted">
                      {toast.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  aria-label="Dismiss notification"
                  className="rounded-lg p-1 text-sakura-muted transition-colors hover:bg-sakura-soft hover:text-sakura-text"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = React.useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
