import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as shared from '@/features/game';
import { DEFAULT_SEQUENCE, PENALTY_SCORING, scoreGame, type RoundSequenceConfig } from '@/features/game';
import {
  LocalGameError, completeRound, createLocalGame, currentRound, forbiddenFor, nameOf, nextBidder, participantsOf, playerIds,
  predictionOrderOf, predictionScreen, recordTrick, scoredRounds, scoresNow, setRecording, standings, startPlaying,
  submitPrediction, undoTrick, visiblePredictions, type LocalGame, type NewLocalGameInput,
} from '@/features/local/engine';
import {
  KEYS, archiveFinished, clearCurrent, loadCurrent, loadDefaults, loadHistory, saveCurrent, saveDefaults, type StorageLike,
} from '@/features/local/storage';

const T0 = '2026-01-01T00:00:00.000Z';
const input = (over: Partial<NewLocalGameInput> = {}): NewLocalGameInput => ({
  name: 'Soirée', playerNames: ['Ana', 'Ben', 'Cy', 'Dee'], targetScore: 3, requiredWinners: 2,
  sequence: DEFAULT_SEQUENCE, firstDealerIndex: 0, ...over,
});
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof LocalGameError ? e.code : 'other'; } return 'none'; };
const predictAll = (g: LocalGame, vals: number[]) => vals.reduce((acc, v) => submitPrediction(acc, nextBidder(acc)!, v), g);
const tricks = (g: LocalGame, winners: string[]) => winners.reduce((acc, w) => recordTrick(acc, w), g);
const play = (g: LocalGame, preds: number[], winners: string[]) => completeRound(tricks(startPlaying(predictAll(g, preds)), winners), T0);

/**
 * Round 1 of the default game (target 3, 2 survivors): predictions Ana2 Ben0 Cy1 Dee1, tricks Ana1 Ben4 Cy0 Dee0
 * → +1 +4 +1 +1 : Ben reaches 3 and is eliminated; 3 players remain, the game goes on.
 */
const round1 = (g: LocalGame) => play(g, [2, 0, 1, 1], ['p1', 'p2', 'p2', 'p2', 'p2']);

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
  it('validates names and settings; scoring is fixed (nothing to configure or confirm)', () => {
    expect(code(() => createLocalGame(input({ playerNames: ['A', ' a ', 'C'] }), 'g', T0))).toBe('name_taken');
    expect(code(() => createLocalGame(input({ playerNames: ['A', '', 'C'] }), 'g', T0))).toBe('name_required');
    expect(code(() => createLocalGame(input({ requiredWinners: 4 }), 'g', T0))).toBe('required_invalid'); // survivors must be fewer than players
    expect(code(() => createLocalGame(input({ requiredWinners: 0 }), 'g', T0))).toBe('required_invalid');
    expect(code(() => createLocalGame(input({ targetScore: 0 }), 'g', T0))).toBe('target_invalid');
    expect(code(() => createLocalGame(input({ firstDealerIndex: 4 }), 'g', T0))).toBe('dealer_not_in_game');
    expect(code(() => createLocalGame(input({ requiredWinners: 3 }), 'g', T0))).toBe('none');
  });
  it('keeps the seating order; the dealer opens the announcements clockwise; every player starts at 0', () => {
    const g = createLocalGame(input({ firstDealerIndex: 2 }), 'g', T0);
    expect(g.players.map((p) => p.name)).toEqual(['Ana', 'Ben', 'Cy', 'Dee']);
    expect(predictionOrderOf(g).map((id) => nameOf(g, id))).toEqual(['Cy', 'Dee', 'Ana', 'Ben']);
    expect(currentRound(g)).toMatchObject({ number: 1, cards: 5, dealerId: 'p3', status: 'predicting' });
    expect(scoresNow(g)).toEqual({ p1: 0, p2: 0, p3: 0, p4: 0 });
  });
});

