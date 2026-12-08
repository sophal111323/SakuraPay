'use client';

import { SakuraLangProvider, ToastProvider } from '@sakurapay/ui';
import * as React from 'react';

export function AdminProviders({
  children,
}: {
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <SakuraLangProvider defaultLang="km" storageKey="sp_lang">
      <ToastProvider>{children}</ToastProvider>
    </SakuraLangProvider>
  );
}
