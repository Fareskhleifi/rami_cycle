import {
  allSubmitted, canRecordTrick, cardsForRound, currentScores, evaluateGameEnd, forbiddenValue, isScoringReady,
  nextBidder as nextBidderOf, nextDealer, predictionOrder, scoreGame, tallyTricks, validateActuals,
  validatePlayerCount, validatePrediction, validateSequence,
  type Id, type RoundInput, type RoundSequenceConfig, type ScoringConfig, type Seat,
} from '@/features/game';

/**
 * Pass-and-play engine. Pure and synchronous: NO network, NO Supabase, NO React.
 * Every rule comes from `@/features/game` (the same functions the online game uses); this file only
 * orchestrates them the way the database functions do online (turn order, reveal, trick log, round completion).
 * The app never deals cards: the deck is physical, so the only private information is a player's prediction.
 */
export const LOCAL_VERSION = 1;

export type RoundStatus = 'predicting' | 'revealed' | 'playing' | 'completed';

export interface LocalPlayer { id: Id; name: string }
export interface LocalSettings {
  targetScore: number;
  requiredWinners: number;
  sequence: RoundSequenceConfig;
  scoring: ScoringConfig;
  firstDealerId: Id;
}
export interface LocalRound {
  number: number;
  cards: number;
  dealerId: Id;
  status: RoundStatus;
  recording: 'live' | 'quick';
  /** Filled in prediction order. NEVER shown to other players before the reveal (see visiblePredictions). */
  predictions: Record<Id, number>;
  /** Winner of each trick, in order (live mode). */
  tricks: Id[];
  /** Set when the round is completed. */
  actuals?: Record<Id, number>;
}
export interface LocalGame {
  version: typeof LOCAL_VERSION;
  id: string;
  name: string;
  createdAt: string;
  finishedAt: string | null;
  status: 'in_progress' | 'finished';
  players: LocalPlayer[]; // array order = seating order (clockwise)
  settings: LocalSettings;
  rounds: LocalRound[];
}

export type LocalErrorCode =
  | 'player_count_invalid' | 'name_required' | 'name_taken' | 'target_invalid' | 'required_invalid'
  | 'sequence_invalid' | 'scoring_not_configured' | 'dealer_not_in_game'
  | 'game_finished' | 'round_not_predicting' | 'round_not_revealed' | 'round_not_playing'
  | 'out_of_range' | 'already_submitted' | 'not_your_turn' | 'sum_equals_cards' | 'unknown_player'
  | 'wrong_recording_mode' | 'tricks_already_recorded' | 'too_many_tricks' | 'no_tricks' | 'tricks_incomplete'
  | 'invalid_value' | 'sum_mismatch';

export class LocalGameError extends Error {
  constructor(public code: LocalErrorCode) {
    super(code);
  }
}
const fail = (code: LocalErrorCode): never => { throw new LocalGameError(code); };

// ───────────── queries ─────────────

export const playerIds = (g: LocalGame): Id[] => g.players.map((p) => p.id);
export const seatsOf = (g: LocalGame): Seat[] => g.players.map((p, i) => ({ playerId: p.id, seatOrder: i }));
export const currentRound = (g: LocalGame): LocalRound => g.rounds[g.rounds.length - 1];
export const nameOf = (g: LocalGame, id: Id): string => g.players.find((p) => p.id === id)?.name ?? '?';
export const predictionOrderOf = (g: LocalGame, r: LocalRound = currentRound(g)): Id[] => predictionOrder(seatsOf(g), r.dealerId);

/** The player who must announce now (dealer first, then clockwise), or null when not predicting. */
export function nextBidder(g: LocalGame): Id | null {
  const r = currentRound(g);
  if (g.status !== 'in_progress' || r.status !== 'predicting') return null;
  return nextBidderOf(predictionOrderOf(g, r), Object.keys(r.predictions));
}

/** The single value the last bidder may not announce (sum of all predictions must differ from the cards). */
export function forbiddenFor(g: LocalGame, playerId: Id): number | null {
  const r = currentRound(g);
  return forbiddenValue({ cardsPerPlayer: r.cards, order: predictionOrderOf(g, r), submitted: r.predictions }, playerId);
}

