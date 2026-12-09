import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { Check, EyeOff, Lock, Minus, Plus, RotateCcw, Trophy, Undo2 } from 'lucide-react';
import { useAction, useApp, useGame, useMembers, usePlayers } from '@/hooks/useApp';
import { useI18n } from '@/lib/i18n';
import { api } from '@/services/api';
import type { DbGame, DbPlayer, DbRound } from '@/types/db';
import { Avatar, Badge, Button, Card, Confirm, Sheet, Skeleton } from '@/components/ui/kit';
import { ConnectionBadge, PageHeader } from '@/components/layout/AppShell';
import { QueryErrorState } from '@/components/layout/QueryState';
import { RoundDetail } from '@/components/game/RoundDetail';
import {
  PENALTY_SCORING, buildStory, canRecordTrick, cardsForRound, nextDealer, pointsFor, scoreGame, tallyTricks, validateActuals,
} from '@/features/game';
import { completedInputs, currentRound, eliminationOf, isEliminated, isWithdrawn, isWinner, orderFrom, participantsOf, rulesOf, scoreSorter, seatsOf, sortedRounds } from '@/services/adapters';
import { cn, fmtDuration } from '@/lib/utils';
import { cue } from '@/lib/feedback';
import { PredictionChoice, predictionText } from '@/components/game/PredictionChoice';
import { StoryCard } from '@/components/game/StoryCard';
import { PlayerStatusBadge } from '@/components/game/PlayerStatus';
import { AbandonButton, ArchiveButton, LeaveButton, LobbyEditor, RemoveSeatButton } from '@/components/game/LifecycleActions';

export default function GamePage() {
  const { id } = useParams();
  const { me } = useApp();
  const game = useGame(id);
  const players = usePlayers(me?.group.id);
  const { t } = useI18n();
  // a failed or empty load must not look like an endless loading screen
  if (game.isError && !game.data) return <QueryErrorState error={game.error} onRetry={() => game.refetch()} />;
  if (players.isError && !players.data) return <QueryErrorState error={players.error} onRetry={() => players.refetch()} />;
  if (game.isLoading || !game.data || !players.data) return <div className="space-y-3 p-4"><Skeleton className="h-16" /><Skeleton className="h-64" /></div>;
  const g = game.data;
  const title = g.name ?? t('game.untitled');
  if (g.status === 'lobby') return <Lobby game={g} players={players.data} title={title} />;
  if (g.status === 'finished') return <Results game={g} players={players.data} title={title} />;
  if (g.status === 'abandoned' || g.status === 'cancelled')
    return (<><PageHeader title={title} back="/" /><div className="space-y-4 p-6 text-center"><p className="text-mute">{t(g.status === 'cancelled' ? 'game.cancelled' : 'game.abandoned')}</p><ArchiveButton game={g} /></div></>);
  return <Live game={g} players={players.data} title={title} />;
}

const nm = (ps: DbPlayer[], id: string) => ps.find((p) => p.id === id);