describe('3-6 switching players, privacy, reveal, forbidden value', () => {
  const g0 = () => createLocalGame(input({ targetScore: 10 }), 'g', T0);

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
    let g = predictAll(g0(), [2, 0]);
    expect(predictionScreen(g, null)).toEqual({ kind: 'handoff', playerId: 'p3' });
    expect(JSON.stringify(predictionScreen(g, null))).not.toMatch(/"(2|0)"|predictions/);
    expect(visiblePredictions(currentRound(g), null)).toEqual({});
    expect(visiblePredictions(currentRound(g), 'p3')).toEqual({});
    expect(visiblePredictions(currentRound(g), 'p1')).toEqual({ p1: 2 });
    expect(predictionScreen(g, 'p1')).toEqual({ kind: 'handoff', playerId: 'p3' });
    expect(predictionScreen(g, 'p3')).toEqual({ kind: 'entry', playerId: 'p3', cards: 5, forbidden: null });
    g = submitPrediction(g, 'p3', 1);
    expect(predictionScreen(g, 'p3')).toEqual({ kind: 'handoff', playerId: 'p4' });
  });

  it('applies the last-bidder rule: sum of predictions can never equal the cards', () => {
    const g = predictAll(g0(), [2, 0, 1]);
    expect(forbiddenFor(g, 'p4')).toBe(2);
    expect(predictionScreen(g, 'p4')).toMatchObject({ kind: 'entry', forbidden: 2 });
    expect(code(() => submitPrediction(g, 'p4', 2))).toBe('sum_equals_cards');
    expect(forbiddenFor(predictAll(g0(), [2, 0]), 'p3')).toBeNull();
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

describe('7-8 tricks and penalty scoring', () => {
  it('records tricks, undoes the last one and never exceeds the card count', () => {
    let g = startPlaying(predictAll(createLocalGame(input({ targetScore: 10 }), 'g', T0), [2, 0, 1, 1]));
    expect(code(() => recordTrick(createLocalGame(input(), 'g', T0), 'p1'))).toBe('round_not_playing');
    g = tricks(g, ['p1', 'p2', 'p1', 'p2', 'p3']);
    expect(code(() => recordTrick(g, 'p1'))).toBe('too_many_tricks');
    g = undoTrick(g);
    expect(currentRound(g).tricks).toEqual(['p1', 'p2', 'p1', 'p2']);
    expect(code(() => completeRound(g, T0))).toBe('tricks_incomplete');
    expect(code(() => recordTrick(g, 'zz'))).toBe('unknown_player');
  });

  it('quick entry must add up to the cards and gives the same result as live tracking', () => {
    const base = startPlaying(predictAll(createLocalGame(input({ targetScore: 10 }), 'g', T0), [2, 0, 1, 1]));
    const quick = setRecording(base, 'quick');
    expect(code(() => recordTrick(quick, 'p1'))).toBe('wrong_recording_mode');
    expect(code(() => completeRound(quick, T0, { p1: 2, p2: 2, p3: 1, p4: 1 }))).toBe('sum_mismatch');
    expect(code(() => completeRound(quick, T0, { p1: 9, p2: 0, p3: 0, p4: 0 }))).toBe('invalid_value');
    const a = completeRound(quick, T0, { p1: 2, p2: 2, p3: 1, p4: 0 });
    const b = completeRound(tricks(base, ['p1', 'p2', 'p1', 'p2', 'p3']), T0);
    expect(scoresNow(a)).toEqual(scoresNow(b));
    expect(code(() => setRecording(tricks(base, ['p1']), 'quick'))).toBe('tricks_already_recorded');
  });

  it('scores |predicted − actual| with the shared engine, keeping score before/after per round', () => {
    const g = round1(createLocalGame(input({ targetScore: 10 }), 'g', T0));
    expect(scoresNow(g)).toEqual({ p1: 1, p2: 4, p3: 1, p4: 1 });
    const viaShared = scoreGame(
      [{ roundId: 'x', roundNumber: 1, cardsPerPlayer: 5, results: [
        { playerId: 'p1', predicted: 2, actual: 1 }, { playerId: 'p2', predicted: 0, actual: 4 },
        { playerId: 'p3', predicted: 1, actual: 0 }, { playerId: 'p4', predicted: 1, actual: 0 }] }],
      playerIds(g), PENALTY_SCORING);
    expect(scoredRounds(g)[0].results).toEqual(viaShared[0].results);
    expect(scoredRounds(g)[0].results[1]).toMatchObject({ points: 4, scoreBefore: 0, scoreAfter: 4 });
  });

  it('one-card round: predicting a win and winning gives −1, and the score may go negative (never clamped)', () => {
    const one: RoundSequenceConfig = { minCards: 1, maxCards: 1, initialDirection: 'desc', mode: 'pingpong' };
    // predictions Ana1 Ben0 Cy0 Dee1 (sum 2 ≠ 1) ; Ana wins the only trick
    const g = play(createLocalGame(input({ sequence: one, targetScore: 10 }), 'g', T0), [1, 0, 0, 1], ['p1']);
    expect(scoresNow(g)).toEqual({ p1: -1, p2: 0, p3: 0, p4: 1 }); // win −1 · 0/0 → 0 · 0/0 → 0 · 1/0 → +1
  });
});

describe('direct elimination in a local game', () => {
  it('eliminates a player who reaches the target; the next round contains only the others, the deal skips them', () => {
    const g = round1(createLocalGame(input(), 'g', T0));
    expect(g.status).toBe('in_progress');
    expect(standings(g).eliminatedInRound).toEqual({ p2: 1 });
    expect(participantsOf(g)).toEqual(['p1', 'p3', 'p4']);
    expect(currentRound(g)).toMatchObject({ number: 2, cards: 4, dealerId: 'p3', status: 'predicting' }); // Ana dealt round 1; Ben is out → Cy
    expect(predictionOrderOf(g).map((id) => nameOf(g, id))).toEqual(['Cy', 'Dee', 'Ana']);
    expect(code(() => submitPrediction(g, 'p2', 0))).toBe('unknown_player'); // Ben is not in the round at all: he cannot announce
    expect(code(() => submitPrediction(predictAll(g, [1, 1]), 'p2', 0))).toBe('unknown_player');
  });

  it('turn order and the last-bidder rule use only the remaining players; an eliminated player cannot win a trick', () => {
    const g = round1(createLocalGame(input(), 'g', T0));
    const afterTwo = predictAll(g, [1, 1]); // Cy 1, Dee 1 → Ana is last: 4 − 2 = 2 is forbidden
    expect(nextBidder(afterTwo)).toBe('p1');
    expect(forbiddenFor(afterTwo, 'p1')).toBe(2);
    expect(code(() => submitPrediction(afterTwo, 'p1', 2))).toBe('sum_equals_cards');
    const playing = startPlaying(submitPrediction(afterTwo, 'p1', 0));
    expect(code(() => recordTrick(playing, 'p2'))).toBe('unknown_player');
  });

  it('ends when only the required survivors remain: they win, ranked by ascending score; eliminated ranked after', () => {
    // round 2 (4 cards): Cy 1, Dee 1, Ana 0 → actual Ana0 Cy0 Dee4 → Dee +3 (=4) eliminated, Cy +1 (=2), Ana +0 (=1)
    const g = play(round1(createLocalGame(input(), 'g', T0)), [1, 1, 0], ['p4', 'p4', 'p4', 'p4']);
    expect(g.status).toBe('finished');
    expect(g.finishedAt).toBe(T0);
    expect(g.rounds).toHaveLength(2);
    const end = standings(g);
    expect(end.winners).toEqual(['p1', 'p3']); // Ana 1, Cy 2
    expect(end.ranking.map((r) => [r.playerId, r.rank, r.status])).toEqual([['p1', 1, 'winner'], ['p3', 2, 'winner'], ['p4', 3, 'eliminated'], ['p2', 4, 'eliminated']]);
    expect(scoresNow(g)).toEqual({ p1: 1, p2: 4, p3: 2, p4: 4 });
    expect(code(() => submitPrediction(g, 'p1', 0))).toBe('game_finished');
  });

  it('simultaneous eliminations are all applied after the round; fewer winners than required is allowed (rule B)', () => {
    // 5 cards: Ana3 Ben3 Cy3 Dee5, actual Dee5 → Ana, Ben, Cy +3 each (all reach 3) ; Dee exact
    const g = play(createLocalGame(input(), 'g', T0), [3, 3, 3, 5], ['p4', 'p4', 'p4', 'p4', 'p4']);
    expect(g.status).toBe('finished');
    expect(standings(g).eliminatedInRound).toEqual({ p1: 1, p2: 1, p3: 1 });
    expect(standings(g).winners).toEqual(['p4']);
    expect(standings(g).ranking.map((r) => r.rank)).toEqual([1, 2, 2, 2]); // equal scores share a rank
  });

  it('everybody eliminated at once: the game ends with no winner', () => {
    const g = play(createLocalGame(input(), 'g', T0), [4, 4, 4, 0], ['p4', 'p4', 'p4', 'p4', 'p4']);
    expect(g.status).toBe('finished');
    expect(standings(g).winners).toEqual([]);
    expect(standings(g).survivors).toEqual([]);
  });

  it('local rules equal the shared engine: ranking and eliminations match evaluateElimination on the same results', () => {
    const g = play(round1(createLocalGame(input(), 'g', T0)), [1, 1, 0], ['p4', 'p4', 'p4', 'p4']);
    const via = shared.evaluateElimination(scoredRounds(g), playerIds(g), { targetScore: 3, requiredWinners: 2 });
    expect(standings(g)).toEqual(via);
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
    expect(predictionScreen(back.game!, null)).toEqual({ kind: 'handoff', playerId: 'p3' });
    expect(KEYS.current).toBe('rc.local.v2.current');
  });
  it('restores a game in which a player was eliminated, with the same participants and dealer', () => {
    const s = new MemStorage();
    const g = round1(createLocalGame(input(), 'g', T0));
    saveCurrent(s, g);
    const back = loadCurrent(s).game!;
    expect(back).toEqual(g);
    expect(participantsOf(back)).toEqual(['p1', 'p3', 'p4']);
    expect(currentRound(back).dealerId).toBe('p3');
  });
  it('quarantines corrupted, tampered or outdated payloads (including pre-elimination v1 data)', () => {
    const s = new MemStorage();
    s.setItem(KEYS.current, '{not json');
    expect(loadCurrent(s)).toEqual({ game: null, problem: 'corrupt' });
    expect(s.getItem(KEYS.current)).toBeNull();
    expect(JSON.parse(s.getItem(KEYS.quarantine)!).why).toBe('corrupt');

    const g = createLocalGame(input(), 'g', T0);
    s.setItem(KEYS.current, JSON.stringify({ ...g, version: 1 })); // the old, pre-elimination format
    expect(loadCurrent(s).problem).toBe('outdated');
    s.setItem(KEYS.current, JSON.stringify({ ...g, players: g.players.slice(0, 2) }));
    expect(loadCurrent(s).problem).toBe('corrupt');
    const tampered = structuredClone(g);
    tampered.rounds[0].predictions = { p1: 99 };
    s.setItem(KEYS.current, JSON.stringify(tampered));
    expect(loadCurrent(s).problem).toBe('corrupt');
    const impossible = structuredClone(g);
    impossible.settings.requiredWinners = 4; // winners must be fewer than players
    s.setItem(KEYS.current, JSON.stringify(impossible));
    expect(loadCurrent(s).problem).toBe('corrupt');
    expect(loadCurrent(new MemStorage())).toEqual({ game: null, problem: 'none' });
  });
  it('archives finished games in a separate local history and clears the current game', () => {
    const s = new MemStorage();
    const g = play(createLocalGame(input(), 'g1', T0), [3, 3, 3, 5], ['p4', 'p4', 'p4', 'p4', 'p4']);
    saveCurrent(s, g);
    expect(archiveFinished(s, g)).toBe(true);
    expect(loadCurrent(s).game).toBeNull();
    expect(loadHistory(s).map((x) => x.id)).toEqual(['g1']);
    archiveFinished(s, g);
    expect(loadHistory(s)).toHaveLength(1);
    expect(archiveFinished(s, createLocalGame(input(), 'g2', T0))).toBe(false);
    s.setItem(KEYS.history, 'garbage');
    expect(loadHistory(s)).toEqual([]);
  });
  it('remembers the last target/winners/sequence only locally and falls back safely', () => {
    const s = new MemStorage();
    expect(loadDefaults(s)).toMatchObject({ targetScore: 10, requiredWinners: 2 });
    saveDefaults(s, { targetScore: 12, requiredWinners: 1, sequence: DEFAULT_SEQUENCE });
    expect(loadDefaults(s)).toMatchObject({ targetScore: 12, requiredWinners: 1 });
    s.setItem(KEYS.defaults, '{"targetScore":"x"}');
    expect(loadDefaults(s)).toMatchObject({ targetScore: 10 });
  });
});

describe('11 a whole local game makes no network call', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('plays across rounds with an elimination, saves, finishes and archives without fetch/WebSocket/XHR', () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', (...a: unknown[]) => { calls.push('fetch ' + String(a[0])); throw new Error('network used'); });
    vi.stubGlobal('WebSocket', class { constructor(u: string) { calls.push('ws ' + u); throw new Error('network used'); } });
    vi.stubGlobal('XMLHttpRequest', class { constructor() { calls.push('xhr'); throw new Error('network used'); } });
    const s = new MemStorage();

    let a = createLocalGame(input(), 'a', T0);
    saveCurrent(s, a);
    a = round1(a); // Ben eliminated, game continues
    saveCurrent(s, a);
    expect(participantsOf(a)).toHaveLength(3);
    expect(loadCurrent(s).game).toEqual(a);

    clearCurrent(s);
    const b = play(round1(createLocalGame(input(), 'b', T0)), [1, 1, 0], ['p4', 'p4', 'p4', 'p4']);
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
  it('the shared rules module only GREW: every previous export is still there', () => {
    const previous = [
      'DEFAULT_SEQUENCE', 'MAX_PLAYERS', 'MIN_PLAYERS', 'ScoringNotConfiguredError', 'UNCONFIGURED_SCORING', 'allSubmitted',
      'applyCorrection', 'availablePredictions', 'canRecordTrick', 'cardsForRound', 'computePlayerStats', 'currentScores',
      'evaluateGameEnd', 'forbiddenValue', 'headToHead', 'isScoringReady', 'leaderboard', 'matrixKey', 'missingMatrixCells',
      'nextBidder', 'nextDealer', 'performanceTrend', 'pointsFor', 'predictionOrder', 'scoreGame', 'seatOrder', 'sequencePreview',
      'tallyTricks', 'validateActuals', 'validatePlayerCount', 'validatePrediction', 'validateSequence',
    ];
    expect(previous.filter((k) => !(k in shared))).toEqual([]);
    expect(Object.keys(shared).filter((k) => !previous.includes(k)).sort())
      .toEqual(['PENALTY_SCORING', 'RULES_VERSION', 'buildStory', 'evaluateElimination', 'nextActiveDealer', 'penaltyDelta']);
  });
});
