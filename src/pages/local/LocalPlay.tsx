import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Lock, Minus, Plus, Trophy, Undo2 } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { Avatar, Badge, Button, Card, Confirm } from '@/components/ui/kit';
import { canRecordTrick, tallyTricks, validateActuals } from '@/features/game';
import {
  completeRound, currentRound, nameOf, participantsOf, predictionOrderOf, predictionScreen, recordTrick, scoredRounds, scoresNow, setRecording,
  standings, startPlaying, submitPrediction, timeline, undoTrick, visiblePredictions, type LocalGame,
} from '@/features/local/engine';
import { DarkCard, Handoff, LocalHeader, errText } from './parts';
import { nowIso, useLocalGame } from './useLocalGame';
import { cn, fmtDuration, signed } from '@/lib/utils';
import { cue } from '@/lib/feedback';
import { StoryCard } from '@/components/game/StoryCard';
import { buildStory } from '@/features/game';
import { PredictionChoice, outcomeText, predictionText } from '@/components/game/PredictionChoice';

export default function LocalPlay() {
  const { t } = useI18n();
  const { game, error, saveFailed, apply, discard, clearError } = useLocalGame();
  /** Who has acknowledged "Je suis X" on the hand-off screen. Never persisted: after a refresh nobody holds the phone. */
  const [holder, setHolder] = useState<string | null>(null);
  const [quick, setQuick] = useState<Record<string, number>>({});
  const [abandon, setAbandon] = useState(false);

  if (!game) return <Navigate to="/local" replace />;
  if (game.status === 'finished') return <Results game={game} />;

  const round = currentRound(game);
  const scores = scoresNow(game);
  const eliminated = standings(game).eliminatedInRound;
  const submitted = Object.keys(round.predictions);

  return (
    <>
      <LocalHeader title={game.name || t('game.untitled')} back="/local" />
      <div className="space-y-4 px-4 py-4">
        {saveFailed && <Card className="border-bad/40 text-sm text-bad">{t('local.saveFailed')}</Card>}
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="gold">{t('round.title', { n: round.number })}</Badge>
          <Badge>{t('game.cards', { n: round.cards })}</Badge>
          <Badge>{t('game.dealer')}: {nameOf(game, round.dealerId)}</Badge>
          <Badge>{t('game.target', { n: game.settings.targetScore })}</Badge>
        </div>

        <Card className="divide-y divide-line p-0">
          {[...game.players].sort((a, b) => scores[a.id] - scores[b.id]).map((p) => (
            <div key={p.id} className={cn('flex items-center gap-3 p-3', eliminated[p.id] !== undefined && 'opacity-50')}>
              <Avatar name={p.name} size={36} />
              <span className="flex-1 font-semibold">{p.name}{p.id === round.dealerId && <span className="ms-1 text-xs text-gold">●</span>}</span>
              {eliminated[p.id] !== undefined && <Badge tone="bad">{t('game.eliminatedIn', { n: eliminated[p.id] })}</Badge>}
              {eliminated[p.id] === undefined && round.status === 'predicting' && (submitted.includes(p.id) ? <Lock className="size-4 text-ok" aria-label={t('game.submitted')} /> : <span className="text-xs text-mute">…</span>)}
              <span className="w-10 text-end text-xl font-bold tabular-nums">{scores[p.id]}</span>
            </div>
          ))}
        </Card>

        {error && (
          <p role="alert" className="text-sm text-bad" onClick={clearError}>{errText(t, error)}</p>
        )}

        {round.status === 'predicting' && (() => {
          const screen = predictionScreen(game, holder)!;
          if (screen.kind === 'handoff')
            return <Handoff name={nameOf(game, screen.playerId)} onContinue={() => setHolder(screen.playerId)} />;
          return (
            <Selector
              key={screen.playerId /* a fresh selector per player: the previous selection can never carry over */}
              cards={screen.cards}
              forbidden={screen.forbidden}
              name={nameOf(game, screen.playerId)}
              onSubmit={(v) => { if (apply((g) => submitPrediction(g, screen.playerId, v))) setHolder(null); }}
            />
          );
        })()}

        {round.status === 'revealed' && (
          <section className="space-y-3">
            <h2 className="font-bold">{t('reveal.title')}</h2>
            <Card className="divide-y divide-line p-0">
              {predictionOrderOf(game).map((id) => (
                <div key={id} className="flex items-center gap-3 p-3">
                  <Avatar name={nameOf(game, id)} size={34} />
                  <span className="flex-1 font-semibold">{nameOf(game, id)}</span>
                  <span className="text-2xl font-bold tabular-nums">{predictionText(round.cards, visiblePredictions(round, null)[id], t)}</span>
                </div>
              ))}
            </Card>
            <p className="text-center text-sm text-mute">{t('reveal.total', { total: Object.values(round.predictions).reduce((a, b) => a + b, 0), cards: round.cards })}</p>
            <Button block size="lg" onClick={() => { apply(startPlaying); setQuick({}); }}>{t('reveal.start')}</Button>
          </section>
        )}

        {round.status === 'playing' && (
          <Playing game={game} quick={quick} setQuick={setQuick} apply={apply} />
        )}

        <LastRound game={game} />

        <Button variant="ghost" block onClick={() => setAbandon(true)}>{t('local.discard')}</Button>
      </div>
      <Confirm open={abandon} danger title={t('local.discard')} body={t('local.discard.body')} confirmLabel={t('local.discard')} cancelLabel={t('common.cancel')}
        onConfirm={discard} onClose={() => setAbandon(false)} />
    </>
  );
}

