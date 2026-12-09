import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { eliminationOf, participantsOf } from '@/services/adapters';
import { isNotFoundError } from '@/components/layout/QueryState';
import type { DbGame, DbRound } from '@/types/db';

describe('R1 — cards keep their background utilities', () => {
  it('.surface lives in @layer components, so Tailwind bg-* utilities can override it', () => {
    const css = readFileSync('src/styles/index.css', 'utf8');
    const at = css.indexOf('.surface {');
    expect(at).toBeGreaterThan(-1);
    const before = css.slice(0, at);
    // the closest opening brace before the rule must be the `@layer components {` block
    expect(before.lastIndexOf('@layer components')).toBeGreaterThan(before.lastIndexOf('}'));
    // and no second, unlayered .surface rule exists
    expect(css.match(/\.surface\s*\{/g)).toHaveLength(1);
  });
});

describe('R2 — not-found vs connectivity errors', () => {
  it('classifies an empty single-row result (deleted / hidden by RLS) as not found, everything else as retryable', () => {
    expect(isNotFoundError(new Error('JSON object requested, multiple (or no) rows returned'))).toBe(true);
    expect(isNotFoundError(new Error('PGRST116'))).toBe(true);
    expect(isNotFoundError(new Error('not found'))).toBe(true);
    expect(isNotFoundError(new Error('Failed to fetch'))).toBe(false);
    expect(isNotFoundError(undefined)).toBe(false);
  });
});

describe('R3 — an eliminated player is recognised as out of the current round', () => {
  const player = (id: string, seat: number, eliminated: number | null) =>
    ({ id: `gp${id}`, game_id: 'g', player_id: id, seat_order: seat, starting_score: 0, final_score: 0, ready: true, reached_target_round: null, finish_rank: null, eliminated_round: eliminated });
  const game = { id: 'g', rules_version: 2, game_players: [player('A', 0, null), player('B', 1, 1), player('C', 2, 3), player('D', 3, null)] } as unknown as DbGame;
  const round = (n: number) => ({ id: `r${n}`, round_number: n, dealer_player_id: 'A' }) as unknown as DbRound;

  it('a player eliminated in round 1 is out of round 2 onwards, with the elimination round', () => {
    expect(eliminationOf(game, round(2), 'B')).toEqual({ round: 1 });
    expect(eliminationOf(game, round(5), 'B')).toEqual({ round: 1 });
  });
  it('a player eliminated in round 3 still took part in round 3 (elimination applies after the round)', () => {
    expect(eliminationOf(game, round(3), 'C')).toBeNull();
    expect(eliminationOf(game, round(4), 'C')).toEqual({ round: 3 });
  });
  it('active players, unknown players and a missing viewer are never "out"', () => {
    expect(eliminationOf(game, round(2), 'A')).toBeNull();
    expect(eliminationOf(game, round(2), 'Z')).toBeNull();
    expect(eliminationOf(game, round(2), undefined)).toBeNull();
  });
  it('participants of a round exclude the players eliminated before it', () => {
    expect(participantsOf(game, round(2)).map((p) => p.player_id).sort()).toEqual(['A', 'C', 'D']);
    expect(participantsOf(game, round(4)).map((p) => p.player_id).sort()).toEqual(['A', 'D']);
  });
});