/* ───────────── Lobby ───────────── */
function Lobby({ game, players, title }: { game: DbGame; players: DbPlayer[]; title: string }) {
  const { t } = useI18n();
  const { me, isHost, online } = useApp();
  const { run, busy } = useAction();
  const nav = useNavigate();
  const members = useMembers(me?.group.id);
  const [abandon, setAbandon] = useState(false);
  const seq = game.sequence_config;
  const mine = game.game_players.find((p) => p.player_id === me?.player.id);
  const link = `${location.origin}/g/${game.code}`;
  const seats = [...game.game_players].sort((a, b) => a.seat_order - b.seat_order);

  return (
    <>
      <PageHeader title={title} back="/" right={<ConnectionBadge />} />
      <div className="space-y-4 px-4 py-4">
        <Card className="space-y-3 text-center">
          <p className="text-xs font-semibold uppercase tracking-wide text-mute">{t('lobby.gameCode')}</p>
          <div className="mx-auto w-fit rounded-xl bg-white p-3"><QRCodeSVG value={link} size={140} /></div>
          <p className="font-mono text-3xl font-bold tracking-[0.25em]">{game.code}</p>
        </Card>

        <section className="space-y-2">
          <h2 className="font-bold">{t('lobby.players')}</h2>
          {seats.map((s) => {
            const p = nm(players, s.player_id);
            const hasDevice = members.data?.some((m) => m.player_id === s.player_id);
            return (
              <Card key={s.id} className="flex items-center gap-3 p-3">
                <Avatar name={p?.display_name ?? '?'} avatar={p?.avatar} />
                <span className="flex-1 font-semibold">{p?.display_name}{s.player_id === game.first_dealer_player_id && <span className="ms-2"><Badge tone="gold">{t('game.dealer')}</Badge></span>}</span>
                {game.mode === 'multi' && !hasDevice && <Badge>{t('group.noDevice')}</Badge>}
                {isHost && p && <RemoveSeatButton game={game} player={p} />}
                <Badge tone={s.ready ? 'ok' : 'neutral'}>{s.ready ? t('lobby.ready') : t('lobby.waiting')}</Badge>
              </Card>
            );
          })}
        </section>

        {game.mode === 'multi' && mine && (
          <Button block variant={mine.ready ? 'outline' : 'primary'} size="lg" disabled={!online} onClick={() => run(() => api.setReady(game.id, !mine.ready))}>
            {mine.ready ? t('lobby.notReady') : t('lobby.imReady')}
          </Button>
        )}

        <Card className="space-y-1 text-sm">
          <h2 className="font-bold">{t('rules.title')}</h2>
          <p className="text-mute">{t('rules.summary', { target: game.target_score, winners: game.required_winners })}</p>
        </Card>

        {isHost ? (
          <div className="space-y-2">
            {game.mode === 'multi' && game.game_players.some((p) => !p.ready) && <p className="text-sm text-mute">{t('lobby.notAllReady')}</p>}
            <LobbyEditor game={game} />
            <Button block size="lg" loading={busy} disabled={!online || game.game_players.length < 3} onClick={() => run(() => api.startGame(game.id, cardsForRound(1, seq)))}>{t('lobby.start')}</Button>
            <Button block variant="ghost" onClick={() => setAbandon(true)}>{t('game.abandon')}</Button>
          </div>
        ) : <><p className="text-center text-sm text-mute">{t('lobby.hostStarts')}</p><LeaveButton game={game} /></>}
      </div>
      <Confirm open={abandon} danger title={t('game.abandon')} body={t('game.abandon.body')} confirmLabel={t('game.abandon')} cancelLabel={t('common.cancel')}
        onConfirm={async () => { await run(() => api.abandonGame(game.id)); nav('/'); }} onClose={() => setAbandon(false)} />
    </>
  );
}

/* ───────────── Live ───────────── */
function Live({ game, players, title }: { game: DbGame; players: DbPlayer[]; title: string }) {
  const { t } = useI18n();
  const { me, isHost } = useApp();
  const round = currentRound(game)!;
  const done = sortedRounds(game).filter((r) => r.status === 'completed');
  const last = done.at(-1);
  const seats = [...game.game_players].sort((a, b) => a.seat_order - b.seat_order);
  const submitted = round.prediction_submissions.map((s) => s.player_id);
  const out = eliminationOf(game, round, me?.player.id); // this device's player was eliminated: spectator view

  return (
    <>
      <PageHeader title={title} back="/" right={<ConnectionBadge />} />
      <div className="space-y-4 px-4 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="gold">{t('round.title', { n: round.round_number })}</Badge>
          <Badge>{t('game.cards', { n: round.cards_per_player })}</Badge>
          <Badge>{t('game.dealer')}: {nm(players, round.dealer_player_id)?.display_name}</Badge>
          <Badge>{t('game.target', { n: game.target_score })}</Badge>
        </div>

        <Card className="divide-y divide-line p-0">
          {[...seats].sort(scoreSorter(game)).map((s) => {
            const p = nm(players, s.player_id);
            const out = isEliminated(s);
            return (
              <div key={s.id} className={cn('flex items-center gap-3 p-3', out && 'opacity-50')}>
                <Avatar name={p?.display_name ?? '?'} avatar={p?.avatar} size={36} />
                <span className="flex-1 font-semibold">{p?.display_name}
                  {s.player_id === round.dealer_player_id && <span className="ms-1 text-xs text-gold">●</span>}</span>
                {out && <PlayerStatusBadge player={s} />}
                {!out && round.status === 'predicting' && (submitted.includes(s.player_id) ? <Lock className="size-4 text-ok" aria-label={t('game.submitted')} /> : <span className="text-xs text-mute">…</span>)}
                <span className="w-10 text-end text-xl font-bold tabular-nums">{s.final_score}</span>
              </div>
            );
          })}
        </Card>

        {out && <EliminatedCard game={game} round={round} eliminatedIn={out.round} withdrawn={game.game_players.some((p) => p.player_id === me?.player.id && isWithdrawn(p))} />}
        {!out && round.status === 'predicting' && <PredictionPanel game={game} round={round} players={players} />}
        {!out && round.status === 'revealed' && <RevealPanel game={game} round={round} players={players} />}
        {!out && round.status === 'playing' && <PlayPanel game={game} round={round} players={players} />}

        {last && <RoundDetail game={game} round={last} players={players} canCorrect={isHost} showAck />}
        <LeaveButton game={game} />
        <AbandonButton game={game} />
      </div>
    </>
  );
}

