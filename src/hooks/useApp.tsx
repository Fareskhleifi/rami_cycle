import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ensureSession, supabase } from '@/lib/supabase/client';
import { api, ApiError } from '@/services/api';
import { useI18n, type TKey } from '@/lib/i18n';

type Me = Awaited<ReturnType<typeof api.getMe>>;

interface AppCtx {
  ready: boolean;
  authError: string | null;
  me: Me;
  meLoading: boolean;
  isHost: boolean;
  /** Realtime link + browser network. Multiplayer writes are disabled when false. */
  online: boolean;
  toast: (msg: string, tone?: 'ok' | 'bad') => void;
  toasts: { id: number; msg: string; tone: 'ok' | 'bad' }[];
  errorMessage: (e: unknown) => string;
}
const Ctx = createContext<AppCtx | null>(null);

const TABLES = [
  'games', 'game_players', 'rounds', 'prediction_submissions', 'predictions', 'tricks',
  'round_results', 'round_acks', 'players', 'group_members', 'audit_logs',
];

export function AppProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [ready, setReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [rtUp, setRtUp] = useState(false);
  const [net, setNet] = useState(navigator.onLine);
  const [toasts, setToasts] = useState<AppCtx['toasts']>([]);

  useEffect(() => {
    ensureSession().then(() => setReady(true)).catch((e) => setAuthError(String(e.message ?? e)));
  }, []);
  useEffect(() => {
    const on = () => setNet(true), off = () => setNet(false);
    addEventListener('online', on); addEventListener('offline', off);
    return () => { removeEventListener('online', on); removeEventListener('offline', off); };
  }, []);

  const meQ = useQuery({ queryKey: ['me'], queryFn: api.getMe, enabled: ready });
  const groupId = meQ.data?.group.id;

  // One realtime channel for the whole group; any change refreshes cached queries (RLS filters what each user receives).
  const timer = useRef<number | undefined>(undefined);
  const wasUp = useRef(false);
  useEffect(() => {
    if (!groupId) return;
    const ch = supabase.channel(`rc-${groupId}`);
    for (const table of TABLES)
      ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => qc.invalidateQueries(), 120);
      });
    ch.subscribe((status) => {
      const up = status === 'SUBSCRIBED';
      setRtUp(up);
      if (up && wasUp.current === false) qc.invalidateQueries(); // resync after (re)connect
      wasUp.current = up;
    });
    return () => { void supabase.removeChannel(ch); };
  }, [groupId, qc]);

  const toast = useCallback((msg: string, tone: 'ok' | 'bad' = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((x) => [...x, { id, msg, tone }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 3500);
  }, []);

  const errorMessage = useCallback(
    (e: unknown) => {
      const code = e instanceof ApiError ? e.code : e instanceof Error ? e.message : 'unknown';
      const key = `err.${code}` as TKey;
      const msg = t(key);
      return msg === key ? `${t('err.unknown')} (${code})` : msg;
    },
    [t],
  );

  const value = useMemo<AppCtx>(
    () => ({
      ready, authError, me: meQ.data ?? null, meLoading: meQ.isLoading || !ready,
      isHost: meQ.data?.member.role === 'host', online: net && (rtUp || !groupId), toast, toasts, errorMessage,
    }),
    [ready, authError, meQ.data, meQ.isLoading, net, rtUp, groupId, toast, toasts, errorMessage],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const c = useContext(Ctx);
  if (!c) throw new Error('AppProvider missing');
  return c;
}

/** Wraps a mutation: toasts the translated error, refreshes data on success. */
export function useAction() {
  const { toast, errorMessage } = useApp();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, okMsg?: string): Promise<T | undefined> => {
      setBusy(true);
      try {
        const r = await fn();
        if (okMsg) toast(okMsg, 'ok');
        await qc.invalidateQueries();
        return r;
      } catch (e) {
        toast(errorMessage(e), 'bad');
        await qc.invalidateQueries();
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [toast, errorMessage, qc],
  );
  return { run, busy };
}

export const useGame = (id?: string) => useQuery({ queryKey: ['game', id], queryFn: () => api.getGame(id!), enabled: !!id });
export const useGames = (groupId?: string) => useQuery({ queryKey: ['games', groupId], queryFn: () => api.listGames(groupId!), enabled: !!groupId });
export const usePlayers = (groupId?: string) => useQuery({ queryKey: ['players', groupId], queryFn: () => api.listPlayers(groupId!), enabled: !!groupId });
export const useMembers = (groupId?: string) => useQuery({ queryKey: ['members', groupId], queryFn: () => api.listMembers(groupId!), enabled: !!groupId });
