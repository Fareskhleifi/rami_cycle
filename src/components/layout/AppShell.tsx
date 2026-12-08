import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { ArrowLeft, BarChart3, History, Home, Settings, Users, WifiOff } from 'lucide-react';
import { useApp } from '@/hooks/useApp';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function ConnectionBadge() {
  const { online } = useApp();
  const { t } = useI18n();
  return (
    <span
      role="status"
      className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold', online ? 'bg-ok/20 text-ok' : 'bg-bad/20 text-bad')}
    >
      {online ? <span className="size-2 rounded-full bg-ok" /> : <WifiOff className="size-3.5" />}
      {online ? t('conn.online') : t('conn.offline')}
    </span>
  );
}

export function Toasts() {
  const { toasts } = useApp();
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[60] flex flex-col items-center gap-2 p-3 pt-safe">
      {toasts.map((x) => (
        <div key={x.id} className={cn('pointer-events-auto max-w-sm rounded-xl px-4 py-3 text-sm font-medium text-white shadow-soft', x.tone === 'ok' ? 'bg-emerald-950' : 'bg-bad')}>
          {x.msg}
        </div>
      ))}
    </div>
  );
}

export function PageHeader({ title, back, right }: { title: string; back?: boolean | string; right?: React.ReactNode }) {
  const nav = useNavigate();
  return (
    <header className="pt-safe sticky top-0 z-30 border-b border-line bg-[var(--color-ivory)]/95 backdrop-blur">
      <div className="mx-auto flex min-h-14 max-w-xl items-center gap-2 px-4">
        {back && (
          <button aria-label="back" onClick={() => (typeof back === 'string' ? nav(back) : nav(-1))} className="-ms-2 grid size-11 place-items-center rounded-full">
            <ArrowLeft className="size-5 rtl:rotate-180" />
          </button>
        )}
        <h1 className="flex-1 truncate text-lg font-bold">{title}</h1>
        {right}
      </div>
    </header>
  );
}

const tabs = [
  { to: '/', icon: Home, key: 'nav.home', end: true },
  { to: '/history', icon: History, key: 'nav.history' },
  { to: '/stats', icon: BarChart3, key: 'nav.stats' },
  { to: '/group', icon: Users, key: 'nav.group' },
  { to: '/settings', icon: Settings, key: 'nav.settings' },
] as const;

export function AppShell() {
  const { t } = useI18n();
  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col">
      <Toasts />
      <main className="flex-1 pb-24">
        <Outlet />
      </main>
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-line bg-[var(--color-surface)]">
        <div className="mx-auto grid max-w-xl grid-cols-5">
          {tabs.map(({ to, icon: Icon, key, ...r }) => (
            <NavLink
              key={to}
              to={to}
              end={'end' in r}
              className={({ isActive }) => cn('flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium', isActive ? 'text-emerald-900' : 'text-mute')}
            >
              <Icon className="size-5" />
              {t(key)}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
