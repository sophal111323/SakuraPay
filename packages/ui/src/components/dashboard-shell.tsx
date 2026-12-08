'use client';

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Bell, Globe, Menu, Search, Sparkles, X } from 'lucide-react';
import * as React from 'react';
import { cn } from '../lib/cn';
import { useSakuraLang } from '../lib/i18n';
import { DropdownMenu, type DropdownMenuItem } from './dropdown';

export interface NavItemConfig {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  readonly icon: React.ReactNode;
  readonly badge?: string;
}

export interface NavSectionConfig {
  readonly title?: string;
  readonly items: readonly NavItemConfig[];
}

export function SakuraBrandMark({
  subtitle,
  badgeText,
}: {
  readonly subtitle?: string;
  readonly badgeText?: string;
}): React.ReactElement {
  const { km } = useSakuraLang();
  const resolvedSubtitle =
    subtitle ?? (km ? 'ប្រព័ន្ធទូទាត់ប្រាក់' : 'Payment Gateway');
  return (
    <div className="flex items-center gap-3">
      <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-sakura-pill text-white shadow-soft">
        <Sparkles className="h-5 w-5" aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-base font-bold tracking-tight text-sakura-text">
            SakuraPay
          </span>
          {badgeText && (
            <span className="rounded-md bg-sakura-lavender px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sakura-deep">
              {badgeText}
            </span>
          )}
        </div>
        <p className="truncate text-xs text-sakura-muted">{resolvedSubtitle}</p>
      </div>
    </div>
  );
}

export interface SidebarProps {
  readonly sections: readonly NavSectionConfig[];
  readonly activeHref: string;
  readonly brandSubtitle?: string;
  readonly brandBadge?: string;
  readonly footerSlot?: React.ReactNode;
  readonly renderLink?: (
    item: NavItemConfig,
    children: React.ReactNode,
    className: string,
  ) => React.ReactNode;
}

function SidebarContent({
  sections,
  activeHref,
  brandSubtitle,
  brandBadge,
  footerSlot,
  renderLink,
  onNavigate,
}: SidebarProps & { readonly onNavigate?: () => void }): React.ReactElement {
  return (
    <div className="flex h-full flex-col justify-between px-4 py-6">
      <div className="space-y-7">
        <div className="px-2">
          <SakuraBrandMark subtitle={brandSubtitle} badgeText={brandBadge} />
        </div>

        <nav aria-label="Sidebar navigation" className="space-y-6">
          {sections.map((section, idx) => (
            <div key={section.title ?? `sec-${idx}`} className="space-y-1">
              {section.title && (
                <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-sakura-muted">
                  {section.title}
                </p>
              )}
              {section.items.map((item) => {
                const isActive =
                  activeHref === item.href ||
                  (item.href !== '/' &&
                    item.href !== '/dashboard' &&
                    activeHref.startsWith(`${item.href}/`));

                const itemClasses = cn(
                  'group flex items-center justify-between rounded-2xl px-3 py-2.5 text-sm font-medium transition-all duration-150 motion-reduce:transition-none',
                  isActive
                    ? 'bg-sakura-pill text-white shadow-soft'
                    : 'text-sakura-muted hover:bg-sakura-soft hover:text-sakura-text',
                );

                const inner = (
                  <>
                    <span className="flex items-center gap-3">
                      <span
                        className={cn(
                          'shrink-0',
                          isActive
                            ? 'text-white'
                            : 'text-sakura-muted group-hover:text-sakura-primary',
                        )}
                      >
                        {item.icon}
                      </span>
                      <span>{item.label}</span>
                    </span>
                    {item.badge && (
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[11px] font-semibold',
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-sakura-lavender text-sakura-deep',
                        )}
                      >
                        {item.badge}
                      </span>
                    )}
                  </>
                );

                if (renderLink) {
                  return (
                    <div key={item.id} onClick={onNavigate}>
                      {renderLink(item, inner, itemClasses)}
                    </div>
                  );
                }

                return (
                  <a
                    key={item.id}
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={isActive ? 'page' : undefined}
                    className={itemClasses}
                  >
                    {inner}
                  </a>
                );
              })}
            </div>
          ))}
        </nav>
      </div>

      {footerSlot && (
        <div className="mt-6 border-t border-sakura-primary/10 pt-4">
          {footerSlot}
        </div>
      )}
    </div>
  );
}