/** Private entry for ONE player. Receives only the round size and the rule-mandated forbidden value. */
function Selector({ cards, forbidden, name, onSubmit }: { cards: number; forbidden: number | null; name: string; onSubmit: (v: number) => void }) {
  const { t } = useI18n();
  const [v, setV] = useState<number | null>(null);
  return (
    <Card className="space-y-4" data-testid="entry">
      <div><h3 className="font-bold">{t('local.entry.title', { name })}</h3>{cards !== 1 && <p className="text-sm text-mute">{t('pred.howMany', { n: cards })}</p>}</div>
      <PredictionChoice cards={cards} forbidden={forbidden} value={v} onChange={setV} />
      <Button block size="lg" disabled={v === null} onClick={() => { if (v === null) return; cue('confirm'); onSubmit(v); }}>{t('local.entry.confirm')}</Button>
    </Card>
  );
}

function Playing({ game, quick, setQuick, apply }: { game: LocalGame; quick: Record<string, number>; setQuick: (q: Record<string, number>) => void; apply: (fn: (g: LocalGame) => LocalGame) => boolean }) {
  const { t } = useI18n();
  const round = currentRound(game);
  const ids = participantsOf(game); // only the players still in the game
  const live = round.recording === 'live';
  const actuals = live ? tallyTricks(round.tricks, ids) : Object.fromEntries(ids.map((id) => [id, quick[id] ?? 0]));
  const complete = live ? round.tricks.length === round.cards : validateActuals(actuals, round.cards) === 'ok';
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-bold">{live ? t('trick.title') : t('trick.quick')}</h2>
        <Badge tone="gold">{t('trick.progress', { n: round.tricks.length, total: round.cards })}</Badge>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {predictionOrderOf(game).map((id) => {
          const inner = (
            <>
              <Avatar name={nameOf(game, id)} size={36} />
              <span className="flex-1 truncate text-start font-semibold">{nameOf(game, id)}</span>
              <span className="text-end text-sm tabular-nums"><b className="text-lg">{outcomeText(round.cards, actuals[id], t)}</b><span className="text-mute"> / {predictionText(round.cards, round.predictions[id], t)}</span></span>
            </>
          );
          return live ? (
            <button key={id} disabled={!canRecordTrick(round.tricks.length, round.cards)} onClick={() => apply((g) => recordTrick(g, id))}
              className="surface flex min-h-16 items-center gap-2 rounded-xl border border-line p-2 active:scale-[0.97] disabled:opacity-50">{inner}</button>
          ) : (
            <Card key={id} className="space-y-1 p-2">
              <div className="flex items-center gap-2">{inner}</div>
              <div className="flex justify-end gap-1">
                <button aria-label="-" className="grid size-11 place-items-center rounded-lg border border-line" onClick={() => setQuick({ ...quick, [id]: Math.max(0, (quick[id] ?? 0) - 1) })}><Minus className="size-4" /></button>
                <button aria-label="+" className="grid size-11 place-items-center rounded-lg border border-line" onClick={() => setQuick({ ...quick, [id]: Math.min(round.cards, (quick[id] ?? 0) + 1) })}><Plus className="size-4" /></button>
              </div>
            </Card>
          );
        })}
      </div>
      {live && round.tricks.length > 0 && (
        <p className="text-xs text-mute">{t('round.tricks')}: {round.tricks.map((w, i) => `${i + 1}. ${nameOf(game, w)}`).join(' · ')}</p>
      )}
      {!live && !complete && <p className="text-sm text-bad">{t('err.actuals_sum_mismatch')}</p>}
      <div className="space-y-2">
        {live && <Button block variant="outline" disabled={round.tricks.length === 0} onClick={() => apply(undoTrick)}><Undo2 className="size-4" />{t('trick.undo')}</Button>}
        <Button block size="lg" disabled={!complete} onClick={() => { if (apply((g) => completeRound(g, nowIso(), live ? undefined : quick))) setQuick({}); }}>
          <Trophy className="size-5" />{t('round.finish')}
        </Button>
        {round.tricks.length === 0 && (
          <Button block variant="ghost" onClick={() => apply((g) => setRecording(g, live ? 'quick' : 'live'))}>{live ? t('trick.switchQuick') : t('trick.switchLive')}</Button>
        )}
      </div>
    </section>
  );
}

