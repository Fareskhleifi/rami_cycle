import { beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_SEQUENCE, PENALTY_SCORING, evaluateElimination, scoreGame, sequencePreview, type RoundSequenceConfig } from '@/features/game';

/**
 * Rules v2 on the real migrations (PGlite): fixed penalty scoring computed BY THE DATABASE, direct elimination,
 * participants-only rounds, retries, corrections, and parity with the shared TypeScript engine.
 */
const U = {
  host: '00000000-0000-0000-0000-0000000000a1', b: '00000000-0000-0000-0000-0000000000a2',
  c: '00000000-0000-0000-0000-0000000000a3', d: '00000000-0000-0000-0000-0000000000a4',
};
const db = new PGlite();
const as = async <T,>(uid: string, fn: () => Promise<T>): Promise<T> => {
  await db.exec(`select set_config('request.jwt.claim.sub','${uid}',false); set role authenticated;`);
  try { return await fn(); } finally { await db.exec('reset role'); }
};
const rpc = (uid: string, fn: string, ...args: unknown[]) =>
  as(uid, async () => (await db.query<{ v: any }>(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args as never[])).rows[0].v);
const rows = <T = any,>(uid: string, sql: string, params: unknown[] = []) => as(uid, async () => (await db.query<T>(sql, params as never[])).rows);
const fails = (p: Promise<unknown>, code: string) => expect(p).rejects.toThrow(code);

let groupId = '';
let T = '', B = '', C = '', D = ''; // player ids
const owner = (): Record<string, string> => ({ [T]: U.host, [B]: U.b, [C]: U.c, [D]: U.d });
const seq = JSON.stringify(DEFAULT_SEQUENCE);

beforeAll(async () => {
  await db.exec(`
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role anon; create role authenticated;
    grant usage on schema auth to authenticated; grant execute on all functions in schema auth to authenticated;
    grant usage on schema public to authenticated;
    insert into auth.users values ('${U.host}'),('${U.b}'),('${U.c}'),('${U.d}');`);
  for (const f of readdirSync(join(__dirname, '../../supabase/migrations')).sort())
    await db.exec(readFileSync(join(__dirname, '../../supabase/migrations', f), 'utf8'));
  await db.exec('grant usage on schema private to authenticated');
  const g = await rpc(U.host, 'create_group', 'Rules v2', 'Tester');
  groupId = g.group_id; T = g.player_id;
  B = (await rpc(U.b, 'join_group', g.invite_code, null, 'Bob')).player_id;
  C = (await rpc(U.c, 'join_group', g.invite_code, null, 'Carl')).player_id;
  D = (await rpc(U.d, 'join_group', g.invite_code, null, 'Dana')).player_id;
});

// ───────── helpers to drive a game exactly like the app does ─────────
async function newGame(name: string, target: number, required: number, sequence = seq) {
  const g = await rpc(U.host, 'create_game', groupId, name, [T, B, C, D], T, target, required,
    JSON.stringify({ mode: 'formula', confirmed: true, exactPoints: 99, wrongPoints: 99, penaltyPerTrick: 99 }), sequence, 'multi');
  const rid: string = await rpc(U.host, 'start_game', g.game_id, 4 /* ignored: v2 takes it from the sequence */);
  return { gid: g.game_id as string, rid };
}
/** predictions in the given order: [playerId, value][] */
const predict = async (rid: string, list: [string, number][]) => { for (const [p, v] of list) await rpc(owner()[p], 'submit_prediction', rid, p, v); };
const completeWith = async (rid: string, actuals: Record<string, number>, bogusPoints = 999) => {
  await rpc(U.host, 'start_playing', rid);
  for (const [p, n] of Object.entries(actuals)) for (let i = 0; i < n; i++) await rpc(U.host, 'record_trick', rid, p);
  return rpc(U.host, 'complete_round', rid,
    JSON.stringify(Object.entries(actuals).map(([player_id, actual]) => ({ player_id, actual, points: bogusPoints }))), 1, T);
};
const round = async (gid: string, n: number) => (await rows(U.host, 'select * from public.rounds where game_id=$1 and round_number=$2', [gid, n]))[0];
const standings = (gid: string) => rows<{ player_id: string; final_score: number; eliminated_round: number | null; finish_rank: number | null }>(
  U.host, 'select player_id, final_score, eliminated_round, finish_rank from public.game_players where game_id=$1', [gid]);

