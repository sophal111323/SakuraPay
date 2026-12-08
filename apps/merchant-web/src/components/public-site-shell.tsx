'use client';

import { Button, SakuraBrandMark, useSakuraLang } from '@sakurapay/ui';
import { Globe } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

export function PublicSiteShell({
  children,
}: {
  readonly children: React.ReactNode;
}): React.ReactElement {
  const { km, toggleLang } = useSakuraLang();

  return (
    <div className="flex min-h-screen flex-col bg-sakura-bg bg-sakura-ambient text-sakura-text">
      <header className="sticky top-0 z-30 border-b border-sakura-primary/10 bg-white/78 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link href="/">
            <SakuraBrandMark
              subtitle={km ? 'ច្រកទូទាត់ប្រាក់កម្ពុជា' : 'Cambodia Payment Gateway'}
              badgeText="KH"
            />
          </Link>

          <nav
            aria-label={km ? 'ម៉ឺនុយគេហទំព័រ' : 'Public site navigation'}
            className="hidden items-center gap-7 text-sm font-medium text-sakura-muted md:flex"
          >
            <Link href="/pricing" className="hover:text-sakura-text">
              {km ? 'តម្លៃសេវាកម្ម' : 'Pricing'}
            </Link>
            <Link href="/docs" className="hover:text-sakura-text">
              {km ? 'ឯកសារបច្ចេកទេស' : 'Documentation'}
            </Link>
            <Link href="/dashboard" className="hover:text-sakura-text">
              {km ? 'ផ្ទាំងគ្រប់គ្រង' : 'Dashboard'}
            </Link>
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={toggleLang}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-sakura-primary/15 bg-white/85 px-2.5 text-xs font-semibold text-sakura-deep shadow-sm hover:bg-sakura-soft"
            >
              <Globe className="h-3.5 w-3.5 text-sakura-primary" aria-hidden="true" />
              <span>{km ? 'ខ្មែរ' : 'EN'}</span>
            </button>
            <Link href="/login">
              <Button variant="ghost" size="sm">
                {km ? 'ចូលគណនី' : 'Sign In'}
              </Button>
            </Link>
            <Link href="/register">
              <Button variant="primary" size="sm">
                {km ? 'ចាប់ផ្តើមឥតគិតថ្លៃ' : 'Start Free'}
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-sakura-primary/10 bg-white/70 py-10 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 text-xs text-sakura-muted sm:flex-row sm:px-6 lg:px-8">
          <p>
            {km
              ? '© 2026 SakuraPay Cambodia។ រៀបចំសម្រាប់ការទូទាត់អាជីវករដែលអាចផ្ទៀងផ្ទាត់បានពិតប្រាកដ។'
              : '© 2026 SakuraPay Cambodia. Built for verifiable merchant payments.'}
          </p>
          <div className="flex flex-wrap items-center gap-5">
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
