import { describe, expect, it } from 'vitest';
import {
  PENALTY_SCORING, currentScores, evaluateElimination, headToHead, isScoringReady, nextActiveDealer, penaltyDelta, pointsFor,
  computePlayerStats, scoreGame, type HistoryGame, type ScoredRound,
} from '@/features/game';

const d = penaltyDelta;
const seats = ['A', 'B', 'C', 'D'].map((playerId, seatOrder) => ({ playerId, seatOrder }));

describe('penalty scoring (rules v2)', () => {
  it('normal rounds: absolute difference between prediction and actual tricks', () => {
    expect([d(4, 2, 2), d(4, 2, 3), d(4, 2, 1), d(4, 2, 4), d(4, 2, 0)]).toEqual([0, 1, 1, 2, 2]);
    expect(d(5, 0, 0)).toBe(0);
  });
  it('exactly one card: predicting a win and winning = −1; every other combination is the plain difference', () => {
    expect([d(1, 1, 1), d(1, 1, 0), d(1, 0, 1), d(1, 0, 0)]).toEqual([-1, 1, 1, 0]);
    expect(d(2, 1, 1)).toBe(0); // no bonus with 2 cards
  });
  it('is the only mode: no confirmation gate, same function used everywhere', () => {
    expect(isScoringReady(PENALTY_SCORING)).toBe(true);
    expect(pointsFor(PENALTY_SCORING, 1, 1, 1)).toBe(-1);
    expect(pointsFor(PENALTY_SCORING, 3, 0, 2)).toBe(2);
  });
  it('cumulative: 0 +2 +1 −1 = 2; a one-card win from 0 gives −1; nothing is clamped at zero', () => {
    const r = (n: number, cards: number, predicted: number, actual: number) => ({
      roundId: `r${n}`, roundNumber: n, cardsPerPlayer: cards, results: [{ playerId: 'A', predicted, actual }],
    });
    const run = (rounds: ReturnType<typeof r>[]) => currentScores(scoreGame(rounds, ['A'], PENALTY_SCORING), ['A']).A;
    expect(run([r(1, 5, 2, 4), r(2, 4, 2, 3), r(3, 1, 1, 1)])).toBe(2);
    expect(run([r(1, 1, 1, 1)])).toBe(-1);
    expect(run([r(1, 1, 1, 1), r(2, 1, 1, 1)])).toBe(-2);
    const scored = scoreGame([r(1, 1, 1, 1)], ['A'], PENALTY_SCORING);
    expect(scored[0].results[0]).toMatchObject({ points: -1, scoreBefore: 0, scoreAfter: -1 });
  });
  it('new players always start at 0 and an absent player keeps their score', () => {
    expect(currentScores(scoreGame([], ['A', 'B'], PENALTY_SCORING), ['A', 'B'])).toEqual({ A: 0, B: 0 });
    const rounds = [{ roundId: 'r1', roundNumber: 1, cardsPerPlayer: 3, results: [{ playerId: 'A', predicted: 0, actual: 2 }] }];
    expect(currentScores(scoreGame(rounds, ['A', 'B'], PENALTY_SCORING), ['A', 'B'])).toEqual({ A: 2, B: 0 });
  });
});

const mk = (n: number, after: Record<string, number>): ScoredRound => ({
  roundId: `r${n}`, roundNumber: n, cardsPerPlayer: 3,
  results: Object.entries(after).map(([playerId, scoreAfter]) => ({ playerId, predicted: 0, actual: 0, points: 0, scoreBefore: 0, scoreAfter })),
});
const order = ['A', 'B', 'C', 'D'];
const cfg = { targetScore: 10, requiredWinners: 2 };
const ids = (s: ReturnType<typeof evaluateElimination>) => s.ranking.map((r) => r.playerId);