/** Same data through the shared TS engine, to prove DB and client rules agree. */
async function tsView(gid: string, target: number, required: number) {
  const rr = await rows<{ round_number: number; cards_per_player: number; player_id: string; predicted_tricks: number; actual_tricks: number }>(
    U.host, `select ro.round_number, ro.cards_per_player, r.player_id, r.predicted_tricks, r.actual_tricks
             from public.round_results r join public.rounds ro on ro.id = r.round_id where ro.game_id = $1 order by ro.round_number`, [gid]);
  const byRound = new Map<number, typeof rr>();
  for (const x of rr) byRound.set(x.round_number, [...(byRound.get(x.round_number) ?? []), x]);
  const inputs = [...byRound.entries()].map(([n, list]) => ({
    roundId: `r${n}`, roundNumber: n, cardsPerPlayer: list[0].cards_per_player,
    results: list.map((x) => ({ playerId: x.player_id, predicted: x.predicted_tricks, actual: x.actual_tricks })),
  }));
  return evaluateElimination(scoreGame(inputs, [T, B, C, D], PENALTY_SCORING), [T, B, C, D], { targetScore: target, requiredWinners: required });
}

describe('penalty formula (computed in the database)', () => {
  const d = async (cards: number, pred: number, act: number) => (await db.query<{ v: number }>('select private.penalty_delta($1,$2,$3) as v', [cards, pred, act])).rows[0].v;
  it('normal rounds: |predicted − actual|', async () => {
    expect([await d(4, 2, 2), await d(4, 2, 3), await d(4, 2, 1), await d(4, 2, 4), await d(4, 2, 0)]).toEqual([0, 1, 1, 2, 2]);
  });
  it('one-card round: predicting AND winning = −1, everything else is the plain difference', async () => {
    expect([await d(1, 1, 1), await d(1, 1, 0), await d(1, 0, 1), await d(1, 0, 0)]).toEqual([-1, 1, 1, 0]);
    expect(await d(2, 1, 1)).toBe(0); // the bonus is for exactly one card only
  });
  it('round sizes follow the same ping-pong sequence as the TypeScript engine', async () => {
    for (const s of [DEFAULT_SEQUENCE, { minCards: 2, maxCards: 4, initialDirection: 'asc', mode: 'pingpong' }, { minCards: 3, maxCards: 3, initialDirection: 'desc', mode: 'pingpong' }] as RoundSequenceConfig[]) {
      const sql = (await db.query<{ v: number }>(`select private.cards_for_round($1::jsonb, n) as v from generate_series(1, 25) n order by n`, [JSON.stringify(s)])).rows.map((x) => x.v);
      expect(sql).toEqual(sequencePreview(25, s));
    }
  });
});

