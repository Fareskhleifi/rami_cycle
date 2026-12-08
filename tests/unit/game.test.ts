import { describe, expect, it } from 'vitest';
import {
  allSubmitted, applyCorrection, availablePredictions, canRecordTrick, cardsForRound, computePlayerStats,
  currentScores, evaluateGameEnd, forbiddenValue, headToHead, isScoringReady, nextDealer, pointsFor,
  predictionOrder, scoreGame, sequencePreview, tallyTricks, validateActuals, validatePlayerCount,
  validatePrediction, ScoringNotConfiguredError,
  type HistoryGame, type RoundInput, type ScoringConfig,
} from '@/features/game';

const seats = ['A', 'B', 'C', 'D'].map((playerId, seatOrder) => ({ playerId, seatOrder }));
const formula: ScoringConfig = { mode: 'formula', confirmed: true, exactPoints: 3, wrongPoints: 0, penaltyPerTrick: 1 };

describe('round sequence', () => {
  it('defaults to 5 4 3 2 1 2 3 4 5 4 3 2 1', () => {
    expect(sequencePreview(13)).toEqual([5, 4, 3, 2, 1, 2, 3, 4, 5, 4, 3, 2, 1]);
  });
  it('honours config and ascending start', () => {
    const c = { minCards: 2, maxCards: 4, initialDirection: 'asc' as const, mode: 'pingpong' as const };
    expect(sequencePreview(7, c)).toEqual([2, 3, 4, 3, 2, 3, 4]);
    expect(cardsForRound(9, { ...c, minCards: 3, maxCards: 3 })).toBe(3);
  });
  it('rejects bad config', () => {
    expect(() => cardsForRound(1, { minCards: 4, maxCards: 2, initialDirection: 'desc', mode: 'pingpong' })).toThrow();
  });
});

describe('dealer + players', () => {
  it('rotates clockwise and wraps', () => {
    expect(nextDealer(seats, 'A')).toBe('B');
    expect(nextDealer(seats, 'D')).toBe('A');
  });
  it('dealer opens predictions', () => {
    expect(predictionOrder(seats, 'C')).toEqual(['C', 'D', 'A', 'B']);
  });
  it('validates 3..6 players', () => {
    expect(validatePlayerCount(2)).toBe('too_few');
    expect(validatePlayerCount(3)).toBe('ok');
    expect(validatePlayerCount(6)).toBe('ok');
    expect(validatePlayerCount(7)).toBe('too_many');
  });
});

describe('predictions', () => {
  const order = ['A', 'B', 'C', 'D'];
  it('last bidder cannot make the sum equal the cards', () => {
    const ctx = { cardsPerPlayer: 4, order, submitted: { A: 2, B: 0, C: 1 } };
    expect(forbiddenValue(ctx, 'D')).toBe(1);
    expect(validatePrediction(ctx, 'D', 1)).toEqual({ ok: false, error: 'sum_equals_cards' });
    expect(validatePrediction(ctx, 'D', 2)).toEqual({ ok: true });
    expect(availablePredictions(ctx, 'D').filter((x) => !x.allowed).map((x) => x.value)).toEqual([1]);
  });
  it('no restriction when forbidden value is out of range', () => {
    expect(forbiddenValue({ cardsPerPlayer: 2, order, submitted: { A: 2, B: 2, C: 1 } }, 'D')).toBeNull();
  });
  it('restriction does not apply before the last bidder', () => {
    expect(forbiddenValue({ cardsPerPlayer: 4, order, submitted: { A: 2 } }, 'B')).toBeNull();
  });
  it('enforces range, turn and locking', () => {
    const ctx = { cardsPerPlayer: 3, order, submitted: { A: 1 } };
    expect(validatePrediction(ctx, 'B', 4)).toEqual({ ok: false, error: 'out_of_range' });
    expect(validatePrediction(ctx, 'B', -1)).toEqual({ ok: false, error: 'out_of_range' });
    expect(validatePrediction(ctx, 'C', 1)).toEqual({ ok: false, error: 'not_your_turn' });
    expect(validatePrediction(ctx, 'A', 2)).toEqual({ ok: false, error: 'already_submitted' });
    expect(validatePrediction(ctx, 'Z', 1)).toEqual({ ok: false, error: 'unknown_player' });
  });
  it('detects when all predictions are in', () => {
    expect(allSubmitted(order, ['A', 'B', 'C'])).toBe(false);
    expect(allSubmitted(order, ['D', 'C', 'B', 'A'])).toBe(true);
  });
});

