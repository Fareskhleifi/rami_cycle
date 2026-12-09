import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApp, useGames, usePlayers } from '@/hooks/useApp';
import { useI18n } from '@/lib/i18n';
import { Avatar, Card, Empty, Skeleton } from '@/components/ui/kit';
import { PageHeader } from '@/components/layout/AppShell';
import { QueryErrorState } from '@/components/layout/QueryState';
import { computePlayerStats, headToHead, leaderboard, performanceTrend, type HistoryGame } from '@/features/game';
import { toHistory } from '@/services/adapters';
import { fmtDate } from '@/lib/utils';

function useHistory() {
  const { me } = useApp();
  const games = useGames(me?.group.id);
  const players = usePlayers(me?.group.id);
  const history: HistoryGame[] = (games.data ?? []).map(toHistory);
  const failed = (games.isError && !games.data) || (players.isError && !players.data);
  return {
    history, players: players.data ?? [], games: games.data ?? [], loading: games.isLoading || players.isLoading,
    error: failed ? (games.error ?? players.error) : null,
    retry: () => { void games.refetch(); void players.refetch(); },
  };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

function Trend({ points }: { points: number[] }) {
  if (points.length < 2) return null;
  const min = Math.min(...points), max = Math.max(...points), w = 280, h = 60;
  const xy = points.map((v, i) => `${(i / (points.length - 1)) * w},${h - ((v - min) / Math.max(1, max - min)) * (h - 8) - 4}`).join(' ');
  return <svg viewBox={`0 0 ${w} ${h}`} className="h-16 w-full" role="img"><polyline points={xy} fill="none" stroke="var(--color-emerald-900)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

export default function Stats() {
  const { t } = useI18n();
  const { history, players, loading, error, retry } = useHistory();
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const board = leaderboard(players.map((p) => p.id), history);
  const nm = (id: string) => players.find((p) => p.id === id);
  const has = board.some((x) => x.gamesPlayed > 0);
  const lists: { title: string; rows: { id: string; v: string; sort: number }[] }[] = [
    { title: t('stats.byWins'), rows: board.map((s) => ({ id: s.playerId, v: `${s.gamesWon}/${s.gamesPlayed}`, sort: s.gamesWon })) },
    { title: t('stats.byAccuracy'), rows: board.filter((s) => s.rounds > 0).map((s) => ({ id: s.playerId, v: pct(s.predictionAccuracy), sort: s.predictionAccuracy })) },
    { title: t('stats.byAvgScore'), rows: board.filter((s) => s.gamesPlayed > 0).map((s) => ({ id: s.playerId, v: s.avgScorePerGame.toFixed(1), sort: -s.avgScorePerGame })) }, // lower is better
    { title: t('stats.byPoints'), rows: board.filter((s) => s.rounds > 0).map((s) => ({ id: s.playerId, v: String(s.totalPoints), sort: -s.totalPoints })) }, // lower is better
  ];
  const h2h = a && b && a !== b ? headToHead(a, b, history) : null;
  const sel = 'surface min-h-11 w-full rounded-xl border border-line px-2 text-sm';

  return (
    <>
      <PageHeader title={t('nav.stats')} />
      <div className="space-y-4 px-4 py-4">
        {error ? <QueryErrorState error={error} onRetry={retry} /> : loading ? <Skeleton className="h-48" /> : !has ? <Card><Empty title={t('stats.empty')} hint={t('stats.empty.hint')} /></Card> : (
          <>
            {lists.map((l) => (
              <Card key={l.title} className="space-y-1">
                <h2 className="font-bold">{l.title}</h2>
                {[...l.rows].sort((x, y) => y.sort - x.sort).map((r, i) => (
                  <Link key={r.id} to={`/players/${r.id}`} className="flex min-h-11 items-center gap-3">
                    <span className="w-5 text-sm text-mute">{i + 1}</span>
                    <Avatar name={nm(r.id)?.display_name ?? '?'} avatar={nm(r.id)?.avatar} size={28} />
                    <span className="flex-1">{nm(r.id)?.display_name}</span><b className="tabular-nums">{r.v}</b>
                  </Link>
                ))}
              </Card>
            ))}
            <Card className="space-y-3">
              <h2 className="font-bold">{t('stats.h2h')}</h2>
              <div className="grid grid-cols-2 gap-2">
                {[[a, setA], [b, setB]].map(([v, set], i) => (
                  <select key={i} aria-label={`p${i}`} className={sel} value={v as string} onChange={(e) => (set as (s: string) => void)(e.target.value)}>
                    <option value="">—</option>
                    {players.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
                  </select>
                ))}
              </div>
              {h2h && (h2h.sharedGames === 0 ? <p className="text-sm text-mute">{t('stats.h2h.none')}</p> : (
                <div className="grid grid-cols-3 text-center">
                  <div><p className="text-2xl font-bold">{h2h.winsA}</p><p className="text-xs text-mute">{nm(a)?.display_name}</p></div>
                  <div><p className="text-sm text-mute">{t('stats.h2h.shared', { n: h2h.sharedGames })}</p><p className="text-xs text-mute">{h2h.avgScoreA.toFixed(1)} – {h2h.avgScoreB.toFixed(1)}</p></div>
                  <div><p className="text-2xl font-bold">{h2h.winsB}</p><p className="text-xs text-mute">{nm(b)?.display_name}</p></div>
                </div>
              ))}
            </Card>
          </>
        )}
      </div>
    </>
  );
}

export function PlayerProfile() {
  const { id } = useParams();
  const { t } = useI18n();
  const { history, players, games, loading, error, retry } = useHistory();
  const p = players.find((x) => x.id === id);
  if (error) return <QueryErrorState error={error} onRetry={retry} />;
  if (loading) return <div className="p-4"><Skeleton className="h-64" /></div>;
  if (!p) return <QueryErrorState error={new Error('not found')} />; // unknown player id
  const s = computePlayerStats(p.id, history);
  const trend = performanceTrend(p.id, history);
  const mine = games.filter((g) => g.game_players.some((x) => x.player_id === p.id));
  const cells: [string, string | number][] = [
    [t('stats.gamesPlayed'), s.gamesPlayed], [t('stats.gamesWon'), s.gamesWon], [t('stats.rounds'), s.rounds],
    [t('stats.tricks'), s.totalTricks], [t('stats.avgTricks'), s.avgTricksPerRound.toFixed(2)], [t('stats.accuracy'), pct(s.predictionAccuracy)],
    [t('stats.avgError'), s.avgPredictionError.toFixed(2)], [t('stats.points'), s.totalPoints], [t('stats.best'), s.bestGameScore ?? '—'],
  ];
  return (
    <>
      <PageHeader title={p.display_name} back />
      <div className="space-y-4 px-4 py-4">
        <div className="flex items-center gap-3"><Avatar name={p.display_name} avatar={p.avatar} size={64} /><h2 className="text-2xl font-bold">{p.display_name}</h2></div>
        <div className="grid grid-cols-3 gap-2 text-center">
          {cells.map(([l, v]) => <Card key={l} className="p-3"><p className="text-xl font-bold tabular-nums">{v}</p><p className="text-[11px] leading-tight text-mute">{l}</p></Card>)}
        </div>
        {trend.length > 1 && <Card><h3 className="text-sm font-bold">{t('stats.trend')}</h3><Trend points={trend.map((x) => x.score)} /></Card>}
        <section className="space-y-2">
          <h3 className="font-bold">{t('home.recent')}</h3>
          {mine.length === 0 ? <Card><Empty title={t('stats.empty')} /></Card> : mine.map((g) => (
            <Link key={g.id} to={`/history/${g.id}`}>
              <Card className="mb-2 flex items-center gap-3 p-3">
                <div className="flex-1"><p className="font-semibold">{g.name ?? t('game.untitled')}</p><p className="text-xs text-mute">{fmtDate(g.finished_at ?? g.created_at)}</p></div>
                <b className="tabular-nums">{g.game_players.find((x) => x.player_id === p.id)?.final_score}</b>
              </Card>
            </Link>
          ))}
        </section>
      </div>
    </>
  );
}