describe('a v2 game: scoring authority, retries, elimination, participants', () => {
  let gid = '', r1 = '';
  it('creates v2 games with fixed scoring; every player starts at 0; required_winners must leave someone out', async () => {
    await fails(rpc(U.host, 'create_game', groupId, 'x', [T, B, C, D], T, 3, 4, '{}', seq, 'multi'), 'required_winners_invalid');
    const created = await rpc(U.host, 'create_game', groupId, 'elim', [T, B, C, D], T, 3, 2, '{}', seq, 'multi');
    gid = created.game_id;
    await fails(rpc(U.host, 'update_game_scoring', gid, '{}'), 'scoring_is_fixed'); // in the lobby: the rule cannot be configured
    r1 = await rpc(U.host, 'start_game', gid, 4); // the 4 is ignored: v2 takes the round size from the sequence
    const [game] = await rows(U.host, 'select rules_version, scoring_config, target_score, required_winners from public.games where id=$1', [gid]);
    expect(game).toMatchObject({ rules_version: 2, scoring_config: { mode: 'penalty' }, target_score: 3, required_winners: 2 });
    expect((await standings(gid)).map((x) => x.final_score)).toEqual([0, 0, 0, 0]);
    expect((await round(gid, 1)).cards_per_player).toBe(5); // from the sequence, not from the client's "4"
  });

  it('round 1: the database scores (client points ignored), a retry cannot score twice, Bob is eliminated', async () => {
    // order T,B,C,D · 5 cards · predictions 2,0,1,1 (last bidder may not make the sum 5)
    await predict(r1, [[T, 2], [B, 0], [C, 1]]);
    await fails(rpc(U.d, 'submit_prediction', r1, D, 2), 'sum_equals_cards');
    await predict(r1, [[D, 1]]);
    // actual: T1 B4 C0 D0 → +1 +4 +1 +1
    const out = await completeWith(r1, { [T]: 1, [B]: 4, [C]: 0, [D]: 0 });
    expect(out.finished).toBe(false);
    const st = Object.fromEntries((await standings(gid)).map((x) => [x.player_id, x]));
    expect([st[T].final_score, st[B].final_score, st[C].final_score, st[D].final_score]).toEqual([1, 4, 1, 1]);
    expect(st[B].eliminated_round).toBe(1);
    expect([st[T].eliminated_round, st[C].eliminated_round, st[D].eliminated_round]).toEqual([null, null, null]);
    // retry / reconnection: refused, nothing scored twice
    await fails(rpc(U.host, 'complete_round', r1, JSON.stringify([]), 1, T), 'round_not_playing');
    expect((await standings(gid)).map((x) => x.final_score).sort()).toEqual([1, 1, 1, 4]);
    expect((await rows(U.host, 'select * from public.round_results where round_id=$1', [r1]))).toHaveLength(4);
  });

  it('round 2 contains only the active players: the deal skips Bob, turn order, last-bidder rule, no trick for Bob', async () => {
    const r2 = await round(gid, 2);
    expect(r2).toMatchObject({ cards_per_player: 4, dealer_player_id: C, status: 'predicting' }); // T dealt round 1 → next ACTIVE clockwise (Bob is out)
    await fails(rpc(U.b, 'submit_prediction', r2.id, B, 0), 'unknown_player'); // eliminated: no prediction
    await fails(rpc(U.host, 'set_dealer', r2.id, B), 'unknown_player');
    await fails(rpc(U.host, 'submit_prediction', r2.id, T, 0), 'not_your_turn'); // order is C, D, T
    await predict(r2.id, [[C, 1], [D, 1]]);
    expect(await rpc(U.host, 'forbidden_prediction', r2.id, T)).toBe(2); // 4 − (1+1): computed over the 3 participants
    await fails(rpc(U.host, 'submit_prediction', r2.id, T, 2), 'sum_equals_cards');
    await predict(r2.id, [[T, 0]]);
    await rpc(U.host, 'start_playing', r2.id);
    await fails(rpc(U.host, 'record_trick', r2.id, B), 'unknown_player'); // Bob cannot win a trick
    // actual T0 C0 D4 → Dana +3 (total 4) is eliminated; Carl +1 (total 2) stays → 2 active = required_winners → game over
    for (let i = 0; i < 4; i++) await rpc(U.host, 'record_trick', r2.id, D);
    const out = await rpc(U.host, 'complete_round', r2.id,
      JSON.stringify([{ player_id: T, actual: 0, points: -50 }, { player_id: C, actual: 0, points: -50 }, { player_id: D, actual: 4, points: -50 }]), 1, T);
    expect(out).toMatchObject({ finished: true, next_round_id: null });
    expect((await rows(U.host, 'select * from public.round_results where round_id=$1', [r2.id]))).toHaveLength(3); // no result for Bob
  });

  it('final state: survivors win, ranked by ascending score; eliminated ranked after (later elimination first); matches the TS engine', async () => {
    const st = Object.fromEntries((await standings(gid)).map((x) => [x.player_id, x]));
    expect([st[T].final_score, st[B].final_score, st[C].final_score, st[D].final_score]).toEqual([1, 4, 2, 4]);
    expect([st[T].finish_rank, st[C].finish_rank, st[D].finish_rank, st[B].finish_rank]).toEqual([1, 2, 3, 4]);
    expect([st[D].eliminated_round, st[B].eliminated_round]).toEqual([2, 1]);
    expect((await rows(U.host, 'select status from public.games where id=$1', [gid]))[0].status).toBe('finished');
    const ts = await tsView(gid, 3, 2);
    expect(ts.winners.sort()).toEqual([T, C].sort());
    for (const r of ts.ranking) expect(st[r.playerId].finish_rank).toBe(r.rank);
    for (const [p, round] of Object.entries(ts.eliminatedInRound)) expect(st[p].eliminated_round).toBe(round);
  });

  it('corrections are re-scored by the database and refused when they would change who was eliminated', async () => {
    const r1row = await round(gid, 1);
    const actualsBody = (a: Record<string, number>) => JSON.stringify(Object.entries(a).map(([player_id, actual]) => ({ player_id, actual })));
    // Bob 4→2 would leave him on 2 (< 3): he would NOT have been eliminated in round 1 → everything after was played wrongly
    await fails(rpc(U.host, 'correct_round', r1row.id, actualsBody({ [T]: 3, [B]: 2, [C]: 0, [D]: 0 }), '[]', 'oops'), 'correction_changes_elimination');
    expect((await standings(gid)).find((x) => x.player_id === B)!.final_score).toBe(4); // rolled back
    await fails(rpc(U.b, 'correct_round', r1row.id, actualsBody({ [T]: 2, [B]: 3, [C]: 0, [D]: 0 }), '[]', 'x'), 'not_host');
    await fails(rpc(U.host, 'correct_round', r1row.id, actualsBody({ [T]: 2, [B]: 3, [C]: 0, [D]: 0 }), '[]', ' '), 'reason_required');
    // T2 B3 C0 D0: Bob still reaches 3 in round 1 → same elimination history → accepted
    await rpc(U.host, 'correct_round', r1row.id, actualsBody({ [T]: 2, [B]: 3, [C]: 0, [D]: 0 }), '[{"bogus":1}]', 'TEST: entry error');
    const st = Object.fromEntries((await standings(gid)).map((x) => [x.player_id, x]));
    expect([st[T].final_score, st[B].final_score, st[C].final_score, st[D].final_score]).toEqual([0, 3, 2, 4]);
    expect([st[T].finish_rank, st[C].finish_rank, st[D].finish_rank, st[B].finish_rank]).toEqual([1, 2, 3, 4]);
    expect((await rows(U.host, "select * from public.audit_logs where action_type='round_corrected' and game_id=$1", [gid]))).toHaveLength(1);
    const chain = await rows(U.host, 'select score_before, points_earned, score_after from public.round_results', []);
    expect(chain.every((x) => x.score_after === x.score_before + x.points_earned)).toBe(true);
  });
});