/** Shown instead of the action panels to a player who is out: explains why and follows the round read-only. */
function EliminatedCard({ game, round, eliminatedIn, withdrawn }: { game: DbGame; round: DbRound; eliminatedIn: number; withdrawn: boolean }) {
  const { t } = useI18n();
  const total = participantsOf(game, round).length;
  const progress =
    round.status === 'predicting' ? t('elim.progress.predicting', { done: round.prediction_submissions.length, total })
    : round.status === 'revealed' ? t('elim.progress.revealed')
    : t('elim.progress.playing', { n: round.tricks.length, total: round.cards_per_player });
  return (
    <Card role="status" className="space-y-2 border-bad/40 text-center">
      <p className="text-lg font-bold">{t(withdrawn ? 'withdrawn.title' : 'elim.title')}</p>
      <p className="text-sm text-mute">{withdrawn ? t('withdrawn.body', { n: eliminatedIn + 1 }) : t('elim.body', { target: game.target_score, n: eliminatedIn })}</p>
      <p className="text-sm font-semibold">{progress}</p>
    </Card>
  );
}

function PredictionSelector({ cards, forbidden, onSubmit, busy, label }: { cards: number; forbidden: number | null; onSubmit: (v: number) => void; busy: boolean; label: string }) {
  const { t } = useI18n();
  const { online } = useApp();
  const [v, setV] = useState<number | null>(null);
  return (
    <Card className="space-y-4">
      <div><h3 className="font-bold">{label}</h3>{cards !== 1 && <p className="text-sm text-mute">{t('pred.howMany', { n: cards })}</p>}</div>
      <PredictionChoice cards={cards} forbidden={forbidden} value={v} onChange={setV} />
      <Button block size="lg" loading={busy} disabled={v === null || !online} onClick={() => { if (v === null) return; cue('confirm'); onSubmit(v); }}>{t('pred.confirm')}</Button>
    </Card>
  );
}

