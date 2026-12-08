import type { DbGame, DbRound } from '@/types/db';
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
  winners: g.status === 'finished' ? g.game_players.filter((p) => p.final_score >= g.target_score).map((p) => p.player_id) : [],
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

/** Seat order starting at `dealer` (dealer announces first). */
export const orderFrom = (g: DbGame, dealer: string): string[] => {
  const seats = [...g.game_players].sort((a, b) => a.seat_order - b.seat_order).map((p) => p.player_id);
  const i = seats.indexOf(dealer);
  return [...seats.slice(i), ...seats.slice(0, i)];
};
