import type { DbGame, DbGamePlayer, DbRound } from '@/types/db';
import type { HistoryGame, RoundInput, Seat } from '@/features/game';

export const seatsOf = (g: DbGame): Seat[] => g.game_players.map((p) => ({ playerId: p.player_id, seatOrder: p.seat_order }));

export const sortedRounds = (g: DbGame): DbRound[] => [...g.rounds].sort((a, b) => a.round_number - b.round_number);

export const currentRound = (g: DbGame): DbRound | undefined => sortedRounds(g).at(-1);

export const completedInputs = (g: DbGame): RoundInput[] =>
  sortedRounds(g)
    .filter((r) => r.status === 'completed')
    .map((r) => ({
      roundId: r.id,
      roundNumber: r.round_number,
      cardsPerPlayer: r.cards_per_player,
      results: [...r.round_results]
        .sort((a, b) => seatIdx(g, a.player_id) - seatIdx(g, b.player_id))
        .map((x) => ({ playerId: x.player_id, predicted: x.predicted_tricks, actual: x.actual_tricks })),
    }));

const seatIdx = (g: DbGame, pid: string) => g.game_players.find((p) => p.player_id === pid)?.seat_order ?? 0;

export const toHistory = (g: DbGame): HistoryGame => ({
  id: g.id,
  finishedAt: g.finished_at,
  completed: g.status === 'finished',
  playerIds: g.game_players.map((p) => p.player_id),
  rulesVersion: rulesOf(g),
  winners: g.game_players.filter((p) => isWinner(g, p)).map((p) => p.player_id),
  finalScores: Object.fromEntries(g.game_players.map((p) => [p.player_id, p.final_score])),
  rounds: sortedRounds(g)
    .filter((r) => r.status === 'completed')
    .map((r) => ({
      roundNumber: r.round_number,
      results: r.round_results.map((x) => ({
        playerId: x.player_id, predicted: x.predicted_tricks, actual: x.actual_tricks, points: x.points_earned,
      })),
    })),
});

export const rulesOf = (g: DbGame): 1 | 2 => g.rules_version ?? 1;
const eliminatedRound = (p: DbGamePlayer): number | null => p.eliminated_round ?? null;
export const isEliminated = (p: DbGamePlayer): boolean => eliminatedRound(p) !== null;
/** Migration 0005: the player LEFT the game (distinct from being eliminated by score). */
export const isWithdrawn = (p: DbGamePlayer): boolean => p.withdrawn === true;

/** Players who take part in a round: those not eliminated before it (rules v2). Legacy games never eliminate anyone. */
export const participantsOf = (g: DbGame, round: DbRound): DbGamePlayer[] =>
  g.game_players.filter((p) => eliminatedRound(p) === null || eliminatedRound(p)! >= round.round_number);

/**
 * Is `playerId` a player of this game who no longer takes part in `round` (eliminated before it)?
 * Returns the round in which they were eliminated, or null (not a player, or still in the game).
 */
export const eliminationOf = (g: DbGame, round: DbRound, playerId: string | undefined): { round: number } | null => {
  const gp = playerId ? g.game_players.find((p) => p.player_id === playerId) : undefined;
  if (!gp || participantsOf(g, round).some((p) => p.player_id === playerId)) return null;
  return { round: eliminatedRound(gp) ?? 0 };
};

/** Rules v2: the survivors of a finished game. Legacy: players at or above the target. */
export const isWinner = (g: DbGame, p: DbGamePlayer): boolean =>
  g.status === 'finished' && (rulesOf(g) === 2 ? eliminatedRound(p) === null : p.final_score >= g.target_score);

/** Lower is better under rules v2 (penalty points); legacy games rank the other way round. */
export const scoreSorter = (g: DbGame) => (a: { final_score: number }, b: { final_score: number }) =>
  rulesOf(g) === 2 ? a.final_score - b.final_score : b.final_score - a.final_score;

/** Participants of `round` in announcement order: seat order starting at the dealer (the dealer announces first). */
export const orderFrom = (g: DbGame, round: DbRound): string[] => {
  const seats = participantsOf(g, round).sort((a, b) => a.seat_order - b.seat_order).map((p) => p.player_id);
  const i = seats.indexOf(round.dealer_player_id);
  return [...seats.slice(i), ...seats.slice(0, i)];
};
