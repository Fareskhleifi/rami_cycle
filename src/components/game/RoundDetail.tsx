import { useMemo, useState } from 'react';
import { Check, Minus, Pencil, Plus } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import type { DbGame, DbPlayer, DbRound } from '@/types/db';
import { api } from '@/services/api';
import { useAction, useApp } from '@/hooks/useApp';
import { useI18n } from '@/lib/i18n';
import { Avatar, Badge, Button, Card, Sheet } from '@/components/ui/kit';
import { applyCorrection, currentScores, validateActuals } from '@/features/game';
import { completedInputs, orderFrom } from '@/services/adapters';
import { cn, signed } from '@/lib/utils';
import { outcomeText, predictionText } from '@/components/game/PredictionChoice';

/** Everything needed to verify a disputed round: dealer, order, predictions, actuals, points, tricks, totals. */
export function RoundDetail({
  game, round, players, canCorrect, showAck,
}: { game: DbGame; round: DbRound; players: DbPlayer[]; canCorrect?: boolean; showAck?: boolean }) {
  const { t } = useI18n();
  const { me, online } = useApp();
  const { run, busy } = useAction();
  const [fix, setFix] = useState(false);
  const audit = useQuery({ queryKey: ['audit', game.id], queryFn: () => api.listAudit(game.id) });
  const corrected = audit.data?.some((a) => a.round_id === round.id && a.action_type === 'round_corrected') ?? false;
  const p = (id: string) => players.find((x) => x.id === id);
  const order = orderFrom(game, round);
  const rows = order.map((id) => ({ id, r: round.round_results.find((x) => x.player_id === id) })).filter((x) => x.r);
  const tricks = [...round.tricks].sort((a, b) => a.trick_number - b.trick_number);
  const acked = round.round_acks.some((a) => a.player_id === me?.player.id);
  const iPlay = game.game_players.some((g) => g.player_id === me?.player.id);

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-bold">{t('round.title', { n: round.round_number })}</h3>
        <Badge>{t('game.cards', { n: round.cards_per_player })}</Badge>
        <Badge tone="gold">{t('game.dealer')}: {p(round.dealer_player_id)?.display_name}</Badge>
        {corrected && <Badge tone="bad">{t('round.corrected')}</Badge>}
      </div>
      <p className="text-xs text-mute">{t('round.order')}: {order.map((id) => p(id)?.display_name).join(' → ')}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-mute">
              <th className="py-1 text-start font-medium">{t('round.player')}</th>
              <th className="text-end font-medium">{t('round.prediction')}</th>
              <th className="text-end font-medium">{t('round.actual')}</th>
              <th className="text-end font-medium">{t('round.points')}</th>
              <th className="text-end font-medium">{t('round.total')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ id, r }) => (
              <tr key={id} className="border-t border-line">
                <td className="py-2"><span className="flex items-center gap-2"><Avatar name={p(id)?.display_name ?? '?'} avatar={p(id)?.avatar} size={26} />{p(id)?.display_name}</span></td>
                <td className="text-end tabular-nums">{predictionText(round.cards_per_player, r!.predicted_tricks, t)}</td>
                <td className="text-end tabular-nums">{outcomeText(round.cards_per_player, r!.actual_tricks, t)}</td>
                <td className={cn('text-end font-semibold tabular-nums', r!.predicted_tricks === r!.actual_tricks ? 'text-ok' : 'text-bad')}>
                  <span className="inline-flex items-center gap-1">{r!.predicted_tricks === r!.actual_tricks ? <Check className="size-3.5" /> : null}{signed(r!.points_earned)}</span>
                </td>
                <td className="text-end tabular-nums" title={`${r!.score_before} → ${r!.score_after}`}>{r!.score_after}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {tricks.length > 0 && (
        <p className="text-xs text-mute">
          {corrected ? t('round.tricks.original') : t('round.tricks')}: {tricks.map((x) => `${x.trick_number}. ${p(x.winner_player_id)?.display_name}`).join(' · ')}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {showAck && iPlay && (
          <Button size="sm" variant={acked ? 'ghost' : 'outline'} disabled={acked || !online} onClick={() => run(() => api.ackRound(round.id))}>
            <Check className="size-4" />{acked ? t('round.acked') : t('round.ack')}
          </Button>
        )}
        {canCorrect && <Button size="sm" variant="ghost" disabled={!online} onClick={() => setFix(true)}><Pencil className="size-4" />{t('round.correct')}</Button>}
      </div>
      {canCorrect && <CorrectionSheet open={fix} onClose={() => setFix(false)} game={game} round={round} players={players} busy={busy} run={run} />}
    </Card>
  );
}

function CorrectionSheet({
  open, onClose, game, round, players, busy, run,
}: { open: boolean; onClose: () => void; game: DbGame; round: DbRound; players: DbPlayer[]; busy: boolean; run: ReturnType<typeof useAction>['run'] }) {
  const { t } = useI18n();
  const init = () => Object.fromEntries(round.round_results.map((r) => [r.player_id, r.actual_tricks]));
  const [actuals, setActuals] = useState<Record<string, number>>(init);
  const [reason, setReason] = useState('');
  const ids = game.game_players.map((g) => g.player_id);
  const valid = validateActuals(actuals, round.cards_per_player) === 'ok';

  const scored = useMemo(() => {
    if (!valid) return null;
    try { return applyCorrection(completedInputs(game), ids, game.scoring_config, round.id, actuals); } catch { return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actuals, valid, game, round.id]);
  const totals = scored ? currentScores(scored, ids) : null;
  const step = (id: string, d: number) => setActuals((a) => ({ ...a, [id]: Math.min(round.cards_per_player, Math.max(0, (a[id] ?? 0) + d)) }));

  return (
    <Sheet open={open} onClose={() => { setActuals(init()); onClose(); }} title={t('round.correct.title', { n: round.round_number })}>
      <div className="space-y-3">
        <p className="text-sm text-mute">{t('round.correct.hint', { n: round.cards_per_player })}</p>
        {round.round_results.map((r) => {
          const pl = players.find((x) => x.id === r.player_id);
          return (
            <div key={r.id} className="flex items-center gap-2">
              <span className="flex-1 font-medium">{pl?.display_name}<span className="ms-2 text-xs text-mute">({t('round.prediction')} {r.predicted_tricks})</span></span>
              <button aria-label="-" className="grid size-11 place-items-center rounded-xl border border-line" onClick={() => step(r.player_id, -1)}><Minus className="size-4" /></button>
              <span className="w-6 text-center text-lg font-bold tabular-nums">{actuals[r.player_id]}</span>
              <button aria-label="+" className="grid size-11 place-items-center rounded-xl border border-line" onClick={() => step(r.player_id, 1)}><Plus className="size-4" /></button>
            </div>
          );
        })}
        {!valid && <p className="text-sm text-bad">{t('err.actuals_sum_mismatch')}</p>}
        {totals && <p className="text-xs text-mute">{t('round.correct.newTotals')}: {ids.map((id) => `${players.find((x) => x.id === id)?.display_name} ${totals[id]}`).join(' · ')}</p>}
        <textarea
          value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('round.correct.reason')} rows={2}
          className="surface w-full rounded-xl border border-line p-3 text-base"
        />
        <Button block size="lg" loading={busy} disabled={!valid || !scored || !reason.trim()} onClick={async () => {
          if (!scored) return;
          const pts = scored.flatMap((r) => r.results.map((x) => ({ round_id: r.roundId, player_id: x.playerId, points: x.points })));
          const ok = await run(() => api.correctRound(round.id, Object.entries(actuals).map(([player_id, actual]) => ({ player_id, actual })), pts, reason), t('round.correct.done'));
          if (ok !== undefined) onClose();
        }}>{t('round.correct.save')}</Button>
      </div>
    </Sheet>
  );
}
