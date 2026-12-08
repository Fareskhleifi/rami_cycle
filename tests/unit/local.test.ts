import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as shared from '@/features/game';
import { DEFAULT_SEQUENCE, UNCONFIGURED_SCORING, scoreGame, type ScoringConfig } from '@/features/game';
import {
  LocalGameError, completeRound, createLocalGame, currentRound, forbiddenFor, nextBidder, nameOf, playerIds,
  predictionOrderOf, predictionScreen, recordTrick, scoredRounds, scoresNow, setRecording, standings, startPlaying,
  submitPrediction, undoTrick, visiblePredictions, type LocalGame, type NewLocalGameInput,
} from '@/features/local/engine';
import {
  KEYS, archiveFinished, clearCurrent, loadCurrent, loadDefaults, loadHistory, saveCurrent, saveDefaults, type StorageLike,
} from '@/features/local/storage';

const T0 = '2026-01-01T00:00:00.000Z';
const formula: ScoringConfig = { mode: 'formula', confirmed: true, exactPoints: 10, wrongPoints: 0, penaltyPerTrick: 2 };
const input = (over: Partial<NewLocalGameInput> = {}): NewLocalGameInput => ({
  name: 'Soirée', playerNames: ['Ana', 'Ben', 'Cy', 'Dee'], targetScore: 10, requiredWinners: 2,
  sequence: DEFAULT_SEQUENCE, scoring: formula, firstDealerIndex: 0, ...over,
});
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof LocalGameError ? e.code : 'other'; } return 'none'; };
const predictAll = (g: LocalGame, vals: number[]) => vals.reduce((acc, v) => submitPrediction(acc, nextBidder(acc)!, v), g);
const tricks = (g: LocalGame, winners: string[]) => winners.reduce((acc, w) => recordTrick(acc, w), g);

/** Round 1 of the default 4-player game: Ana 2/2, Ben 0/2, Cy 1/1, Dee 1/0 → +10 −4 +10 −2 (Ana and Cy reach 10). */
const playRound1 = (g: LocalGame) =>
  completeRound(tricks(startPlaying(predictAll(g, [2, 0, 1, 1])), ['p1', 'p2', 'p1', 'p2', 'p3']), T0);

class MemStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

describe('1-2 creation, player count and order', () => {
  it('accepts 3 to 6 players and refuses anything else (same constraint as online)', () => {
    for (const n of [3, 4, 5, 6]) expect(createLocalGame(input({ playerNames: Array.from({ length: n }, (_, i) => `P${i}`) }), 'g', T0).players).toHaveLength(n);
    expect(code(() => createLocalGame(input({ playerNames: ['A', 'B'] }), 'g', T0))).toBe('player_count_invalid');
    expect(code(() => createLocalGame(input({ playerNames: Array.from({ length: 7 }, (_, i) => `P${i}`) }), 'g', T0))).toBe('player_count_invalid');
  });
  it('validates names, settings and requires CONFIRMED scoring (no silent default)', () => {
    expect(code(() => createLocalGame(input({ playerNames: ['A', ' a ', 'C'] }), 'g', T0))).toBe('name_taken');
    expect(code(() => createLocalGame(input({ playerNames: ['A', '', 'C'] }), 'g', T0))).toBe('name_required');
    expect(code(() => createLocalGame(input({ requiredWinners: 9 }), 'g', T0))).toBe('required_invalid');
    expect(code(() => createLocalGame(input({ targetScore: 0 }), 'g', T0))).toBe('target_invalid');
    expect(code(() => createLocalGame(input({ firstDealerIndex: 4 }), 'g', T0))).toBe('dealer_not_in_game');
    expect(code(() => createLocalGame(input({ scoring: UNCONFIGURED_SCORING }), 'g', T0))).toBe('scoring_not_configured');
    expect(code(() => createLocalGame(input({ scoring: { ...formula, confirmed: false } as ScoringConfig }), 'g', T0))).toBe('scoring_not_configured');
  });
  it('keeps the seating order; the dealer opens the announcements clockwise; round 1 uses the first card count', () => {
    const g = createLocalGame(input({ playerNames: ['Ana', 'Ben', 'Cy', 'Dee'], firstDealerIndex: 2 }), 'g', T0);
    expect(g.players.map((p) => p.name)).toEqual(['Ana', 'Ben', 'Cy', 'Dee']);
    expect(predictionOrderOf(g).map((id) => nameOf(g, id))).toEqual(['Cy', 'Dee', 'Ana', 'Ben']);
    expect(currentRound(g)).toMatchObject({ number: 1, cards: 5, dealerId: 'p3', status: 'predicting' });
  });
});

