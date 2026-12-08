'use client';

import { Button, SakuraBrandMark, useSakuraLang } from '@sakurapay/ui';
import { Globe, Menu, X } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

export function PublicSiteShell({
  children,
}: {
  readonly children: React.ReactNode;
}): React.ReactElement {
  const { km, toggleLang } = useSakuraLang();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  return (
    <div className="flex min-h-screen flex-col bg-sakura-bg bg-sakura-ambient text-sakura-text">
      <header className="sticky top-0 z-30 border-b border-sakura-primary/10 bg-white/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-3 sm:gap-3 sm:px-6 lg:px-8">
          <Link href="/" className="min-w-0 shrink-0">
            <SakuraBrandMark
              subtitle={km ? 'ច្រកទូទាត់ប្រាក់កម្ពុជា' : 'Cambodia Payment Gateway'}
              badgeText="KH"
            />
          </Link>

          <nav
            aria-label={km ? 'ម៉ឺនុយគេហទំព័រ' : 'Public site navigation'}
            className="hidden items-center gap-7 text-sm font-medium text-sakura-muted md:flex"
          >
            <Link href="/pricing" className="transition-colors hover:text-sakura-text">
              {km ? 'តម្លៃសេវាកម្ម' : 'Pricing'}
            </Link>
            <Link href="/docs" className="transition-colors hover:text-sakura-text">
              {km ? 'ឯកសារបច្ចេកទេស' : 'Documentation'}
            </Link>
            <Link href="/dashboard" className="transition-colors hover:text-sakura-text">
              {km ? 'ផ្ទាំងគ្រប់គ្រង' : 'Dashboard'}
            </Link>
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={toggleLang}
              aria-label={km ? 'ប្តូរទៅភាសាអង់គ្លេស' : 'Switch to Khmer'}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-sakura-primary/15 bg-white/85 px-2 text-xs font-semibold text-sakura-deep shadow-sm hover:bg-sakura-soft sm:gap-1.5 sm:px-2.5"
            >
              <Globe className="h-3.5 w-3.5 shrink-0 text-sakura-primary" aria-hidden="true" />
              <span>{km ? 'ខ្មែរ' : 'EN'}</span>
            </button>
            <Link href="/login" className="hidden sm:inline-flex">
              <Button variant="ghost" size="sm">
                {km ? 'ចូលគណនី' : 'Sign In'}
              </Button>
            </Link>
            <Link href="/register" className="hidden sm:inline-flex">
              <Button variant="primary" size="sm">
                {km ? 'ចាប់ផ្តើមឥតគិតថ្លៃ' : 'Start Free'}
              </Button>
            </Link>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-label={
                mobileMenuOpen
                  ? km ? 'បិទម៉ឺនុយ' : 'Close menu'
                  : km ? 'បើកម៉ឺនុយ' : 'Open menu'
              }
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-sakura-primary/15 bg-white/85 text-sakura-text shadow-sm hover:bg-sakura-soft md:hidden"
            >
              {mobileMenuOpen ? (
                <X className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Menu className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <nav
            aria-label={km ? 'ម៉ឺនុយទូរស័ព្ទ' : 'Mobile site navigation'}
            className="border-t border-sakura-primary/10 bg-white/95 px-4 py-4 backdrop-blur-xl md:hidden"
          >
            <div className="flex flex-col gap-1">
              <Link
                href="/pricing"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-xl px-3 py-2.5 text-sm font-medium text-sakura-text hover:bg-sakura-soft"
              >
                {km ? 'តម្លៃសេវាកម្ម' : 'Pricing'}
              </Link>
              <Link
                href="/docs"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-xl px-3 py-2.5 text-sm font-medium text-sakura-text hover:bg-sakura-soft"
              >
                {km ? 'ឯកសារបច្ចេកទេស' : 'Documentation'}
              </Link>
              <Link
                href="/dashboard"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-xl px-3 py-2.5 text-sm font-medium text-sakura-text hover:bg-sakura-soft"
              >
                {km ? 'ផ្ទាំងគ្រប់គ្រង' : 'Dashboard'}
              </Link>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2.5 border-t border-sakura-primary/10 pt-3 sm:hidden">
              <Link href="/login" onClick={() => setMobileMenuOpen(false)}>
                <Button variant="secondary" size="sm" className="w-full">
                  {km ? 'ចូលគណនី' : 'Sign In'}
                </Button>
              </Link>
              <Link href="/register" onClick={() => setMobileMenuOpen(false)}>
                <Button variant="primary" size="sm" className="w-full">
                  {km ? 'ចាប់ផ្តើមឥតគិតថ្លៃ' : 'Start Free'}
                </Button>
              </Link>
            </div>
          </nav>
        )}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-sakura-primary/10 bg-white/70 py-8 backdrop-blur-md sm:py-10">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 text-center text-xs text-sakura-muted sm:flex-row sm:px-6 sm:text-left lg:px-8">
          <p>
            {km
              ? '© 2026 SakuraPay Cambodia។ រៀបចំសម្រាប់ការទូទាត់អាជីវករដែលអាចផ្ទៀងផ្ទាត់បានពិតប្រាកដ។'
              : '© 2026 SakuraPay Cambodia. Built for verifiable merchant payments.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-4 sm:justify-end sm:gap-5">
            <Link href="/pricing" className="hover:text-sakura-text">
              {km ? 'តម្លៃសេវាកម្ម' : 'Pricing'}
            </Link>
            <Link href="/docs" className="hover:text-sakura-text">
              {km ? 'ឯកសារ API' : 'API Docs'}
            </Link>
            <Link href="/privacy" className="hover:text-sakura-text">
              {km ? 'គោលការណ៍ឯកជនភាព' : 'Privacy Policy'}
            </Link>
            <Link href="/terms" className="hover:text-sakura-text">
              {km ? 'លក្ខខណ្ឌប្រើប្រាស់' : 'Terms of Service'}
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