function PredictionPanel({ game, round, players }: { game: DbGame; round: DbRound; players: DbPlayer[] }) {
  const { t } = useI18n();
  const { me, isHost, online } = useApp();
  const { run, busy } = useAction();
  const members = useMembers(me?.group.id);
  const [armed, setArmed] = useState(false); // single-device privacy screen
  const [dealerSheet, setDealerSheet] = useState(false);
  const order = orderFrom(game, round);
  const subs = round.prediction_submissions.map((s) => s.player_id);
  const next = order.find((id) => !subs.includes(id)) ?? null;
  const myId = me?.player.id;
  const hasDevice = (id: string) => members.data?.some((m) => m.player_id === id) ?? true;
  const iAmNext = next === myId;
  const hostActs = !!next && isHost && (game.mode === 'single_device' || !hasDevice(next) || game.game_players.some((p) => p.player_id === next && isWithdrawn(p))); // a player who left may no longer answer: the host does it for them
  const canAct = !!next && (iAmNext || hostActs) && (game.mode !== 'single_device' || iAmNext || hostActs);
  const mineSubmitted = myId ? subs.includes(myId) : false;
  const myValue = round.predictions.find((p) => p.player_id === myId)?.predicted_tricks;

  const forb = useQuery({
    queryKey: ['forbidden', round.id, next, subs.length],
    queryFn: () => api.forbiddenPrediction(round.id, next!),
    enabled: canAct && !!next,
  });

  useEffect(() => { setArmed(false); }, [subs.length]);

  const noSubs = subs.length === 0;
  const dealerControl = isHost && noSubs && (
    <Button variant="ghost" size="sm" disabled={!online} onClick={() => setDealerSheet(true)}><RotateCcw className="size-4" />{t('game.changeDealer')}</Button>
  );

  let body: React.ReactNode;
  if (!next) body = null;
  else if (game.mode === 'single_device' && isHost && !armed) {
    const p = nm(players, next);
    body = (
      <Card className="space-y-4 text-center">
        <EyeOff className="mx-auto size-8 text-mute" />
        <p className="text-lg font-bold">{t('pred.passPhone', { name: p?.display_name ?? '' })}</p>
        <p className="text-sm text-mute">{t('pred.passPhone.hint')}</p>
        <Button block size="lg" onClick={() => setArmed(true)}>{t('pred.iAm', { name: p?.display_name ?? '' })}</Button>
      </Card>
    );
  } else if (canAct) {
    const p = nm(players, next);
    body = (
      <PredictionSelector key={next} cards={round.cards_per_player} forbidden={forb.data ?? null} busy={busy}
        label={iAmNext ? t('pred.yourTurn') : t('pred.onBehalf', { name: p?.display_name ?? '' })}
        onSubmit={(v) => run(() => api.submitPrediction(round.id, next, v))} />
    );
  } else if (mineSubmitted) {
    body = (
      <Card className="space-y-1 text-center">
        <Lock className="mx-auto size-7 text-ok" />
        <p className="font-bold">{t('pred.locked')}</p>
        <p className="text-3xl font-bold">{myValue ?? '•'}</p>
        <p className="text-sm text-mute">{t('pred.waitingOthers', { done: subs.length, total: order.length })}</p>
      </Card>
    );
  } else {
    body = (
      <Card className="text-center">
        <p className="font-semibold">{t('pred.waitingFor', { name: nm(players, next)?.display_name ?? '' })}</p>
        <p className="text-sm text-mute">{t('pred.hidden')}</p>
      </Card>
    );
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between"><h2 className="font-bold">{t('pred.title')}</h2>{dealerControl}</div>
      <p className="text-xs text-mute">{t('round.order')}: {order.map((id) => nm(players, id)?.display_name).join(' → ')}</p>
      {body}
      <Sheet open={dealerSheet} onClose={() => setDealerSheet(false)} title={t('game.changeDealer')}>
        <div className="space-y-2">
          {order.map((id) => (
            <button key={id} className="surface flex min-h-14 w-full items-center gap-3 rounded-xl border border-line px-3"
              onClick={async () => { await run(() => api.setDealer(round.id, id)); setDealerSheet(false); }}>
              <Avatar name={nm(players, id)?.display_name ?? '?'} avatar={nm(players, id)?.avatar} size={32} />
              <span className="flex-1 text-start font-semibold">{nm(players, id)?.display_name}</span>
              {id === round.dealer_player_id && <Check className="size-4" />}
            </button>
          ))}
        </div>
      </Sheet>
    </section>
  );
}

function RevealPanel({ game, round, players }: { game: DbGame; round: DbRound; players: DbPlayer[] }) {
  const { t } = useI18n();
  const { isHost, online } = useApp();
  const { run, busy } = useAction();
  const order = orderFrom(game, round);
  const total = round.predictions.reduce((s, p) => s + p.predicted_tricks, 0);
  return (
    <section className="space-y-3">
      <h2 className="font-bold">{t('reveal.title')}</h2>
      <Card className="divide-y divide-line p-0">
        {order.map((id) => (
          <div key={id} className="flex items-center gap-3 p-3">
            <Avatar name={nm(players, id)?.display_name ?? '?'} avatar={nm(players, id)?.avatar} size={34} />
            <span className="flex-1 font-semibold">{nm(players, id)?.display_name}</span>
            <span className="text-2xl font-bold tabular-nums">{(() => { const v = round.predictions.find((p) => p.player_id === id)?.predicted_tricks; return v === undefined ? '?' : predictionText(round.cards_per_player, v, t); })()}</span>
          </div>
        ))}
      </Card>
      <p className="text-center text-sm text-mute">{t('reveal.total', { total, cards: round.cards_per_player })}</p>
      {isHost ? <Button block size="lg" loading={busy} disabled={!online} onClick={() => run(() => api.startPlaying(round.id))}>{t('reveal.start')}</Button>
        : <p className="text-center text-sm text-mute">{t('reveal.hostStarts')}</p>}
    </section>
  );
}