describe('3-6 switching players, privacy, reveal, forbidden value', () => {
  const g0 = () => createLocalGame(input(), 'g', T0);

  it('hands the device over in announcement order and refuses out-of-turn or repeated submissions', () => {
    let g = g0();
    expect(nextBidder(g)).toBe('p1');
    expect(code(() => submitPrediction(g, 'p2', 0))).toBe('not_your_turn');
    g = submitPrediction(g, 'p1', 2);
    expect(nextBidder(g)).toBe('p2');
    expect(code(() => submitPrediction(g, 'p1', 1))).toBe('already_submitted');
    expect(code(() => submitPrediction(g, 'p2', 6))).toBe('out_of_range');
  });

  it('never exposes a prediction on a hand-off screen, nor to another player, before the reveal', () => {
    let g = predictAll(g0(), [2, 0]); // Ana 2, Ben 0 are hidden; Cy is next
    expect(predictionScreen(g, null)).toEqual({ kind: 'handoff', playerId: 'p3' });
    expect(JSON.stringify(predictionScreen(g, null))).not.toMatch(/"(2|0)"|predictions/);
    expect(visiblePredictions(currentRound(g), null)).toEqual({});
    expect(visiblePredictions(currentRound(g), 'p3')).toEqual({}); // Cy has not announced: sees nothing
    expect(visiblePredictions(currentRound(g), 'p1')).toEqual({ p1: 2 }); // only their own, never Ben's
    // a stale holder (someone else still marked as holding the phone) is NOT the next player: hand-off again
    expect(predictionScreen(g, 'p1')).toEqual({ kind: 'handoff', playerId: 'p3' });
    // entry screen carries only the round size and the rule-mandated forbidden value
    const entry = predictionScreen(g, 'p3');
    expect(entry).toEqual({ kind: 'entry', playerId: 'p3', cards: 5, forbidden: null });
    g = submitPrediction(g, 'p3', 1);
    expect(predictionScreen(g, 'p3')).toEqual({ kind: 'handoff', playerId: 'p4' }); // right after submitting: next hand-off
  });

  it('applies the last-bidder rule: sum of predictions can never equal the cards', () => {
    const g = predictAll(g0(), [2, 0, 1]); // sum 3 of 5 → the last bidder may not say 2
    expect(forbiddenFor(g, 'p4')).toBe(2);
    expect(predictionScreen(g, 'p4')).toMatchObject({ kind: 'entry', forbidden: 2 });
    expect(code(() => submitPrediction(g, 'p4', 2))).toBe('sum_equals_cards');
    expect(forbiddenFor(predictAll(g0(), [2, 0]), 'p3')).toBeNull(); // not the last bidder: no restriction
  });

  it('reveals everything only once the last player has announced', () => {
    const before = predictAll(g0(), [2, 0, 1]);
    expect(currentRound(before).status).toBe('predicting');
    const after = submitPrediction(before, 'p4', 1);
    expect(currentRound(after).status).toBe('revealed');
    expect(visiblePredictions(currentRound(after), null)).toEqual({ p1: 2, p2: 0, p3: 1, p4: 1 });
    expect(nextBidder(after)).toBeNull();
    expect(code(() => submitPrediction(after, 'p1', 1))).toBe('round_not_predicting');
  });
});

