import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useApp, useGame, useGames, usePlayers } from '@/hooks/useApp';
import { useI18n } from '@/lib/i18n';
import { api } from '@/services/api';
import { Avatar, Badge, Card, Empty, Skeleton } from '@/components/ui/kit';
import { PageHeader } from '@/components/layout/AppShell';
import { RoundDetail } from '@/components/game/RoundDetail';
import { QueryErrorState } from '@/components/layout/QueryState';
import { PlayerStatusBadge } from '@/components/game/PlayerStatus';
import { isWinner, rulesOf, scoreSorter, sortedRounds } from '@/services/adapters';
import { fmtDate } from '@/lib/utils';

export default function History() {
  const { t } = useI18n();
  const { me } = useApp();
  const games = useGames(me?.group.id);
  const players = usePlayers(me?.group.id);
  const [player, setPlayer] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const list = useMemo(() => (games.data ?? []).filter((g) =>
    (!player || g.game_players.some((p) => p.player_id === player)) &&
    (showArchived ? !!g.archived_at : !g.archived_at) &&
    (!status || g.status === status) &&
    (!from || g.created_at >= from)), [games.data, player, status, from, showArchived]);
  const name = (id: string) => players.data?.find((p) => p.id === id)?.display_name ?? '?';
  const sel = 'surface min-h-11 rounded-xl border border-line px-2 text-sm';

  return (
    <>
      <PageHeader title={t('nav.history')} />
      <div className="space-y-3 px-4 py-4">
        <div className="grid grid-cols-3 gap-2">
          <select aria-label={t('history.player')} className={sel} value={player} onChange={(e) => setPlayer(e.target.value)}>
            <option value="">{t('history.allPlayers')}</option>
            {players.data?.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
          </select>
          <select aria-label={t('history.status')} className={sel} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t('history.allStatus')}</option>
            {['finished', 'in_progress', 'lobby', 'abandoned'].map((s) => <option key={s} value={s}>{t(`game.status.${s}` as never)}</option>)}
          </select>
          <input aria-label={t('history.since')} type="date" className={sel} value={from} onChange={(e) => setFrom(e.target.value)} />
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-emerald-900" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />{t('history.archived')}</label>
        </div>
        {games.isError && !games.data ? <QueryErrorState error={games.error} onRetry={() => games.refetch()} /> : games.isLoading ? <Skeleton className="h-40" /> : list.length === 0 ? <Card><Empty title={t('history.empty')} /></Card> : list.map((g) => (
          <Link key={g.id} to={`/history/${g.id}`}>
            <Card className="mb-2 space-y-2">
              <div className="flex items-center justify-between"><p className="font-bold">{g.name ?? t('game.untitled')}</p><Badge tone={g.status === 'finished' ? 'ok' : 'neutral'}>{t(`game.status.${g.status}` as never)}</Badge></div>
              <p className="text-xs text-mute">{fmtDate(g.finished_at ?? g.created_at)} · {t('history.rounds', { n: g.rounds.filter((r) => r.status === 'completed').length })}</p>
              <p className="text-sm">{[...g.game_players].sort(scoreSorter(g)).map((p) => `${name(p.player_id)} ${p.final_score}`).join(' · ')}</p>
            </Card>
          </Link>
        ))}
      </div>
    </>
  );
}

export function HistoryGame() {
  const { id } = useParams();
  const { t } = useI18n();
  const { me, isHost } = useApp();
  const game = useGame(id);
  const players = usePlayers(me?.group.id);
  const audit = useQuery({ queryKey: ['audit', id], queryFn: () => api.listAudit(id!), enabled: !!id });
  if (game.isError && !game.data) return <QueryErrorState error={game.error} onRetry={() => game.refetch()} />;
  if (!game.data || !players.data) return <div className="p-4"><Skeleton className="h-64" /></div>;
  const g = game.data;
  const rounds = sortedRounds(g).filter((r) => r.status === 'completed');
  const name = (pid: string) => players.data.find((p) => p.id === pid);
  return (
    <>
      <PageHeader title={g.name ?? t('game.untitled')} back="/history" />
      <div className="space-y-3 px-4 py-4">
        <Card className="divide-y divide-line p-0">
          {[...g.game_players].sort((a, b) => (a.finish_rank ?? 99) - (b.finish_rank ?? 99) || scoreSorter(g)(a, b)).map((p) => (
            <div key={p.id} className="flex items-center gap-3 p-3">
              <Avatar name={name(p.player_id)?.display_name ?? '?'} avatar={name(p.player_id)?.avatar} size={32} />
              <span className="flex-1 font-semibold">{name(p.player_id)?.display_name}</span>
              {rulesOf(g) === 2 && <PlayerStatusBadge player={p} />}
              {rulesOf(g) === 1 && isWinner(g, p) && p.reached_target_round !== null && <Badge tone="gold">{t('round.title', { n: p.reached_target_round })}</Badge>}
              <span className="text-lg font-bold tabular-nums">{p.final_score}</span>
            </div>
          ))}
        </Card>
        {rounds.length === 0 ? <Card><Empty title={t('history.noRounds')} /></Card> : rounds.map((r) => (
          <RoundDetail key={r.id} game={g} round={r} players={players.data} canCorrect={isHost && g.status !== 'abandoned'} />
        ))}
        {(audit.data?.length ?? 0) > 0 && (
          <Card className="space-y-2">
            <h2 className="font-bold">{t('history.audit')}</h2>
            {audit.data!.map((a) => (
              <div key={a.id} className="border-t border-line pt-2 text-xs">
                <p className="font-semibold">{a.action_type} · {new Date(a.created_at).toLocaleString()}</p>
                {a.reason && <p className="text-mute">{a.reason}</p>}
                <p className="break-all text-mute">{JSON.stringify(a.previous_value)} → {JSON.stringify(a.new_value)}</p>
              </div>
            ))}
          </Card>
        )}
      </div>
    </>
  );
}