describe('simultaneous eliminations and ties', () => {
  it('three players crossing the target in the same round are all eliminated; only the survivor wins; ties share a rank', async () => {
    const { gid, rid } = await newGame('simul', 3, 2);
    await predict(rid, [[T, 3], [B, 3], [C, 3], [D, 5]]);
    const out = await completeWith(rid, { [T]: 0, [B]: 0, [C]: 0, [D]: 5 }); // T,B,C +3 each, Dana exact
    expect(out.finished).toBe(true); // 1 active ≤ required 2 (rule B: fewer winners than required is allowed)
    const st = Object.fromEntries((await standings(gid)).map((x) => [x.player_id, x]));
    expect([T, B, C].map((p) => st[p].eliminated_round)).toEqual([1, 1, 1]);
    expect(st[D]).toMatchObject({ eliminated_round: null, final_score: 0, finish_rank: 1 });
    expect([T, B, C].map((p) => st[p].finish_rank)).toEqual([2, 2, 2]); // same score, same round: shared rank
    const ts = await tsView(gid, 3, 2);
    expect(ts.winners).toEqual([D]);
    expect(ts.ranking.map((r) => r.rank)).toEqual([1, 2, 2, 2]);
  });

  it('everybody eliminated at once: the game ends with no survivor and no winner', async () => {
    const { gid, rid } = await newGame('nobody', 3, 2);
    await predict(rid, [[T, 4], [B, 4], [C, 4], [D, 0]]);
    await completeWith(rid, { [T]: 0, [B]: 0, [C]: 0, [D]: 5 });
    expect((await rows(U.host, 'select status from public.games where id=$1', [gid]))[0].status).toBe('finished');
    expect((await standings(gid)).every((x) => x.eliminated_round === 1)).toBe(true);
    expect((await tsView(gid, 3, 2)).winners).toEqual([]);
  });

  it('when the dealer is eliminated the deal passes to the next active player clockwise', async () => {
    const { gid, rid } = await newGame('dealer-out', 3, 2);
    await predict(rid, [[T, 0], [B, 1], [C, 1], [D, 1]]); // sum 3 ≠ 5
    await completeWith(rid, { [T]: 4, [B]: 1, [C]: 0, [D]: 0 }); // Tester (the dealer) +4 → eliminated
    expect((await round(gid, 2)).dealer_player_id).toBe(B);
    await rpc(U.host, 'abandon_game', gid, 'test cleanup');
  });
});