describe('direct elimination', () => {
  it('nobody out: the game goes on, ranking is ascending (lower is better)', () => {
    const s = evaluateElimination([mk(1, { A: 4, B: 0, C: 2, D: -1 })], order, cfg);
    expect(s.finished).toBe(false);
    expect(ids(s)).toEqual(['D', 'B', 'C', 'A']); // −1 < 0 < 2 < 4
    expect(s.ranking.every((r) => r.status === 'active')).toBe(true);
    expect(s.winners).toEqual([]);
  });
  it('one player reaching the target is eliminated, the others play on (3 active > 2 required)', () => {
    const s = evaluateElimination([mk(1, { A: 10, B: 3, C: 1, D: 2 })], order, cfg);
    expect(s.finished).toBe(false);
    expect(s.eliminatedInRound).toEqual({ A: 1 });
    expect(s.survivors).toEqual(['C', 'D', 'B']); // ascending score (lower is better)
    expect(ids(s)).toEqual(['C', 'D', 'B', 'A']); // survivors by score, then the eliminated
  });
  it('the game ends when only required_winners players remain; they win, ranked by ascending score', () => {
    const s = evaluateElimination([mk(1, { A: 10, B: 3, C: 1, D: 2 }), mk(2, { B: 12, C: 2, D: 4 })], order, cfg);
    expect(s.finished).toBe(true);
    expect(s.endedInRound).toBe(2);
    expect(s.winners).toEqual(['C', 'D']);
    expect(s.ranking.map((r) => [r.playerId, r.rank, r.status])).toEqual([['C', 1, 'winner'], ['D', 2, 'winner'], ['B', 3, 'eliminated'], ['A', 4, 'eliminated']]);
    expect(s.ranking.find((r) => r.playerId === 'B')!.eliminatedInRound).toBe(2);
  });
  it('simultaneous eliminations are evaluated together after the round (4 → 2 at once)', () => {
    const s = evaluateElimination([mk(1, { A: 11, B: 10, C: 2, D: 5 })], order, cfg);
    expect(s.finished).toBe(true);
    expect(s.eliminatedInRound).toEqual({ A: 1, B: 1 });
    expect(s.winners).toEqual(['C', 'D']);
    expect(s.ranking.map((r) => r.rank)).toEqual([1, 2, 3, 4]); // A (11) vs B (10): same round → ascending score → B then A
    expect(ids(s)).toEqual(['C', 'D', 'B', 'A']);
  });
  it('rule B edge: simultaneous eliminations leaving fewer than required winners → only the survivor(s) win, possibly nobody', () => {
    const one = evaluateElimination([mk(1, { A: 11, B: 12, C: 10, D: 3 })], order, cfg);
    expect(one.finished).toBe(true);
    expect(one.winners).toEqual(['D']);
    const none = evaluateElimination([mk(1, { A: 11, B: 12, C: 10, D: 14 })], order, cfg);
    expect(none.finished).toBe(true);
    expect(none.winners).toEqual([]);
    expect(none.survivors).toEqual([]);
  });
  it('an eliminated player never returns: a later −1 cannot reinstate them', () => {
    const s = evaluateElimination([mk(1, { A: 10, B: 3, C: 1, D: 2 }), mk(2, { A: 9, B: 4, C: 2, D: 3 })], order, cfg);
    expect(s.eliminatedInRound).toEqual({ A: 1 });
    expect(s.ranking.find((r) => r.playerId === 'A')!.status).toBe('eliminated');
    expect(s.survivors).not.toContain('A');
  });
  it('equal scores share the same rank, with no arbitrary tiebreak (winners and eliminated alike)', () => {
    const s = evaluateElimination([mk(1, { A: 10, B: 10, C: 2, D: 2 })], order, cfg);
    expect(s.finished).toBe(true);
    expect(s.ranking.map((r) => [r.playerId, r.rank])).toEqual([['C', 1], ['D', 1], ['A', 3], ['B', 3]]);
  });
  it('the eliminated are ranked by elimination round (later first), then score', () => {
    const s = evaluateElimination([mk(1, { A: 11, B: 3, C: 2, D: 1 }), mk(2, { B: 10, C: 3, D: 2 }), mk(3, { C: 12, D: 3 })], order, { targetScore: 10, requiredWinners: 1 });
    expect(s.finished).toBe(true);
    expect(s.winners).toEqual(['D']);
    expect(ids(s)).toEqual(['D', 'C', 'B', 'A']); // C out in round 3, B in 2, A in 1
  });
  it('threshold and winners count are configurable', () => {
    expect(evaluateElimination([mk(1, { A: 5, B: 1, C: 1, D: 1 })], order, { targetScore: 5, requiredWinners: 3 }).finished).toBe(true);
    expect(evaluateElimination([mk(1, { A: 5, B: 1, C: 1, D: 1 })], order, { targetScore: 6, requiredWinners: 3 }).finished).toBe(false);
  });
});

describe('dealer rotation with eliminated players', () => {
  it('passes to the next ACTIVE player clockwise, including when the dealer was eliminated', () => {
    expect(nextActiveDealer(seats, 'A', ['A', 'B', 'C', 'D'])).toBe('B');
    expect(nextActiveDealer(seats, 'A', ['A', 'C', 'D'])).toBe('C'); // B out
    expect(nextActiveDealer(seats, 'D', ['B', 'C'])).toBe('B'); // wraps; dealer D itself eliminated
    expect(nextActiveDealer(seats, 'B', ['B'])).toBe('B'); // only one left: comes back to them
    expect(nextActiveDealer(seats, 'B', [])).toBeNull();
  });
});

describe('statistics follow the penalty direction and the rules version', () => {
  const g = (id: string, rulesVersion: 1 | 2, fin: Record<string, number>): HistoryGame => ({
    id, rulesVersion, completed: true, finishedAt: `2026-01-0${id}`, playerIds: Object.keys(fin), winners: [],
    finalScores: fin, rounds: [{ roundNumber: 1, results: Object.keys(fin).map((p) => ({ playerId: p, predicted: 1, actual: 1, points: fin[p] })) }],
  });
  const games = [g('1', 2, { A: 4, B: 9 }), g('2', 2, { A: 1, B: 0 }), g('3', 1, { A: 30, B: 2 })];
  it('lower is better, and legacy v1 games are excluded from the aggregates', () => {
    const a = computePlayerStats('A', games);
    expect(a.gamesPlayed).toBe(2);
    expect(a.bestGameScore).toBe(1); // minimum of 4 and 1, the v1 game (30) ignored
    expect(a.bestRoundPoints).toBe(1);
    expect(headToHead('A', 'B', games)).toMatchObject({ sharedGames: 2, winsA: 1, winsB: 1 }); // A better in g1 (4<9), B better in g2 (0<1)
  });
});
