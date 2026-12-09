import { describe, expect, it } from 'vitest';
import { GAME_MODES, MODE_AVAILABLE, USES_PHYSICAL_CARDS, modeOfDb } from '@/features/game/modes';
import { penaltyDelta } from '@/features/game';
import { createLocalGame } from '@/features/local/engine';

describe('game modes', () => {
  it('three explicit modes; real-card modes never depend on virtual card data', () => {
    expect([...GAME_MODES]).toEqual(['physical_table', 'local_pass_and_play', 'online_virtual']);
    expect(USES_PHYSICAL_CARDS('physical_table') && USES_PHYSICAL_CARDS('local_pass_and_play')).toBe(true);
    expect(USES_PHYSICAL_CARDS('online_virtual')).toBe(false);
    expect(modeOfDb('multi')).toBe('physical_table');
  });
  it('online_virtual is honestly flagged as not available', () => {
    expect(MODE_AVAILABLE).toEqual({ physical_table: true, local_pass_and_play: true, online_virtual: false });
  });
  it('shared scoring: the same scenario scores identically whatever the mode (one domain function)', () => {
    const cases: [number, number, number, number][] = [[1, 1, 1, -1], [1, 0, 0, 0], [1, 1, 0, 1], [1, 0, 1, 1], [4, 2, 0, 2], [3, 3, 3, 0]];
    for (const [cards, p, a, d] of cases) expect(penaltyDelta(cards, p, a)).toBe(d);
    expect(typeof createLocalGame).toBe('function');
  });
});
