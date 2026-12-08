import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Trophy } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { Avatar, Badge, Card, Empty } from '@/components/ui/kit';
import { nameOf, standings } from '@/features/local/engine';
import { loadHistory } from '@/features/local/storage';
import { LocalHeader } from './parts';
import { RoundTable } from './LocalPlay';
import { localStorageHandle } from './useLocalGame';
import { fmtDate } from '@/lib/utils';

/** Local history only: finished pass-and-play games stored on this device. It never includes online games. */
export function LocalHistoryList() {
  const { t } = useI18n();
  const games = useMemo(() => loadHistory(localStorageHandle), []);
  return (
    <>
      <LocalHeader title={t('local.history')} back="/local" />
      <div className="space-y-3 px-4 py-4">
        {games.length === 0 ? <Card><Empty title={t('local.history.empty')} /></Card> : games.map((g) => {
          const end = standings(g);
          return (
            <Link key={g.id} to={`/local/history/${g.id}`}>
              <Card className="mb-2 space-y-1">
                <div className="flex items-center justify-between"><p className="font-bold">{g.name || t('game.untitled')}</p><Badge tone="ok">{t('game.status.finished')}</Badge></div>
                <p className="text-xs text-mute">{fmtDate(g.finishedAt)} · {t('history.rounds', { n: g.rounds.filter((r) => r.status === 'completed').length })}</p>
                <p className="text-sm">{end.ranking.map((r) => `${nameOf(g, r.playerId)} ${r.score}`).join(' · ')}</p>
              </Card>
            </Link>
          );
        })}
      </div>
    </>
  );
}

export function LocalHistoryDetail() {
  const { id } = useParams();
  const { t } = useI18n();
  const game = useMemo(() => loadHistory(localStorageHandle).find((g) => g.id === id) ?? null, [id]);
  if (!game)
    return (<><LocalHeader title={t('local.history')} back="/local/history" /><p className="p-8 text-center text-mute">{t('history.empty')}</p></>);
  const end = standings(game);
  return (
    <>
      <LocalHeader title={game.name || t('game.untitled')} back="/local/history" />
      <div className="space-y-3 px-4 py-4">
        <Card className="divide-y divide-line p-0">
          {end.ranking.map((r) => (
            <div key={r.playerId} className="flex items-center gap-3 p-3">
              <span className="w-6 text-center font-bold text-mute">{r.rank}</span>
              <Avatar name={nameOf(game, r.playerId)} size={32} />
              <span className="flex-1 font-semibold">{nameOf(game, r.playerId)}</span>
              {end.qualifiers.includes(r.playerId) && <Trophy className="size-4 text-gold" />}
              <span className="text-lg font-bold tabular-nums">{r.score}</span>
            </div>
          ))}
        </Card>
        {game.rounds.filter((r) => r.status === 'completed').map((r) => <RoundTable key={r.number} game={game} roundNumber={r.number} />)}
      </div>
    </>
  );
}
