'use client';

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import * as React from 'react';
import { cn } from '../lib/cn';

export interface DropdownMenuItem {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly icon?: React.ReactNode;
  readonly variant?: 'default' | 'danger';
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

export interface DropdownMenuProps {
  readonly trigger: React.ReactNode;
  readonly items: readonly DropdownMenuItem[];
  readonly align?: 'left' | 'right';
  readonly header?: React.ReactNode;
  readonly className?: string;
}

export function DropdownMenu({
  trigger,
  items,
  align = 'right',
  header,
  className,
}: DropdownMenuProps): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const prefersReducedMotion = useReducedMotion();

  React.useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent): void => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className={cn('relative inline-block', className)}>
      <div
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((prev) => !prev);
          }
        }}
        role="button"
        tabIndex={0}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {trigger}
      </div>

      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            initial={
              prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }
            }
            animate={
              prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }
            }
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.14 }}
            className={cn(
              'absolute z-40 mt-2 min-w-[220px] rounded-2xl border border-sakura-primary/15 bg-white/95 p-1.5 shadow-glass backdrop-blur-xl',
              align === 'right' ? 'right-0' : 'left-0',
            )}
          >
            {header && (
              <div className="mb-1 border-b border-sakura-primary/10 px-3 py-2">
                {header}
              </div>
            )}
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  item.onSelect();
                  setOpen(false);
                }}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors',
                  'disabled:pointer-events-none disabled:opacity-50',
                  item.variant === 'danger'
                    ? 'text-sakura-danger hover:bg-sakura-danger/10'
                    : 'text-sakura-text hover:bg-sakura-soft',
                )}
              >
                {item.icon && (
                  <span className="shrink-0 opacity-80">{item.icon}</span>
                )}
                <span className="flex flex-col">
                  <span className="font-medium leading-tight">
                    {item.label}
                  </span>
                  {item.description && (
                    <span className="text-xs text-sakura-muted">
                      {item.description}
                    </span>
                  )}
                </span>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