const completedInputs = (g: LocalGame): RoundInput[] =>
  g.rounds
    .filter((r) => r.status === 'completed')
    .map((r) => ({
      roundId: `r${r.number}`,
      roundNumber: r.number,
      cardsPerPlayer: r.cards,
      results: g.players.map((p) => ({ playerId: p.id, predicted: r.predictions[p.id], actual: r.actuals![p.id] })),
    }));

/** Scores are always derived from the recorded results (never stored cumulatively). */
export const scoredRounds = (g: LocalGame) => scoreGame(completedInputs(g), playerIds(g), g.settings.scoring);
export const scoresNow = (g: LocalGame): Record<Id, number> => currentScores(scoredRounds(g), playerIds(g));
export const standings = (g: LocalGame) =>
  evaluateGameEnd(scoredRounds(g), playerIds(g), { targetScore: g.settings.targetScore, requiredWinners: g.settings.requiredWinners });

// ───────────── privacy ─────────────

/**
 * What `viewerId` may see. Before the reveal, a player sees at most their OWN prediction; with nobody
 * holding the device (viewerId = null, i.e. a hand-off screen) nothing at all. After the reveal, everyone sees all.
 */
export function visiblePredictions(r: LocalRound, viewerId: Id | null): Record<Id, number> {
  if (r.status !== 'predicting') return { ...r.predictions };
  return viewerId !== null && viewerId in r.predictions ? { [viewerId]: r.predictions[viewerId] } : {};
}

export type PredictionScreen =
  | { kind: 'handoff'; playerId: Id }
  | { kind: 'entry'; playerId: Id; cards: number; forbidden: number | null };

/**
 * The only seam the prediction UI renders from. Nobody's value is ever part of it: a hand-off names the next
 * player and nothing else; the entry screen carries the round size and the rule-mandated forbidden value.
 * `holderId` is who has acknowledged "I am X" on the hand-off screen (null after any refresh/switch).
 */
export function predictionScreen(g: LocalGame, holderId: Id | null): PredictionScreen | null {
  const next = nextBidder(g);
  if (next === null) return null;
  if (holderId !== next) return { kind: 'handoff', playerId: next };
  return { kind: 'entry', playerId: next, cards: currentRound(g).cards, forbidden: forbiddenFor(g, next) };
}

// ───────────── commands (immutable) ─────────────

export interface NewLocalGameInput {
  name: string;
  playerNames: string[];
  targetScore: number;
  requiredWinners: number;
  sequence: RoundSequenceConfig;
  scoring: ScoringConfig;
  firstDealerIndex: number;
}

export function createLocalGame(input: NewLocalGameInput, id: string, nowIso: string): LocalGame {
  const names = input.playerNames.map((n) => n.trim());
  if (validatePlayerCount(names.length) !== 'ok') fail('player_count_invalid');
  if (names.some((n) => n === '' || n.length > 30)) fail('name_required');
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) fail('name_taken');
  if (validateSequence(input.sequence) !== null) fail('sequence_invalid');
  if (!Number.isInteger(input.targetScore) || input.targetScore < 1) fail('target_invalid');
  if (!Number.isInteger(input.requiredWinners) || input.requiredWinners < 1 || input.requiredWinners > names.length) fail('required_invalid');
  // same gate as online: no real game before the host configured AND confirmed the scoring rules
  if (!isScoringReady(input.scoring, input.sequence.minCards, input.sequence.maxCards)) fail('scoring_not_configured');
  if (!Number.isInteger(input.firstDealerIndex) || input.firstDealerIndex < 0 || input.firstDealerIndex >= names.length) fail('dealer_not_in_game');

  const players: LocalPlayer[] = names.map((name, i) => ({ id: `p${i + 1}`, name }));
  const dealerId = players[input.firstDealerIndex].id;
  return {
    version: LOCAL_VERSION,
    id,
    name: input.name.trim(),
    createdAt: nowIso,
    finishedAt: null,
    status: 'in_progress',
    players,
    settings: {
      targetScore: input.targetScore,
      requiredWinners: input.requiredWinners,
      sequence: input.sequence,
      scoring: input.scoring,
      firstDealerId: dealerId,
    },
    rounds: [newRound(1, cardsForRound(1, input.sequence), dealerId)],
  };
}

