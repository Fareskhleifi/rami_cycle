import { describe, expect, it } from 'vitest';
import { buildStory, penaltyDelta, type ScoredRound } from '@/features/game';

const seats = ['A', 'B', 'C'];
/** rounds: [cards, {id: [predicted, actual]}] */
function game(rs: [number, Record<string, [number, number]>][]): ScoredRound[] {
  const score: Record<string, number> = { A: 0, B: 0, C: 0 };
  return rs.map(([cards, r], i) => ({
    roundId: `r${i + 1}`, roundNumber: i + 1, cardsPerPlayer: cards,
    results: Object.entries(r).map(([playerId, [predicted, actual]]) => {
      const points = penaltyDelta(cards, predicted, actual); const scoreBefore = score[playerId]; score[playerId] += points;
      return { playerId, predicted, actual, points, scoreBefore, scoreAfter: score[playerId] };
    }),
  }));
}

describe('Match Story: only what was recorded', () => {
  it('empty game has no highlights', () => expect(buildStory([], seats, { targetScore: 10, requiredWinners: 1 })).toEqual([]));

  it('unfinished game: no winner, no decisive round, no closest finish', () => {
    const s = buildStory(game([[3, { A: [1, 1], B: [2, 0], C: [0, 0] }]]), seats, { targetScore: 10, requiredWinners: 1 });
    expect(s.map((h) => h.kind)).not.toContain('winner');
    expect(s.map((h) => h.kind)).not.toContain('decisive');
    expect(s.find((h) => h.kind === 'accuracy')).toMatchObject({ playerIds: ['A', 'C'], exact: 1, rounds: 1 });
  });

  it('finished game: winner, first elimination, decisive round, one-card record, streak', () => {
    const s = buildStory(game([
      [1, { A: [1, 1], B: [0, 0], C: [0, 0] }],        // A −1 (one-card win), B 0, C 0
      [4, { A: [2, 2], B: [1, 3], C: [0, 4] }],        // B +2, C +4
      [4, { A: [1, 1], B: [4, 0], C: [4, 0] }],        // B +4 → 6 ; C +4 → 8
      [4, { A: [0, 0], B: [2, 4], C: [4, 0] }],        // B +2 → 8 ; C +4 → 12 eliminated (round 4)
      [4, { A: [1, 1], B: [0, 4] }],                   // B +4 → 12 eliminated (round 5) → only A left
    ]), seats, { targetScore: 10, requiredWinners: 1 });
    const by = Object.fromEntries(s.map((h) => [h.kind, h]));
    expect(by.winner).toEqual({ kind: 'winner', playerIds: ['A'] });
    expect(by.firstElimination).toEqual({ kind: 'firstElimination', playerId: 'C', round: 4 });
    expect(by.decisive).toEqual({ kind: 'decisive', round: 5 });
    expect(by.oneCard).toEqual({ kind: 'oneCard', playerIds: ['A'], count: 1 });
    expect(by.streak).toMatchObject({ playerIds: ['A'], length: 5 });
    expect(by.accuracy).toMatchObject({ playerIds: ['A'] });
  });

  it('nobody survives: "noWinner", never an invented winner', () => {
    const s = buildStory(game([[4, { A: [0, 4], B: [0, 4], C: [0, 4] }], [4, { A: [0, 4], B: [0, 4], C: [0, 4] }], [4, { A: [0, 4], B: [0, 4], C: [0, 4] }]]), seats, { targetScore: 10, requiredWinners: 1 });
    expect(s.map((h) => h.kind)).toContain('noWinner');
    expect(s.map((h) => h.kind)).not.toContain('winner');
  });

  it('is deterministic', () => {
    const g = game([[3, { A: [1, 1], B: [2, 0], C: [0, 0] }]]);
    expect(buildStory(g, seats, { targetScore: 10, requiredWinners: 1 })).toEqual(buildStory(g, seats, { targetScore: 10, requiredWinners: 1 }));
  });
});

describe('Match Story with players who LEFT (server-recorded outcome)', () => {
  const g = game([[5, { A: [0, 5], B: [0, 0], C: [0, 0] }], [5, { A: [0, 0], B: [0, 5], C: [0, 0] }]]);
  it('without the recorded outcome the scores alone cannot tell the game is over', () => {
    expect(buildStory(g, seats, { targetScore: 10, requiredWinners: 1 }).map((h) => h.kind)).not.toContain('winner');
  });
  it('with it: the recorded winner and last round are reported; a player who left is never "first eliminated"', () => {
    const s = buildStory(g, seats, { targetScore: 5, requiredWinners: 1 }, { finished: true, winners: ['C'], endedInRound: 2, left: ['A', 'B'] });
    expect(s.find((h) => h.kind === 'winner')).toEqual({ kind: 'winner', playerIds: ['C'] });
    expect(s.find((h) => h.kind === 'decisive')).toEqual({ kind: 'decisive', round: 2 });
    expect(s.map((h) => h.kind)).not.toContain('firstElimination');
    expect(s.map((h) => h.kind)).not.toContain('closest');
  });
});
