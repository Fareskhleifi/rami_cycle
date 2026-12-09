import { Navigate, Route, Routes, BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useI18n } from '@/lib/i18n';
import { isConfigured } from '@/lib/supabase/client';
import { AppProvider, useApp } from '@/hooks/useApp';
import { AppShell } from '@/components/layout/AppShell';
import { Skeleton } from '@/components/ui/kit';
import Onboarding from '@/pages/Onboarding';
import Home from '@/pages/Home';
import Group from '@/pages/Group';
import NewGame from '@/pages/NewGame';
import GamePage, { GameCodeRedirect } from '@/pages/Game';
import History, { HistoryGame } from '@/pages/History';
import Stats, { PlayerProfile } from '@/pages/Stats';
import Settings from '@/pages/Settings';
import OnlineHelp from '@/pages/OnlineHelp';

/**
 * The online (Supabase) app. Unchanged logic, moved out of main.tsx so it is loaded lazily:
 * the pass-and-play mode (/local) never loads this module, and therefore never loads the Supabase client.
 */
const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: 1, refetchOnWindowFocus: true } } });

function Gate() {
  const { t } = useI18n();
  const { me, meLoading, authError } = useApp();
  if (authError)
    return <div className="mx-auto max-w-sm space-y-2 p-8 text-center"><h1 className="text-xl font-bold">{t('err.auth')}</h1><p className="text-sm text-mute">{authError}</p></div>;
  if (meLoading) return <div className="space-y-3 p-6"><Skeleton className="h-20" /><Skeleton className="h-48" /></div>;
  return (
    <Routes>
      <Route path="/join" element={me ? <Navigate to="/" replace /> : <Onboarding />} />
      {!me ? (
        <Route path="*" element={<Onboarding />} />
      ) : (
        <Route element={<AppShell />}>
          <Route index element={<Home />} />
          <Route path="group" element={<Group />} />
          <Route path="new-game" element={<NewGame />} />
          <Route path="game/:id" element={<GamePage />} />
          <Route path="g/:code" element={<GameCodeRedirect />} />
          <Route path="history" element={<History />} />
          <Route path="history/:id" element={<HistoryGame />} />
          <Route path="stats" element={<Stats />} />
          <Route path="players/:id" element={<PlayerProfile />} />
          <Route path="settings" element={<Settings />} />
          <Route path="help" element={<OnlineHelp />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      )}
    </Routes>
  );
}

function SetupMissing() {
  return (
    <div className="mx-auto max-w-sm space-y-3 p-8">
      <h1 className="text-xl font-bold">Configuration Supabase manquante</h1>
      <p className="text-sm text-mute">Copiez <code>.env.example</code> vers <code>.env</code> et renseignez <code>VITE_SUPABASE_URL</code> et <code>VITE_SUPABASE_ANON_KEY</code> (voir README).</p>
      <a href="/local" className="inline-block font-semibold text-emerald-900 underline">Jouer en local sur cet appareil</a>
    </div>
  );
}

export default function OnlineApp() {
  return isConfigured ? (
    <QueryClientProvider client={qc}>
      <BrowserRouter>
        <AppProvider>
          <Gate />
        </AppProvider>
      </BrowserRouter>
    </QueryClientProvider>
  ) : (
    <SetupMissing />
  );
}