/** Public results of the last completed round (all predictions are revealed by then). */
export function RoundTable({ game, roundNumber }: { game: LocalGame; roundNumber: number }) {
  const { t } = useI18n();
  const sr = scoredRounds(game).find((r) => r.roundNumber === roundNumber);
  const round = game.rounds.find((r) => r.number === roundNumber);
  if (!sr || !round) return null;
  return (
    <Card className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-bold">{t('round.title', { n: round.number })}</h3>
        <Badge>{t('game.cards', { n: round.cards })}</Badge>
        <Badge tone="gold">{t('game.dealer')}: {nameOf(game, round.dealerId)}</Badge>
      </div>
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
            {sr.results.map((x) => (
              <tr key={x.playerId} className="border-t border-line">
                <td className="py-2">{nameOf(game, x.playerId)}</td>
                <td className="text-end tabular-nums">{predictionText(round.cards, x.predicted, t)}</td>
                <td className="text-end tabular-nums">{outcomeText(round.cards, x.actual, t)}</td>
                <td className={cn('text-end font-semibold tabular-nums', x.predicted === x.actual ? 'text-ok' : 'text-bad')}>{signed(x.points)}</td>
                <td className="text-end tabular-nums">{x.scoreAfter}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {round.recording === 'live' && round.tricks.length > 0 && (
        <p className="text-xs text-mute">{t('round.tricks')}: {round.tricks.map((w, i) => `${i + 1}. ${nameOf(game, w)}`).join(' · ')}</p>
      )}
    </Card>
  );
}

function LastRound({ game }: { game: LocalGame }) {
  const done = game.rounds.filter((r) => r.status === 'completed');
  const last = done[done.length - 1];
  return last ? <RoundTable game={game} roundNumber={last.number} /> : null;
}

function Results({ game }: { game: LocalGame }) {
  const { t } = useI18n();
  const end = standings(game);
  const done = game.rounds.filter((r) => r.status === 'completed');
  return (
    <>
      <LocalHeader title={game.name || t('game.untitled')} back="/local" />
      <div className="space-y-4 px-4 py-4">
        <DarkCard className="space-y-3 text-center">
          <Trophy className="mx-auto size-9 text-gold" />
          <p className="text-xs uppercase tracking-wide text-gold">{t('results.winners')}</p>
          <p className="text-xl font-bold">{end.winners.map((id) => nameOf(game, id)).join(' · ') || t('results.noWinner')}</p>
        </DarkCard>
        <Card className="divide-y divide-line p-0">
          {end.ranking.map((r) => (
            <div key={r.playerId} className="flex items-center gap-3 p-3">
              <span className="w-6 text-center font-bold text-mute">{r.rank}</span>
              <Avatar name={nameOf(game, r.playerId)} size={36} />
              <span className="flex-1 font-semibold">{nameOf(game, r.playerId)}</span>
              {r.status === 'eliminated' && <Badge tone="bad">{t('game.eliminatedIn', { n: r.eliminatedInRound ?? 0 })}</Badge>}
              <span className="text-xl font-bold tabular-nums">{r.score}</span>
            </div>
          ))}
        </Card>
        <div className="grid grid-cols-3 gap-3 text-center">
          {[[done.length, t('results.rounds')], [done.reduce((s, r) => s + r.cards, 0), t('results.tricks')], [fmtDuration(game.createdAt, game.finishedAt), t('results.duration')]].map(([v, l]) => (
            <Card key={String(l)} className="p-3"><p className="text-xl font-bold">{v}</p><p className="text-xs text-mute">{l}</p></Card>
          ))}
        </div>
        <div className="space-y-2">
          <StoryCard title={game.name || t('game.untitled')} name={(id) => nameOf(game, id)}
            highlights={buildStory(timeline(game).scored, game.players.map((p) => p.id), { targetScore: game.settings.targetScore, requiredWinners: game.settings.requiredWinners })} />
          <Link to={`/local/history/${game.id}`}><Button block variant="outline">{t('results.history')}</Button></Link>
          <Link to="/local/new"><Button block>{t('local.new')}</Button></Link>
          <Link to="/local"><Button block variant="ghost">{t('results.home')}</Button></Link>
        </div>
      </div>
    </>
  );
}