describe('7-9 tricks, scoring, final ranking', () => {
  it('records tricks, undoes the last one and never exceeds the card count', () => {
    let g = startPlaying(predictAll(createLocalGame(input(), 'g', T0), [2, 0, 1, 1]));
    expect(code(() => recordTrick(createLocalGame(input(), 'g', T0), 'p1'))).toBe('round_not_playing');
    g = tricks(g, ['p1', 'p2', 'p1', 'p2', 'p3']);
    expect(currentRound(g).tricks).toHaveLength(5);
    expect(code(() => recordTrick(g, 'p1'))).toBe('too_many_tricks');
    g = undoTrick(g);
    expect(currentRound(g).tricks).toEqual(['p1', 'p2', 'p1', 'p2']);
    expect(code(() => completeRound(g, T0))).toBe('tricks_incomplete');
    expect(code(() => recordTrick(g, 'zz'))).toBe('unknown_player');
  });

  it('quick entry must add up to the cards and produces the same result as live tracking', () => {
    const base = startPlaying(predictAll(createLocalGame(input(), 'g', T0), [2, 0, 1, 1]));
    const quick = setRecording(base, 'quick');
    expect(code(() => recordTrick(quick, 'p1'))).toBe('wrong_recording_mode');
    expect(code(() => completeRound(quick, T0, { p1: 2, p2: 2, p3: 1, p4: 1 }))).toBe('sum_mismatch');
    expect(code(() => completeRound(quick, T0, { p1: 9, p2: 0, p3: 0, p4: 0 }))).toBe('invalid_value');
    const a = completeRound(quick, T0, { p1: 2, p2: 2, p3: 1, p4: 0 });
    const b = playRound1(createLocalGame(input(), 'g', T0));
    expect(scoresNow(a)).toEqual(scoresNow(b));
    expect(code(() => setRecording(tricks(base, ['p1']), 'quick'))).toBe('tricks_already_recorded');
  });

  it('scores with the shared engine and keeps score before/after per round', () => {
    const g = playRound1(createLocalGame(input(), 'g', T0));
    expect(scoresNow(g)).toEqual({ p1: 10, p2: -4, p3: 10, p4: -2 });
    const viaShared = scoreGame(
      [{ roundId: 'x', roundNumber: 1, cardsPerPlayer: 5, results: [
        { playerId: 'p1', predicted: 2, actual: 2 }, { playerId: 'p2', predicted: 0, actual: 2 },
        { playerId: 'p3', predicted: 1, actual: 1 }, { playerId: 'p4', predicted: 1, actual: 0 }] }],
      playerIds(g), formula);
    expect(scoredRounds(g)[0].results).toEqual(viaShared[0].results);
    expect(scoredRounds(g)[0].results[1]).toMatchObject({ points: -4, scoreBefore: 0, scoreAfter: -4 });
  });

  it('ends the game when the required players reach the target and ranks them (same rule as online)', () => {
    const g = playRound1(createLocalGame(input(), 'g', T0));
    expect(g.status).toBe('finished');
    expect(g.finishedAt).toBe(T0);
    expect(standings(g).qualifiers).toEqual(['p1', 'p3']);
    expect(standings(g).ranking.map((r) => r.playerId)).toEqual(['p1', 'p3', 'p4', 'p2']);
    expect(g.rounds).toHaveLength(1); // no extra round after the end
    expect(code(() => submitPrediction(g, 'p1', 0))).toBe('game_finished');
  });

  it('opens the next round with the ping-pong card count and the clockwise dealer when the game goes on', () => {
    const g = playRound1(createLocalGame(input({ targetScore: 30 }), 'g', T0));
    expect(g.status).toBe('in_progress');
    expect(currentRound(g)).toMatchObject({ number: 2, cards: 4, dealerId: 'p2', status: 'predicting' });
    expect(nextBidder(g)).toBe('p2');
    expect(scoresNow(g)).toEqual({ p1: 10, p2: -4, p3: 10, p4: -2 });
  });
});

describe('10 persistence: save, restore, corruption, versions, separate history', () => {
  it('saves an unfinished game and restores it identically (and lands on a hand-off, not mid-entry)', () => {
    const s = new MemStorage();
    const g = predictAll(createLocalGame(input({ targetScore: 30 }), 'g', T0), [2, 0]);
    expect(saveCurrent(s, g)).toBe(true);
    const back = loadCurrent(s);
    expect(back.problem).toBe('none');
    expect(back.game).toEqual(g);
    expect(predictionScreen(back.game!, null)).toEqual({ kind: 'handoff', playerId: 'p3' }); // after a refresh nobody holds the phone
    expect(KEYS.current).toBe('rc.local.v1.current');
  });
  it('quarantines corrupted, tampered or outdated payloads instead of crashing or silently using them', () => {
    const s = new MemStorage();
    s.setItem(KEYS.current, '{not json');
    expect(loadCurrent(s)).toEqual({ game: null, problem: 'corrupt' });
    expect(s.getItem(KEYS.current)).toBeNull();
    expect(JSON.parse(s.getItem(KEYS.quarantine)!).why).toBe('corrupt');

    const g = createLocalGame(input(), 'g', T0);
    s.setItem(KEYS.current, JSON.stringify({ ...g, version: 99 }));
    expect(loadCurrent(s).problem).toBe('outdated');
    s.setItem(KEYS.current, JSON.stringify({ ...g, players: g.players.slice(0, 2) })); // schema-invalid
    expect(loadCurrent(s).problem).toBe('corrupt');
    const tampered = structuredClone(g);
    tampered.rounds[0].predictions = { p1: 99 }; // outside the round's range
    s.setItem(KEYS.current, JSON.stringify(tampered));
    expect(loadCurrent(s).problem).toBe('corrupt');
    expect(loadCurrent(new MemStorage())).toEqual({ game: null, problem: 'none' });
  });
  it('archives finished games in a separate local history and clears the current game', () => {
    const s = new MemStorage();
    const g = playRound1(createLocalGame(input(), 'g1', T0));
    saveCurrent(s, g);
    expect(archiveFinished(s, g)).toBe(true);
    expect(loadCurrent(s).game).toBeNull();
    expect(loadHistory(s).map((x) => x.id)).toEqual(['g1']);
    archiveFinished(s, g); // idempotent
    expect(loadHistory(s)).toHaveLength(1);
    expect(archiveFinished(s, createLocalGame(input(), 'g2', T0))).toBe(false); // unfinished games are never archived
    expect(KEYS.history).not.toMatch(/online/);
    s.setItem(KEYS.history, 'garbage');
    expect(loadHistory(s)).toEqual([]);
  });
  it('remembers the last scoring settings only locally and falls back safely', () => {
    const s = new MemStorage();
    expect(loadDefaults(s).scoring).toEqual(UNCONFIGURED_SCORING);
    saveDefaults(s, { targetScore: 12, requiredWinners: 1, sequence: DEFAULT_SEQUENCE, scoring: formula });
    expect(loadDefaults(s)).toMatchObject({ targetScore: 12, requiredWinners: 1 });
    s.setItem(KEYS.defaults, '{"targetScore":"x"}');
    expect(loadDefaults(s).scoring).toEqual(UNCONFIGURED_SCORING);
  });
});

