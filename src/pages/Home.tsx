import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Play, Plus, QrCode, Trophy } from 'lucide-react';
import { useAction, useApp, useGames, usePlayers } from '@/hooks/useApp';
import { useI18n } from '@/lib/i18n';
import { api } from '@/services/api';
import { Avatar, Button, Card, Empty, Field, Input, Sheet, Skeleton } from '@/components/ui/kit';
import { ConnectionBadge, PageHeader } from '@/components/layout/AppShell';
import { QueryErrorState } from '@/components/layout/QueryState';
import { computePlayerStats } from '@/features/game';
import { toHistory } from '@/services/adapters';
import { fmtDate } from '@/lib/utils';

export default function Home() {
  const { t } = useI18n();
  const { me, isHost } = useApp();
  const nav = useNavigate();
  const { run, busy } = useAction();
  const games = useGames(me?.group.id);
  const players = usePlayers(me?.group.id);
  const [joinOpen, setJoinOpen] = useState(false);
  const [code, setCode] = useState('');

  if (!me) return null;
  const active = games.data?.find((g) => g.status === 'lobby' || g.status === 'in_progress');
  const finished = (games.data ?? []).filter((g) => g.status === 'finished' && !g.archived_at);
  const mine = computePlayerStats(me.player.id, (games.data ?? []).map(toHistory));
  const nameOf = (id: string) => players.data?.find((p) => p.id === id)?.display_name ?? '?';

  return (
    <>
      <PageHeader title={me.group.name} right={<ConnectionBadge />} />
      <div className="space-y-4 px-4 py-4">
        <Card className="flex items-center gap-3">
          <Avatar name={me.player.display_name} avatar={me.player.avatar} size={48} />
          <div className="flex-1">
            <p className="font-bold">{me.player.display_name}</p>
            <p className="text-sm text-mute">{isHost ? t('role.host') : t('role.member')}</p>
          </div>
          <Link to={`/players/${me.player.id}`} className="text-sm font-semibold text-emerald-900">{t('home.myProfile')}</Link>
        </Card>

        {games.isError && !games.data ? <QueryErrorState error={games.error} onRetry={() => games.refetch()} /> : games.isLoading ? <Skeleton className="h-28" /> : active ? (
          <Card className="space-y-3 border-emerald-950 bg-emerald-950 text-white">
            <p className="text-xs font-semibold uppercase tracking-wide text-gold">{t('home.activeGame')}</p>
            <p className="text-xl font-bold">{active.name ?? t('game.untitled')}</p>
            <p className="text-sm opacity-80">{active.status === 'lobby' ? t('game.status.lobby') : t('game.status.in_progress')}</p>
            <Button variant="gold" block size="lg" onClick={() => nav(`/game/${active.id}`)}><Play className="size-5" />{t('home.resume')}</Button>
          </Card>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {isHost && <Button size="lg" onClick={() => nav('/new-game')}><Plus className="size-5" />{t('home.newGame')}</Button>}
            <Button size="lg" variant="outline" className={isHost ? '' : 'col-span-2'} onClick={() => setJoinOpen(true)}><QrCode className="size-5" />{t('home.joinGame')}</Button>
          </div>
        )}

        <a href="/local" className="block text-center text-sm font-semibold text-emerald-900 underline">{t('local.enter')}</a>

        <section className="grid grid-cols-3 gap-3 text-center">
          {[[mine.gamesPlayed, t('stats.gamesPlayed')], [mine.gamesWon, t('stats.gamesWon')], [`${Math.round(mine.predictionAccuracy * 100)}%`, t('stats.accuracy')]].map(([v, l]) => (
            <Card key={String(l)} className="p-3"><p className="text-2xl font-bold">{v}</p><p className="text-xs text-mute">{l}</p></Card>
          ))}
        </section>

        <section className="space-y-2">
          <h2 className="font-bold">{t('home.recent')}</h2>
          {finished.length === 0 ? <Card><Empty title={t('home.noGames')} hint={t('home.noGames.hint')} /></Card> : finished.slice(0, 3).map((g) => {
            const w = [...g.game_players].sort((a, b) => (a.finish_rank ?? 99) - (b.finish_rank ?? 99))[0];
            return (
              <Link key={g.id} to={`/history/${g.id}`}>
                <Card className="flex items-center gap-3">
                  <Trophy className="size-5 text-gold" />
                  <div className="flex-1"><p className="font-semibold">{g.name ?? t('game.untitled')}</p><p className="text-xs text-mute">{fmtDate(g.finished_at)}</p></div>
                  <span className="text-sm font-semibold">{w ? nameOf(w.player_id) : ''}</span>
                </Card>
              </Link>
            );
          })}
        </section>

        <section className="space-y-2">
          <h2 className="font-bold">{t('home.players')}</h2>
          <div className="flex flex-wrap gap-2">
            {players.data?.map((p) => (
              <Link key={p.id} to={`/players/${p.id}`} className="surface flex items-center gap-2 rounded-full border border-line py-1 pe-3 ps-1">
                <Avatar name={p.display_name} avatar={p.avatar} size={30} /><span className="text-sm font-medium">{p.display_name}</span>
              </Link>
            ))}
          </div>
        </section>
      </div>

      <Sheet open={joinOpen} onClose={() => setJoinOpen(false)} title={t('home.joinGame')}>
        <div className="space-y-3">
          <Field label={t('lobby.gameCode')}><Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="text-center font-mono text-xl tracking-widest" autoCapitalize="characters" /></Field>
          <Button block size="lg" loading={busy} disabled={code.length < 4} onClick={async () => {
            const id = await run(() => api.findGameByCode(code));
            if (id) nav(`/game/${id}`);
          }}>{t('common.continue')}</Button>
        </div>
      </Sheet>
    </>
  );
}