describe('tricks and results', () => {
  it('counts tricks and caps recording', () => {
    expect(tallyTricks(['A', 'B', 'A', 'C'], ['A', 'B', 'C', 'D'])).toEqual({ A: 2, B: 1, C: 1, D: 0 });
    expect(canRecordTrick(3, 4)).toBe(true);
    expect(canRecordTrick(4, 4)).toBe(false);
  });
  it('quick entry must sum to the cards', () => {
    expect(validateActuals({ A: 2, B: 1, C: 1, D: 0 }, 4)).toBe('ok');
    expect(validateActuals({ A: 2, B: 1, C: 0, D: 0 }, 4)).toBe('sum_mismatch');
    expect(validateActuals({ A: 5, B: -1, C: 0, D: 0 }, 4)).toBe('invalid_value');
  });
});

describe('scoring engine', () => {
  it('refuses to score while unconfigured', () => {
    expect(() => pointsFor({ mode: 'unconfigured' }, 3, 1, 1)).toThrow(ScoringNotConfiguredError);
    expect(isScoringReady({ mode: 'unconfigured' })).toBe(false);
    expect(isScoringReady({ ...formula, confirmed: false } as ScoringConfig)).toBe(false);
    expect(isScoringReady(formula)).toBe(true);
  });
  it('formula: exact, wrong and per-trick penalty', () => {
    expect(pointsFor(formula, 4, 2, 2)).toBe(3);
    expect(pointsFor(formula, 4, 2, 0)).toBe(-2);
  });
  it('matrix: values per round size, errors on missing cell, completeness check', () => {
    const m: ScoringConfig = { mode: 'matrix', confirmed: true, matrix: { '1': { '0:0': 1, '0:1': -1, '1:0': -2, '1:1': 5 } } };
    expect(pointsFor(m, 1, 1, 1)).toBe(5);
    expect(() => pointsFor(m, 2, 0, 0)).toThrow();
    expect(isScoringReady(m, 1, 1)).toBe(true);
    expect(isScoringReady(m, 1, 2)).toBe(false);
  });
  const rounds: RoundInput[] = [
    { roundId: 'r1', roundNumber: 1, cardsPerPlayer: 2, results: [
      { playerId: 'A', predicted: 2, actual: 2 }, { playerId: 'B', predicted: 1, actual: 0 }, { playerId: 'C', predicted: 0, actual: 0 }] },
    { roundId: 'r2', roundNumber: 2, cardsPerPlayer: 1, results: [
      { playerId: 'A', predicted: 0, actual: 0 }, { playerId: 'B', predicted: 1, actual: 1 }, { playerId: 'C', predicted: 1, actual: 0 }] },
  ];
  it('keeps before/after cumulative scores reproducibly', () => {
    const s = scoreGame(rounds, ['A', 'B', 'C'], formula);
    expect(s[0].results.map((x) => x.points)).toEqual([3, -1, 3]);
    expect(s[1].results[0]).toMatchObject({ scoreBefore: 3, scoreAfter: 6 });
    expect(currentScores(s, ['A', 'B', 'C'])).toEqual({ A: 6, B: 2, C: 2 });
    expect(scoreGame(rounds, ['A', 'B', 'C'], formula)).toEqual(s);
  });
  it('correction recalculates everything downstream', () => {
    const s = applyCorrection(rounds, ['A', 'B', 'C'], formula, 'r1', { A: 1, B: 1, C: 0 });
    expect(s[0].results.map((x) => x.points)).toEqual([-1, 3, 3]);
    expect(currentScores(s, ['A', 'B', 'C'])).toEqual({ A: 2, B: 6, C: 2 });
    expect(() => applyCorrection(rounds, ['A', 'B', 'C'], formula, 'r1', { A: 1, B: 1, C: 1 })).toThrow();
  });
});

