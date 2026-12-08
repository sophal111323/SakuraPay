'use client';

import * as React from 'react';

export type SakuraLang = 'km' | 'en';

export interface SakuraLangContextValue {
  readonly lang: SakuraLang;
  readonly km: boolean;
  readonly setLang: (next: SakuraLang) => void;
  readonly toggleLang: () => void;
}

const DEFAULT_CONTEXT: SakuraLangContextValue = {
  lang: 'en',
  km: false,
  setLang: () => undefined,
  toggleLang: () => undefined,
};

const SakuraLangContext =
  React.createContext<SakuraLangContextValue>(DEFAULT_CONTEXT);

export function SakuraLangProvider({
  defaultLang = 'km',
  storageKey = 'sp_lang',
  children,
}: {
  readonly defaultLang?: SakuraLang;
  readonly storageKey?: string;
  readonly children: React.ReactNode;
}): React.ReactElement {
  const [lang, setLangState] = React.useState<SakuraLang>(defaultLang);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const param = new URLSearchParams(window.location.search).get('lang');
    if (param === 'km' || param === 'en') {
      setLangState(param);
      window.localStorage.setItem(storageKey, param);
      return;
    }
    const saved = window.localStorage.getItem(storageKey);
    if (saved === 'km' || saved === 'en') {
      setLangState(saved);
    } else {
      window.localStorage.setItem(storageKey, defaultLang);
    }
  }, [defaultLang, storageKey]);

  React.useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const setLang = React.useCallback(
    (next: SakuraLang) => {
      setLangState(next);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(storageKey, next);
      }
    },
    [storageKey],
  );

  const toggleLang = React.useCallback(() => {
    setLang(lang === 'km' ? 'en' : 'km');
  }, [lang, setLang]);

  const value = React.useMemo<SakuraLangContextValue>(
    () => ({
      lang,
      km: lang === 'km',
      setLang,
      toggleLang,
    }),
    [lang, setLang, toggleLang],
  );

  return (
    <SakuraLangContext.Provider value={value}>
      {children}
    </SakuraLangContext.Provider>
  );
}

export function useSakuraLang(): SakuraLangContextValue {
  return React.useContext(SakuraLangContext);
}
