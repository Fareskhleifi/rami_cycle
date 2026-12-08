import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { fr } from '@/locales/fr';
import { ar } from '@/locales/ar';

export type Locale = 'fr' | 'ar';
export type TKey = keyof typeof fr;

const dicts: Record<Locale, Partial<Record<TKey, string>>> = { fr, ar };

interface I18n {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: (key: TKey, vars?: Record<string, string | number>) => string;
}
const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>(() => (localStorage.getItem('rc.locale') as Locale) || 'fr');
  useEffect(() => {
    localStorage.setItem('rc.locale', locale);
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr'; // RTL support
  }, [locale]);
  const value = useMemo<I18n>(
    () => ({
      locale,
      setLocale,
      t: (key, vars) => {
        let s = dicts[locale][key] ?? fr[key] ?? key;
        if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
        return s;
      },
    }),
    [locale],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n() {
  const c = useContext(Ctx);
  if (!c) throw new Error('I18nProvider missing');
  return c;
}