function PlayPanel({ game, round, players }: { game: DbGame; round: DbRound; players: DbPlayer[] }) {
  const { t } = useI18n();
  const { isHost, online } = useApp();
  const { run, busy } = useAction();
  const [quick, setQuick] = useState<Record<string, number>>({});
  const ids = orderFrom(game, round); // only the players still in the game
  const tricks = [...round.tricks].sort((a, b) => a.trick_number - b.trick_number);
  const tally = tallyTricks(tricks.map((x) => x.winner_player_id), ids);
  const live = round.recording_mode === 'live';
  const actuals = live ? tally : Object.fromEntries(ids.map((id) => [id, quick[id] ?? 0]));
  const complete = live ? tricks.length === round.cards_per_player : validateActuals(actuals, round.cards_per_player) === 'ok';
  const pred = (id: string) => round.predictions.find((p) => p.player_id === id)?.predicted_tricks ?? 0;
  const order = orderFrom(game, round);

  const finish = () => run(async () => {
    // rules v2: the DATABASE computes the points from the stored prediction and actual tricks; the client sends none
    const results = ids.map((id) => ({ player_id: id, actual: actuals[id], ...(rulesOf(game) === 1 ? { points: pointsFor(game.scoring_config, round.cards_per_player, pred(id), actuals[id]) } : {}) }));
    return api.completeRound(round.id, results, cardsForRound(round.round_number + 1, game.sequence_config), nextDealer(seatsOf(game), round.dealer_player_id));
  }, t('round.completed'));

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-bold">{live ? t('trick.title') : t('trick.quick')}</h2>
        <Badge tone="gold">{t('trick.progress', { n: tricks.length, total: round.cards_per_player })}</Badge>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {order.map((id) => {
          const p = nm(players, id);
          const btn = (
            <>
              <Avatar name={p?.display_name ?? '?'} avatar={p?.avatar} size={36} />
              <span className="flex-1 truncate text-start font-semibold">{p?.display_name}</span>
              <span className="text-end text-sm tabular-nums"><b className="text-lg">{actuals[id]}</b><span className="text-mute"> / {pred(id)}</span></span>
            </>
          );
          if (!isHost) return <Card key={id} className="flex items-center gap-2 p-2">{btn}</Card>;
          if (live)
            return (
              <button key={id} disabled={busy || !online || !canRecordTrick(tricks.length, round.cards_per_player)}
                onClick={() => run(() => api.recordTrick(round.id, id, tricks.length))}
                className="surface flex min-h-16 items-center gap-2 rounded-xl border border-line p-2 active:scale-[0.97] disabled:opacity-50">{btn}</button>
            );
          return (
            <Card key={id} className="space-y-1 p-2">
              <div className="flex items-center gap-2">{btn}</div>
              <div className="flex justify-end gap-1">
                <button aria-label="-" className="grid size-11 place-items-center rounded-lg border border-line" onClick={() => setQuick((q) => ({ ...q, [id]: Math.max(0, (q[id] ?? 0) - 1) }))}><Minus className="size-4" /></button>
                <button aria-label="+" className="grid size-11 place-items-center rounded-lg border border-line" onClick={() => setQuick((q) => ({ ...q, [id]: Math.min(round.cards_per_player, (q[id] ?? 0) + 1) }))}><Plus className="size-4" /></button>
              </div>
            </Card>
          );
        })}
      </div>

      {live && tricks.length > 0 && (
        <p className="text-xs text-mute">{t('round.tricks')}: {[...tricks].reverse().slice(0, 5).map((x) => `${x.trick_number}. ${nm(players, x.winner_player_id)?.display_name}`).join(' · ')}</p>
      )}
      {!live && !complete && <p className="text-sm text-bad">{t('err.actuals_sum_mismatch')}</p>}

      {isHost && (
        <div className="space-y-2">
          {live && <Button block variant="outline" disabled={tricks.length === 0 || busy || !online} onClick={() => run(() => api.undoTrick(round.id, tricks.length))}><Undo2 className="size-4" />{t('trick.undo')}</Button>}
          <Button block size="lg" loading={busy} disabled={!complete || !online} onClick={finish}><Trophy className="size-5" />{t('round.finish')}</Button>
          {tricks.length === 0 && <Button block variant="ghost" disabled={!online} onClick={() => run(() => api.setRecordingMode(round.id, live ? 'quick' : 'live'))}>{live ? t('trick.switchQuick') : t('trick.switchLive')}</Button>}
        </div>
      )}
    </section>
  );
}

