import { describe, expect, it } from 'vitest';
import { isEliminated, isWinner, isWithdrawn, participantsOf } from '@/services/adapters';
import type { DbGame, DbGamePlayer, DbRound } from '@/types/db';

const gp = (id: string, extra: Partial<DbGamePlayer> = {}): DbGamePlayer => ({ id, game_id: 'g', player_id: id, seat_order: 0, starting_score: 0, final_score: 0, ready: true, reached_target_round: null, finish_rank: null, ...extra });
const game = (players: DbGamePlayer[], status: DbGame['status'] = 'in_progress') => ({ status, rules_version: 2, target_score: 10, game_players: players } as unknown as DbGame);
const round = (n: number) => ({ round_number: n } as DbRound);

describe('withdrawn players (migration 0005)', () => {
  it('"A quitté" is distinct from eliminated, yet both are out of later rounds', () => {
    const a = gp('A', { withdrawn: true, eliminated_round: 1 });
    const c = gp('C', { eliminated_round: 1 });
    expect(isWithdrawn(a)).toBe(true);
    expect(isWithdrawn(c)).toBe(false);
    expect(isEliminated(a) && isEliminated(c)).toBe(true);
    const g = game([a, c, gp('T')]);
    expect(participantsOf(g, round(1)).map((p) => p.id)).toEqual(['A', 'C', 'T']); // still counted in the round they left
    expect(participantsOf(g, round(2)).map((p) => p.id)).toEqual(['T']);
  });
  it('a withdrawn player can never be a winner', () => {
    expect(isWinner(game([gp('A', { withdrawn: true, eliminated_round: 3 })], 'finished'), gp('A', { withdrawn: true, eliminated_round: 3 }))).toBe(false);
  });
  it('databases without migration 0005 (no withdrawn column) are unaffected', () => {
    expect(isWithdrawn(gp('A'))).toBe(false);
  });
});