describe('11 a whole local game makes no network call', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('plays across rounds, saves, finishes and archives without fetch/WebSocket/XHR', () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', (...a: unknown[]) => { calls.push('fetch ' + String(a[0])); throw new Error('network used'); });
    vi.stubGlobal('WebSocket', class { constructor(u: string) { calls.push('ws ' + u); throw new Error('network used'); } });
    vi.stubGlobal('XMLHttpRequest', class { constructor() { calls.push('xhr'); throw new Error('network used'); } });
    const s = new MemStorage();

    // game A: continues over two rounds (target out of reach), saved after every action
    let a = createLocalGame(input({ targetScore: 30 }), 'a', T0);
    saveCurrent(s, a);
    a = playRound1(a);
    saveCurrent(s, a);
    expect(currentRound(a).number).toBe(2);
    expect(loadCurrent(s).game).toEqual(a);

    // game B: really finishes in one round, then is archived
    clearCurrent(s);
    const b = playRound1(createLocalGame(input(), 'b', T0));
    expect(b.status).toBe('finished');
    expect(archiveFinished(s, b)).toBe(true);
    expect(loadHistory(s).map((x) => x.id)).toEqual(['b']);
    expect(calls).toEqual([]);
  });
});

describe('12 the online game stays untouched', () => {
  it('local code never imports Supabase, the online API, the app context or the online shell', () => {
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : /\.tsx?$/.test(f) ? [join(d, f)] : []));
    const files = ['src/features/local', 'src/pages/local'].flatMap((d) => { try { return walk(d); } catch { return []; } });
    expect(files.length).toBeGreaterThan(1);
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/lib\/supabase|services\/api|hooks\/useApp|layout\/AppShell|@supabase|supabase\./);
  });
  it('the entry point loads the online app lazily, so /local never evaluates the Supabase client', () => {
    const main = readFileSync('src/main.tsx', 'utf8');
    expect(main).toContain("import('@/OnlineApp')");
    const staticImports = main.split('\n').filter((l) => l.startsWith('import '));
    for (const l of staticImports) expect(l).not.toMatch(/lib\/supabase|hooks\/useApp|services\/api|OnlineApp|pages\/(Home|Game|Group|History|NewGame|Onboarding|Settings|Stats)/);
  });
  it('the shared rules module still exposes exactly the same API', () => {
    expect(Object.keys(shared).sort()).toEqual([
      'DEFAULT_SEQUENCE', 'MAX_PLAYERS', 'MIN_PLAYERS', 'ScoringNotConfiguredError', 'UNCONFIGURED_SCORING', 'allSubmitted',
      'applyCorrection', 'availablePredictions', 'canRecordTrick', 'cardsForRound', 'computePlayerStats', 'currentScores',
      'evaluateGameEnd', 'forbiddenValue', 'headToHead', 'isScoringReady', 'leaderboard', 'matrixKey', 'missingMatrixCells',
      'nextBidder', 'nextDealer', 'performanceTrend', 'pointsFor', 'predictionOrder', 'scoreGame', 'seatOrder', 'sequencePreview',
      'tallyTricks', 'validateActuals', 'validatePlayerCount', 'validatePrediction', 'validateSequence',
    ]);
  });
});