export interface DashboardShellProps extends SidebarProps {
  readonly pageTitle: string;
  readonly pageSubtitle?: string;
  readonly environment?: 'LIVE' | 'TEST';
  readonly onEnvironmentChange?: (env: 'LIVE' | 'TEST') => void;
  readonly searchPlaceholder?: string;
  readonly onSearchChange?: (query: string) => void;
  readonly unreadNotifications?: number;
  readonly userDisplayName: string;
  readonly userRoleLabel: string;
  readonly userMenuItems?: readonly DropdownMenuItem[];
  readonly headerActions?: React.ReactNode;
  readonly children: React.ReactNode;
}

export function DashboardShell({
  sections,
  activeHref,
  brandSubtitle,
  brandBadge,
  footerSlot,
  renderLink,
  pageTitle,
  pageSubtitle,
  environment,
  onEnvironmentChange,
  searchPlaceholder,
  onSearchChange,
  unreadNotifications = 0,
  userDisplayName,
  userRoleLabel,
  userMenuItems = [],
  headerActions,
  children,
}: DashboardShellProps): React.ReactElement {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const prefersReducedMotion = useReducedMotion();
  const { km, toggleLang } = useSakuraLang();
  const resolvedSearchPlaceholder =
    searchPlaceholder ??
    (km
      ? 'ស្វែងរកការទូទាត់ លេខយោង API Key...'
      : 'Search payments, references, keys...');

  const initials = userDisplayName
    .split(' ')
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <div className="min-h-screen bg-sakura-bg bg-sakura-ambient text-sakura-text">
      {/* Desktop Glass Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-68 border-r border-sakura-primary/12 bg-white/78 backdrop-blur-xl lg:block lg:w-64">
        <SidebarContent
          sections={sections}
          activeHref={activeHref}
          brandSubtitle={brandSubtitle}
          brandBadge={brandBadge}
          footerSlot={footerSlot}
          renderLink={renderLink}
        />
      </aside>

      {/* Mobile Drawer Sidebar */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.16 }}
              onClick={() => setMobileOpen(false)}
              className="fixed inset-0 bg-sakura-text/30 backdrop-blur-sm"
            />
            <motion.aside
              initial={prefersReducedMotion ? { opacity: 0 } : { x: -260 }}
              animate={prefersReducedMotion ? { opacity: 1 } : { x: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { x: -260 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.2, ease: 'easeOut' }}
              className="relative z-10 h-full w-72 max-w-[85vw] border-r border-sakura-primary/15 bg-white/95 shadow-modal backdrop-blur-xl"
            >
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label={km ? 'បិទម៉ឺនុយរុករក' : 'Close navigation menu'}
                className="absolute right-3 top-5 rounded-xl p-2 text-sakura-muted hover:bg-sakura-soft hover:text-sakura-text"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
              <SidebarContent
                sections={sections}
                activeHref={activeHref}
                brandSubtitle={brandSubtitle}
                brandBadge={brandBadge}
                footerSlot={footerSlot}
                renderLink={renderLink}
                onNavigate={() => setMobileOpen(false)}
              />
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <div className="flex min-h-screen flex-col lg:pl-64">
        <header className="sticky top-0 z-20 border-b border-sakura-primary/10 bg-white/75 backdrop-blur-xl">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-3 sm:gap-3 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-2 sm:flex-1 sm:gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label={km ? 'បើកម៉ឺនុយរុករក' : 'Open navigation menu'}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sakura-primary/15 bg-white/80 text-sakura-text sm:h-10 sm:w-10 lg:hidden"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>

              <div className="relative hidden max-w-md flex-1 sm:block">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-sakura-muted"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label={resolvedSearchPlaceholder}
                  placeholder={resolvedSearchPlaceholder}
                  onChange={(e) => onSearchChange?.(e.target.value)}
                  className="h-9 w-full rounded-xl border border-sakura-primary/12 bg-sakura-soft/55 pl-9 pr-3.5 text-xs text-sakura-text placeholder:text-sakura-muted focus:border-sakura-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-sakura-primary/15"
                />
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5 lg:gap-3">
              <button
                type="button"
                onClick={toggleLang}
                aria-label={km ? 'ប្តូរទៅភាសាអង់គ្លេស' : 'Switch to Khmer'}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-sakura-primary/15 bg-white/85 px-2 text-xs font-semibold text-sakura-deep shadow-sm transition-colors hover:bg-sakura-soft sm:h-9 sm:gap-1.5 sm:px-2.5"
              >
                <Globe className="h-3.5 w-3.5 shrink-0 text-sakura-primary" aria-hidden="true" />
                <span>{km ? 'ខ្មែរ' : 'EN'}</span>
              </button>

              {environment && onEnvironmentChange && (
                <div
                  role="group"
                  aria-label={km ? 'ជ្រើសរើសបរិស្ថានប្រព័ន្ធ' : 'Gateway environment selector'}
                  className="inline-flex shrink-0 items-center rounded-xl border border-sakura-primary/15 bg-sakura-soft/80 p-0.5 text-[11px] font-semibold sm:text-xs"
                >
                  <button
                    type="button"
                    onClick={() => onEnvironmentChange('TEST')}
                    className={cn(
                      'whitespace-nowrap rounded-lg px-2 py-1 transition-colors sm:px-2.5',
                      environment === 'TEST'
                        ? 'bg-white text-sakura-deep shadow-sm'
                        : 'text-sakura-muted hover:text-sakura-text',
                    )}
                  >
                    {km ? 'សាកល្បង' : 'Test'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onEnvironmentChange('LIVE')}
                    className={cn(
                      'whitespace-nowrap rounded-lg px-2 py-1 transition-colors sm:px-2.5',
                      environment === 'LIVE'
                        ? 'bg-sakura-pill text-white shadow-sm'
                        : 'text-sakura-muted hover:text-sakura-text',
                    )}
                  >
                    {km ? 'ផ្ទាល់' : 'Live'}
                  </button>
                </div>
              )}

              <button
                type="button"
                aria-label={km ? 'ការជូនដំណឹង' : 'Notifications'}
                className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-sakura-primary/12 bg-white/80 text-sakura-muted transition-colors hover:bg-sakura-soft hover:text-sakura-text sm:h-9 sm:w-9"
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                {unreadNotifications > 0 && (
                  <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-sakura-primary ring-2 ring-white sm:right-2 sm:top-2" />
                )}
              </button>

              {userMenuItems.length > 0 ? (
                <DropdownMenu
                  align="right"
                  items={userMenuItems}
                  header={
                    <div>
                      <p className="text-xs font-semibold text-sakura-text">
                        {userDisplayName}
                      </p>
                      <p className="text-[11px] text-sakura-muted">
                        {userRoleLabel}
                      </p>
                    </div>
                  }
                  trigger={
                    <div className="flex shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-sakura-primary/12 bg-white/85 px-1.5 py-1 hover:border-sakura-primary/25 sm:gap-2.5 sm:px-2.5 sm:py-1.5">
                      <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-sakura-lavender text-[11px] font-bold text-sakura-deep sm:h-7 sm:w-7 sm:text-xs">
                        {initials || 'SP'}
                      </span>
                      <div className="hidden text-left md:block">
                        <p className="text-xs font-semibold leading-none text-sakura-text">
                          {userDisplayName}
                        </p>
                        <p className="mt-0.5 text-[11px] leading-none text-sakura-muted">
                          {userRoleLabel}
                        </p>
                      </div>
                    </div>
                  }
                />
              ) : (
                <div className="flex shrink-0 items-center gap-2 rounded-xl border border-sakura-primary/12 bg-white/85 px-1.5 py-1 sm:gap-2.5 sm:px-2.5 sm:py-1.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-sakura-lavender text-[11px] font-bold text-sakura-deep sm:h-7 sm:w-7 sm:text-xs">
                    {initials || 'SP'}
                  </span>
                  <div className="hidden text-left md:block">
                    <p className="text-xs font-semibold leading-none text-sakura-text">
                      {userDisplayName}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-none text-sakura-muted">
                      {userRoleLabel}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto w-full min-w-0 max-w-7xl flex-1 px-4 py-5 sm:px-6 sm:py-7 lg:px-8">
          <motion.div
            key={`hdr-${activeHref}`}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 34 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.88, ease: [0.16, 1, 0.3, 1] }}
            className="mb-6 flex flex-col justify-between gap-3.5 sm:mb-7 sm:flex-row sm:items-center sm:gap-4"
          >
            <div className="min-w-0">
              <h1 className="text-xl font-semibold tracking-tight text-sakura-text sm:text-2xl lg:text-3xl">
                {pageTitle}
              </h1>
              {pageSubtitle && (
                <p className="mt-1 text-xs leading-relaxed text-sakura-muted sm:text-sm">
                  {pageSubtitle}
                </p>
              )}
            </div>
            {headerActions && (
              <div className="flex flex-wrap items-center gap-2.5">
                {headerActions}
              </div>
            )}
          </motion.div>

          {children}
        </main>
      </div>
    </div>
  );
}