describe('one-card round: the last announcer is FREE; server-computed outcomes (real RPCs)', () => {
  const one = JSON.stringify({ minCards: 1, maxCards: 1, initialDirection: 'desc', mode: 'pingpong' });
  const scoresOf = async (gid: string) => { const st = Object.fromEntries((await standings(gid)).map((x) => [x.player_id, x.final_score])); return [T, B, C, D].map((p) => st[p]); };

  it('nobody said "Je gagne": the last announcer may still say "Je gagne" (nothing forbidden); the real winner decides the points', async () => {
    const { gid, rid } = await newGame('one-a', 10, 2, one);
    expect((await round(gid, 1)).cards_per_player).toBe(1);
    await predict(rid, [[T, 0], [B, 0], [C, 0]]);
    expect(await rpc(U.d, 'forbidden_prediction', rid, D)).toBeNull();
    await predict(rid, [[D, 1]]); // accepted: previously refused as sum_equals_cards
    await completeWith(rid, { [T]: 0, [B]: 0, [C]: 0, [D]: 1 }); // Dana said "Je gagne" and really wins → −1
    expect(await scoresOf(gid)).toEqual([0, 0, 0, -1]);
    await rpc(U.host, 'abandon_game', gid, 'test cleanup');
  });

  it('exactly one "Je gagne": the last announcer may still say "Je perds"; win/lose = +1', async () => {
    const { gid, rid } = await newGame('one-b', 10, 2, one);
    await predict(rid, [[T, 1], [B, 0], [C, 0]]);
    expect(await rpc(U.d, 'forbidden_prediction', rid, D)).toBeNull();
    await predict(rid, [[D, 0]]); // accepted: previously refused
    await completeWith(rid, { [T]: 0, [B]: 0, [C]: 0, [D]: 1 }); // Tester said win, lost: +1 ; Dana said lose, won: +1
    expect(await scoresOf(gid)).toEqual([1, 0, 0, 1]);
    await rpc(U.host, 'abandon_game', gid, 'test cleanup');
  });

  it('two or more "Je gagne": free as before; "Je perds" / loses = 0', async () => {
    const { gid, rid } = await newGame('one-c', 10, 2, one);
    await predict(rid, [[T, 1], [B, 1], [C, 0]]);
    expect(await rpc(U.d, 'forbidden_prediction', rid, D)).toBeNull();
    await predict(rid, [[D, 0]]);
    await completeWith(rid, { [T]: 1, [B]: 0, [C]: 0, [D]: 0 }); // Tester wins (−1); Bob said win and lost (+1)
    expect(await scoresOf(gid)).toEqual([-1, 1, 0, 0]);
    await rpc(U.host, 'abandon_game', gid, 'test cleanup');
  });

  for (const cards of [2, 3, 4, 5]) {
    it(cards + " cards: the rule still applies — the last announcer cannot make the total equal " + cards, async () => {
      const seqN = JSON.stringify({ minCards: cards, maxCards: cards, initialDirection: 'desc', mode: 'pingpong' });
      const { gid, rid } = await newGame('rule-' + cards, 10, 2, seqN);
      expect((await round(gid, 1)).cards_per_player).toBe(cards);
      await predict(rid, [[T, 1], [B, 0], [C, cards - 1]]); // total of the first three = cards → Dana may not say 0
      expect(await rpc(U.d, 'forbidden_prediction', rid, D)).toBe(0);
      await fails(rpc(U.d, 'submit_prediction', rid, D, 0), 'sum_equals_cards');
      await predict(rid, [[D, 1]]);
      await rpc(U.host, 'abandon_game', gid, 'test cleanup');
    });
  }
});
