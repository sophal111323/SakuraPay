'use client';

import { SakuraBrandMark, useSakuraLang } from '@sakurapay/ui';
import { Globe, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

export default function AuthGroupLayout({
  children,
}: {
  readonly children: React.ReactNode;
}): React.ReactElement {
  const { km, toggleLang } = useSakuraLang();

  return (
    <div className="flex min-h-screen flex-col justify-between bg-sakura-bg bg-sakura-ambient px-4 py-8 sm:px-6">
      <header className="mx-auto flex w-full max-w-md items-center justify-between gap-2">
        <Link href="/">
          <SakuraBrandMark
            subtitle={km ? 'ប្រព័ន្ធទូទាត់អាជីវករ' : 'Merchant Gateway'}
            badgeText="KH"
          />
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleLang}
            className="inline-flex items-center gap-1 rounded-full border border-sakura-primary/15 bg-white/80 px-2.5 py-1 text-xs font-semibold text-sakura-deep backdrop-blur-md hover:bg-sakura-soft"
          >
            <Globe className="h-3.5 w-3.5 text-sakura-primary" aria-hidden="true" />
            <span>{km ? 'ខ្មែរ' : 'EN'}</span>
          </button>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-sakura-primary/15 bg-white/80 px-3 py-1 text-xs font-medium text-sakura-deep backdrop-blur-md">
            <ShieldCheck className="h-3.5 w-3.5 text-sakura-primary" aria-hidden="true" />
            <span>{km ? 'Google OAuth 2.0' : 'Google OAuth 2.0'}</span>
          </span>
        </div>
      </header>

      <main className="mx-auto my-8 w-full max-w-md">{children}</main>

      <footer className="mx-auto w-full max-w-md text-center text-xs text-sakura-muted">
        {km
          ? 'SakuraPay Cambodia · ប្រព័ន្ធច្រកទូទាត់ប្រាក់ពហុអាជីវករ'
          : 'SakuraPay Cambodia · Multi-Merchant Payment Gateway Platform'}
      </footer>
    </div>
  );
}