/* ───────────── Results ───────────── */
function Results({ game, players, title }: { game: DbGame; players: DbPlayer[]; title: string }) {
  const { t } = useI18n();
  const { isHost, online } = useApp();
  const { run, busy } = useAction();
  const nav = useNavigate();
  const rounds = sortedRounds(game).filter((r) => r.status === 'completed');
  const ranking = [...game.game_players].sort((a, b) => (a.finish_rank ?? 99) - (b.finish_rank ?? 99));
  const tricks = rounds.reduce((s, r) => s + r.cards_per_player, 0);
  const rematch = async () => {
    const order = [...game.game_players].sort((a, b) => a.seat_order - b.seat_order).map((p) => p.player_id);
    const dealer = nextDealer(seatsOf(game), game.first_dealer_player_id ?? order[0]);
    const r = await run(() => api.createGame({
      groupId: game.group_id, name: game.name ?? '', playerIds: order, dealer, target: game.target_score, required: Math.min(game.required_winners, order.length - 1),
      scoring: game.scoring_config, sequence: game.sequence_config, mode: game.mode, dealerRotation: game.dealer_rotation,
    }));
    if (r) nav(`/game/${r.game_id}`, { replace: true });
  };
  return (
    <>
      <PageHeader title={title} back="/" />
      <div className="space-y-4 px-4 py-4">
        <Card className="space-y-3 bg-emerald-950 text-center text-white">
          <Trophy className="mx-auto size-9 text-gold" />
          <p className="text-xs uppercase tracking-wide text-gold">{t('results.winners')}</p>
          <p className="text-xl font-bold">{ranking.filter((r) => isWinner(game, r)).map((r) => nm(players, r.player_id)?.display_name).join(' · ') || t('results.noWinner')}</p>
        </Card>
        <Card className="divide-y divide-line p-0">
          {ranking.map((r) => (
            <div key={r.id} className="flex items-center gap-3 p-3">
              <span className="w-6 text-center font-bold text-mute">{r.finish_rank}</span>
              <Avatar name={nm(players, r.player_id)?.display_name ?? '?'} avatar={nm(players, r.player_id)?.avatar} size={36} />
              <span className="flex-1 font-semibold">{nm(players, r.player_id)?.display_name}</span>
              {rulesOf(game) === 2 && <PlayerStatusBadge player={r} />}
              {rulesOf(game) === 1 && isWinner(game, r) && r.reached_target_round !== null && <Badge tone="gold">{t('round.title', { n: r.reached_target_round })}</Badge>}
              <span className="text-xl font-bold tabular-nums">{r.final_score}</span>
            </div>
          ))}
        </Card>
        <div className="grid grid-cols-3 gap-3 text-center">
          {[[rounds.length, t('results.rounds')], [tricks, t('results.tricks')], [fmtDuration(game.started_at, game.finished_at), t('results.duration')]].map(([v, l]) => (
            <Card key={String(l)} className="p-3"><p className="text-xl font-bold">{v}</p><p className="text-xs text-mute">{l}</p></Card>
          ))}
        </div>
        <div className="space-y-2">
          {rulesOf(game) === 2 && (
            <StoryCard title={game.name ?? t('game.untitled')} name={(id) => nm(players, id)?.display_name ?? '?'}
              highlights={buildStory(scoreGame(completedInputs(game), seatsOf(game).map((s) => s.playerId), PENALTY_SCORING), seatsOf(game).map((s) => s.playerId), { targetScore: game.target_score, requiredWinners: game.required_winners },
                { finished: true, winners: game.game_players.filter((p) => isWinner(game, p)).map((p) => p.player_id), endedInRound: rounds.at(-1)?.round_number ?? null, left: game.game_players.filter(isWithdrawn).map((p) => p.player_id) })} />
          )}
          <Link to={`/history/${game.id}`}><Button block variant="outline">{t('results.history')}</Button></Link>
          {isHost && <Button block loading={busy} disabled={!online} onClick={rematch}>{t('results.rematch')}</Button>}
          <ArchiveButton game={game} />
          <Link to="/"><Button block variant="ghost">{t('results.home')}</Button></Link>
        </div>
      </div>
    </>
  );
}

export function GameCodeRedirect() {
  const { code } = useParams();
  const nav = useNavigate();
  const { toast, errorMessage } = useApp();
  useEffect(() => {
    api.findGameByCode(code ?? '').then((id) => nav(`/game/${id}`, { replace: true }))
      .catch((e) => { toast(errorMessage(e), 'bad'); nav('/', { replace: true }); });
  }, [code, nav, toast, errorMessage]);
  return <div className="p-6"><Skeleton className="h-24" /></div>;
}