const newRound = (number: number, cards: number, dealerId: Id): LocalRound => ({
  number, cards, dealerId, status: 'predicting', recording: 'live', predictions: {}, tricks: [],
});

const replaceCurrent = (g: LocalGame, r: LocalRound): LocalGame => ({ ...g, rounds: [...g.rounds.slice(0, -1), r] });
const active = (g: LocalGame): LocalRound => {
  if (g.status !== 'in_progress') fail('game_finished');
  return currentRound(g);
};

export function submitPrediction(g: LocalGame, playerId: Id, value: number): LocalGame {
  const r = active(g);
  if (r.status !== 'predicting') fail('round_not_predicting');
  const order = predictionOrderOf(g, r);
  const v = validatePrediction({ cardsPerPlayer: r.cards, order, submitted: r.predictions }, playerId, value);
  if (!v.ok) fail(v.error);
  const predictions = { ...r.predictions, [playerId]: value };
  const status: RoundStatus = allSubmitted(order, Object.keys(predictions)) ? 'revealed' : 'predicting';
  return replaceCurrent(g, { ...r, predictions, status });
}

export function startPlaying(g: LocalGame): LocalGame {
  const r = active(g);
  if (r.status !== 'revealed') fail('round_not_revealed');
  return replaceCurrent(g, { ...r, status: 'playing' });
}

export function setRecording(g: LocalGame, mode: 'live' | 'quick'): LocalGame {
  const r = active(g);
  if (r.status !== 'playing') fail('round_not_playing');
  if (r.tricks.length > 0) fail('tricks_already_recorded');
  return replaceCurrent(g, { ...r, recording: mode });
}

export function recordTrick(g: LocalGame, winnerId: Id): LocalGame {
  const r = active(g);
  if (r.status !== 'playing') fail('round_not_playing');
  if (r.recording !== 'live') fail('wrong_recording_mode');
  if (!playerIds(g).includes(winnerId)) fail('unknown_player');
  if (!canRecordTrick(r.tricks.length, r.cards)) fail('too_many_tricks');
  return replaceCurrent(g, { ...r, tricks: [...r.tricks, winnerId] });
}

export function undoTrick(g: LocalGame): LocalGame {
  const r = active(g);
  if (r.status !== 'playing') fail('round_not_playing');
  if (r.tricks.length === 0) fail('no_tricks');
  return replaceCurrent(g, { ...r, tricks: r.tricks.slice(0, -1) });
}

/**
 * Completes the round (live: from the trick log; quick: from `quickActuals`), scores it with the shared engine and
 * either ends the game (shared end condition) or opens the next round (clockwise dealer, ping-pong card count).
 */
export function completeRound(g: LocalGame, nowIso: string, quickActuals?: Record<Id, number>): LocalGame {
  const r = active(g);
  if (r.status !== 'playing') fail('round_not_playing');
  const ids = playerIds(g);
  let actuals: Record<Id, number>;
  if (r.recording === 'live') {
    if (r.tricks.length !== r.cards) fail('tricks_incomplete');
    actuals = tallyTricks(r.tricks, ids);
  } else {
    actuals = Object.fromEntries(ids.map((id) => [id, quickActuals?.[id] ?? 0]));
    const check = validateActuals(actuals, r.cards);
    if (check !== 'ok') fail(check);
  }
  const done: LocalGame = replaceCurrent(g, { ...r, actuals, status: 'completed' });
  if (standings(done).finished) return { ...done, status: 'finished', finishedAt: nowIso };
  const next = newRound(r.number + 1, cardsForRound(r.number + 1, g.settings.sequence), nextDealer(seatsOf(g), r.dealerId));
  return { ...done, rounds: [...done.rounds, next] };
}