describe('game end', () => {
  const mk = (n: number, after: Record<string, number>) => ({
    roundId: `r${n}`, roundNumber: n, cardsPerPlayer: 1,
    results: Object.entries(after).map(([playerId, scoreAfter]) => ({ playerId, predicted: 0, actual: 0, points: 0, scoreBefore: 0, scoreAfter })),
  });
  const cfg = { targetScore: 10, requiredWinners: 2 };
  const order = ['A', 'B', 'C', 'D'];
  it('does not end until the second player reaches the target', () => {
    const r = evaluateGameEnd([mk(1, { A: 10, B: 4, C: 2, D: 0 })], order, cfg);
    expect(r.finished).toBe(false);
    expect(r.qualifiers).toEqual([]); // winners are only decided when the game ends
    expect(r.reachedInRound).toEqual({ A: 1 });
  });
  it('a player who reached the target but fell back below it is not a winner', () => {
    const r = evaluateGameEnd([mk(1, { A: 10, B: 4, C: 2, D: 0 }), mk(2, { A: 8, B: 10, C: 11, D: 1 })], order, cfg);
    expect(r.finished).toBe(true);
    expect(r.qualifiers).toEqual(['C', 'B']); // same arrival round: higher score first
    expect(r.ranking.map((x) => x.playerId)).toEqual(['C', 'B', 'A', 'D']);
  });
  it('ends when the 2nd player reaches it and keeps order of arrival', () => {
    const r = evaluateGameEnd([mk(1, { A: 10, B: 4, C: 2, D: 0 }), mk(2, { A: 11, B: 12, C: 3, D: 1 })], order, cfg);
    expect(r.finished).toBe(true);
    expect(r.qualifiers).toEqual(['A', 'B']);
    expect(r.ranking.map((x) => x.playerId)).toEqual(['A', 'B', 'C', 'D']);
  });
  it('handles several players reaching it in the same round', () => {
    const r = evaluateGameEnd([mk(1, { A: 10, B: 12, C: 11, D: 0 })], order, cfg);
    expect(r.finished).toBe(true);
    expect(r.qualifiers).toEqual(['B', 'C', 'A']);
  });
  it('honours a custom target and winner count', () => {
    const r = evaluateGameEnd([mk(1, { A: 5, B: 1, C: 0, D: 0 })], order, { targetScore: 5, requiredWinners: 1 });
    expect(r.finished).toBe(true);
  });
});

describe('history statistics', () => {
  const g = (id: string, players: string[], winners: string[], fin: Record<string, number>, completed = true): HistoryGame => ({
    id, completed, finishedAt: `2026-01-0${id}`, playerIds: players, winners, finalScores: fin,
    rounds: [{ roundNumber: 1, results: players.map((p, i) => ({ playerId: p, predicted: i, actual: i === 0 ? 1 : i, points: fin[p] })) }],
  });
  const games = [g('1', ['A', 'B', 'C', 'D'], ['A', 'B'], { A: 11, B: 10, C: 3, D: 1 }),
    g('2', ['A', 'C', 'E'], ['C', 'E'], { A: 4, C: 10, E: 12 }), g('3', ['A', 'B'], [], { A: 0, B: 0 }, false)];
  it('keeps a player history across different groupings and ignores unfinished games', () => {
    const a = computePlayerStats('A', games);
    expect(a.gamesPlayed).toBe(2);
    expect(a.gamesWon).toBe(1);
    expect(a.rounds).toBe(2);
    expect(a.totalTricks).toBe(2);
    expect(a.predictionAccuracy).toBe(0);
    expect(a.avgPredictionError).toBe(1);
    expect(a.bestGameScore).toBe(4); // lower is better (rules v2)
    expect(computePlayerStats('Z', games).gamesPlayed).toBe(0);
  });
  it('head-to-head only uses shared finished games', () => {
    expect(headToHead('A', 'C', games)).toMatchObject({ sharedGames: 2, winsA: 1, winsB: 1 });
    expect(headToHead('A', 'B', games).sharedGames).toBe(1);
  });
});
