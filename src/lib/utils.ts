import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...i: ClassValue[]) => twMerge(clsx(i));

export const fmtDate = (iso: string | null | undefined, locale = 'fr-FR') =>
  iso ? new Date(iso).toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

export const fmtDuration = (from?: string | null, to?: string | null) => {
  if (!from || !to) return '—';
  const m = Math.max(0, Math.round((+new Date(to) - +new Date(from)) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
};

export const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
