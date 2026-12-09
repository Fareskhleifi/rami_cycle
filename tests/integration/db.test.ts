import { beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Runs the real migrations on an in-process Postgres (PGlite) with a stub of Supabase's
 * `auth` schema, then exercises RLS and the transactional functions as different users.
 */
const U = {
  host: '00000000-0000-0000-0000-000000000001',
  b: '00000000-0000-0000-0000-000000000002',
  c: '00000000-0000-0000-0000-000000000003',
  d: '00000000-0000-0000-0000-000000000004',
  stranger: '00000000-0000-0000-0000-000000000099',
};

const db = new PGlite();

async function as<T>(uid: string, fn: () => Promise<T>): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub','${uid}',false); set role authenticated;`);
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}
async function rpc(uid: string, fn: string, ...args: unknown[]) {
  const ph = args.map((_, i) => `$${i + 1}`).join(',');
  return as(uid, async () => {
    const r = await db.query<Record<string, unknown>>(`select public.${fn}(${ph}) as v`, args as never[]);
    return r.rows[0].v as any;
  });
}
async function rows<T = any>(uid: string, sql: string, params: unknown[] = []) {
  return as(uid, async () => (await db.query<T>(sql, params as never[])).rows);
}
const fails = async (p: Promise<unknown>, code: string) => {
  await expect(p).rejects.toThrow(code);
};

const formula = { mode: 'formula', confirmed: true, exactPoints: 3, wrongPoints: 0, penaltyPerTrick: 1 };
const sequence = { minCards: 1, maxCards: 5, initialDirection: 'desc', mode: 'pingpong' };

let groupId: string;
const pid: Record<string, string> = {};

beforeAll(async () => {
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role anon; create role authenticated;
    grant usage on schema auth to authenticated; grant execute on all functions in schema auth to authenticated;
    grant usage on schema public to authenticated;
    insert into auth.users values ('${U.host}'),('${U.b}'),('${U.c}'),('${U.d}'),('${U.stranger}');
  `);
  for (const f of readdirSync(join(__dirname, '../../supabase/migrations')).sort())
    await db.exec(readFileSync(join(__dirname, '../../supabase/migrations', f), 'utf8'));
  await db.exec('grant usage on schema private to authenticated');

  const g = await rpc(U.host, 'create_group', 'Les Amis', 'Alice');
  groupId = g.group_id;
  pid.host = g.player_id;
  for (const [k, name] of [['b', 'Bob'], ['c', 'Carl'], ['d', 'Dana']] as const) {
    const j = await rpc(U[k], 'join_group', g.invite_code, null, name);
    pid[k] = j.player_id;
  }
});

describe('groups and access control', () => {
  it('hides group data from non-members', async () => {
    expect(await rows(U.stranger, 'select * from public.players')).toHaveLength(0);
    expect(await rows(U.stranger, 'select * from public.groups')).toHaveLength(0);
    expect(await rows(U.b, 'select * from public.players')).toHaveLength(4);
  });
  it('blocks direct writes to game tables and duplicate names', async () => {
    await expect(rows(U.b, "insert into public.groups (name, invite_code_hash, created_by) values ('x','x',$1)", [U.b])).rejects.toThrow();
    await expect(rpc(U.stranger, 'join_group', 'ZZZZZZZZ', null, 'Eve')).rejects.toThrow('invalid_code');
    await expect(rows(U.host, "insert into public.players (group_id, display_name) values ($1,' alice ')", [groupId])).rejects.toThrow();
  });
  it('lets a lost device recover its profile via the invite code', async () => {
    const code = await rpc(U.host, 'regenerate_invite_code', groupId);
    const prev = await rpc(U.stranger, 'preview_group', code);
    expect(prev.players).toHaveLength(4);
    const r = await rpc(U.stranger, 'join_group', code, pid.d, null);
    expect(r.player_id).toBe(pid.d);
    // give the profile back to the original user
    const back = await rpc(U.d, 'join_group', code, pid.d, null);
    expect(back.player_id).toBe(pid.d);
    expect(await rows(U.stranger, 'select * from public.players')).toHaveLength(0);
  });
});

describe('full game flow', () => {
  let gameId: string, roundId: string, order: string[];
  const players = () => [pid.host, pid.b, pid.c, pid.d];

  it('refuses to start with unconfigured scoring, then starts once confirmed', async () => {
    const g = await rpc(U.host, 'create_game', groupId, 'Soirée', players(), pid.host, 6, 2,
      JSON.stringify({ mode: 'unconfigured' }), JSON.stringify(sequence), 'multi');
    gameId = g.game_id;
    // this suite covers the LEGACY rules (v1): pin the game to them (new games are rules v2, see rules-v2.test.ts)
    await db.exec(`update games set rules_version = 1, scoring_config = '{"mode":"unconfigured"}' where id = '${gameId}'`);
    await fails(rpc(U.host, 'start_game', gameId, 5), 'scoring_not_configured');
    await fails(rpc(U.b, 'update_game_scoring', gameId, JSON.stringify(formula)), 'not_host');
    await rpc(U.host, 'update_game_scoring', gameId, JSON.stringify(formula));
    await fails(rpc(U.host, 'create_game', groupId, 'x', players(), pid.host, 6, 2, JSON.stringify(formula), JSON.stringify(sequence), 'multi'), 'active_game_exists');
    await rpc(U.b, 'set_ready', gameId, true);
    roundId = await rpc(U.host, 'start_game', gameId, 5);
    const [r] = await rows(U.host, 'select * from public.rounds where id=$1', [roundId]);
    expect(r).toMatchObject({ cards_per_player: 5, status: 'predicting', round_number: 1 });
    order = players(); // dealer = host (seat 0) → host, b, c, d
  });

  it('enforces prediction order, locking and the last-bidder rule', async () => {
    const uid = [U.host, U.b, U.c, U.d];
    await fails(rpc(U.b, 'submit_prediction', roundId, pid.b, 1), 'not_your_turn');
    await fails(rpc(U.b, 'submit_prediction', roundId, pid.host, 1), 'not_allowed_for_player');
    await fails(rpc(U.host, 'submit_prediction', roundId, pid.host, 6), 'out_of_range');
    await rpc(U.host, 'submit_prediction', roundId, pid.host, 2);
    await fails(rpc(U.host, 'submit_prediction', roundId, pid.host, 3), 'already_submitted');
    await rpc(U.b, 'submit_prediction', roundId, pid.b, 0);
    await rpc(U.c, 'submit_prediction', roundId, pid.c, 1);

    // hidden: nobody but the owner can read values before the reveal; submission status is public
    expect(await rows(U.d, 'select * from public.predictions where round_id=$1', [roundId])).toHaveLength(0);
    expect(await rows(U.b, 'select player_id from public.predictions where round_id=$1', [roundId])).toEqual([{ player_id: pid.b }]);
    expect(await rows(U.d, 'select * from public.prediction_submissions where round_id=$1', [roundId])).toHaveLength(3);

    expect(await rpc(U.d, 'forbidden_prediction', roundId, pid.d)).toBe(2); // only the forbidden value is disclosed
    expect(await rpc(U.b, 'forbidden_prediction', roundId, pid.b)).toBeNull();
    await fails(rpc(U.c, 'forbidden_prediction', roundId, pid.d), 'not_allowed_for_player');
    await fails(rpc(U.d, 'submit_prediction', roundId, pid.d, 2), 'sum_equals_cards'); // 2+0+1+2 = 5
    const res = await rpc(U.d, 'submit_prediction', roundId, pid.d, 3);
    expect(res.revealed).toBe(true);
    expect(await rows(U.d, 'select * from public.predictions where round_id=$1', [roundId])).toHaveLength(4);
    void uid; void order;
  });

  it('records tricks as host only, caps at the card count, supports undo', async () => {
    await fails(rpc(U.host, 'record_trick', roundId, pid.host), 'round_not_playing');
    await rpc(U.host, 'start_playing', roundId);
    await fails(rpc(U.b, 'record_trick', roundId, pid.b), 'not_host');
    for (const w of [pid.host, pid.b, pid.host, pid.c, pid.d]) await rpc(U.host, 'record_trick', roundId, w);
    await fails(rpc(U.host, 'record_trick', roundId, pid.b), 'too_many_tricks');
    expect(await rpc(U.host, 'undo_trick', roundId)).toBe(4);
    await rpc(U.host, 'record_trick', roundId, pid.d);
  });

  it('validates results then stores points and cumulative scores', async () => {
    const actual = { [pid.host]: 2, [pid.b]: 1, [pid.c]: 1, [pid.d]: 1 };
    const pts = { [pid.host]: 3, [pid.b]: -1, [pid.c]: 3, [pid.d]: -2 };
    const mk = (a: Record<string, number>) => JSON.stringify(Object.keys(a).map((p) => ({ player_id: p, actual: a[p], points: pts[p] })));
    await fails(rpc(U.host, 'complete_round', roundId, mk({ ...actual, [pid.d]: 2 }), 4, pid.b), 'actuals_sum_mismatch');
    await fails(rpc(U.host, 'complete_round', roundId, mk({ [pid.host]: 1, [pid.b]: 2, [pid.c]: 1, [pid.d]: 1 }), 4, pid.b), 'actuals_differ_from_tricks');
    const r = await rpc(U.host, 'complete_round', roundId, mk(actual), 4, pid.b);
    expect(r.finished).toBe(false);
    const res = await rows(U.c, 'select player_id, predicted_tricks, actual_tricks, points_earned, score_before, score_after from public.round_results where round_id=$1', [roundId]);
    expect(res).toHaveLength(4);
    expect(res.find((x) => x.player_id === pid.host)).toMatchObject({ predicted_tricks: 2, actual_tricks: 2, points_earned: 3, score_before: 0, score_after: 3 });
    const [next] = await rows(U.c, "select * from public.rounds where status='predicting'");
    expect(next).toMatchObject({ round_number: 2, cards_per_player: 4, dealer_player_id: pid.b });
    roundId = next.id;
  });

  it('corrects a historical result: recalculates, preserves audit', async () => {
    const [r1] = await rows(U.host, 'select id from public.rounds where round_number=1 and game_id=$1', [gameId]);
    const newActual = JSON.stringify([
      { player_id: pid.host, actual: 1 }, { player_id: pid.b, actual: 2 }, { player_id: pid.c, actual: 1 }, { player_id: pid.d, actual: 1 }]);
    const newPts = JSON.stringify([
      { round_id: r1.id, player_id: pid.host, points: -1 }, { round_id: r1.id, player_id: pid.b, points: -2 },
      { round_id: r1.id, player_id: pid.c, points: 3 }, { round_id: r1.id, player_id: pid.d, points: -2 }]);
    await fails(rpc(U.host, 'correct_round', r1.id, newActual, newPts, ' '), 'reason_required');
    await fails(rpc(U.b, 'correct_round', r1.id, newActual, newPts, 'oops'), 'not_host');
    await rpc(U.host, 'correct_round', r1.id, newActual, newPts, 'Saisie incorrecte');
    const gp = await rows(U.b, 'select player_id, final_score from public.game_players where game_id=$1', [gameId]);
    expect(gp.find((x) => x.player_id === pid.host)!.final_score).toBe(-1);
    const log = await rows(U.b, "select * from public.audit_logs where action_type='round_corrected'");
    expect(log).toHaveLength(1);
    expect(log[0].reason).toBe('Saisie incorrecte');
    expect(log[0].previous_value[0]).toBeDefined();
    await expect(db.exec('delete from public.audit_logs')).rejects.toThrow('append-only');
  });

  it('finishes the game when the 2nd player reaches the target and ranks by arrival', async () => {
    // round 2: dealer b → order b,c,d,host ; cards 4
    const order2 = [[U.b, pid.b, 1], [U.c, pid.c, 1], [U.d, pid.d, 1], [U.host, pid.host, 0]] as const; // 1+1+1+0 = 3 ≠ 4
    for (const [u, p, v] of order2) await rpc(u, 'submit_prediction', roundId, p, v);
    await rpc(U.host, 'start_playing', roundId);
    await rpc(U.host, 'set_recording_mode', roundId, 'quick');
    await fails(rpc(U.host, 'record_trick', roundId, pid.b), 'wrong_recording_mode');
    const act = { [pid.host]: 0, [pid.b]: 1, [pid.c]: 1, [pid.d]: 2 };
    const pts = { [pid.host]: 3, [pid.b]: 3, [pid.c]: 3, [pid.d]: 10 };
    const res = JSON.stringify(Object.keys(act).map((p) => ({ player_id: p, actual: act[p], points: pts[p] })));
    const out = await rpc(U.host, 'complete_round', roundId, res, 3, pid.c);
    // scores: host -1+3=2, b -2+3=1, c 3+3=6, d -2+10=8 → target 6: c(6) and d(8) reached → finished; c reached... both round 2; d scored higher at that point
    expect(out.finished).toBe(true);
    const gp = await rows(U.b, 'select player_id, final_score, finish_rank, reached_target_round from public.game_players where game_id=$1 order by finish_rank', [gameId]);
    expect(gp.map((x) => x.player_id).slice(0, 2)).toEqual([pid.d, pid.c]);
    expect(gp.map((x) => x.finish_rank)).toEqual([1, 2, 3, 4]);
    const [game] = await rows(U.b, 'select status, finished_at from public.games where id=$1', [gameId]);
    expect(game.status).toBe('finished');
    expect(game.finished_at).not.toBeNull();
    expect(await rows(U.b, "select * from public.rounds where game_id=$1 and status<>'completed'", [gameId])).toHaveLength(0);
  });
});

describe('winners are the players at/above the target when the game ends', () => {
  it('a player who reached the target then fell back is not ranked among the winners', async () => {
    const ids = [pid.host, pid.b, pid.c, pid.d];
    const g = await rpc(U.host, 'create_game', groupId, 'drop-back', ids, pid.host, 3, 2, JSON.stringify(formula), JSON.stringify(sequence), 'multi');
    await db.exec(`update games set rules_version = 1, scoring_config = '${JSON.stringify(formula)}' where id = '${g.game_id}'`);
    let rid = await rpc(U.host, 'start_game', g.game_id, 5);
    const play = async (order: [string, string, number][], actual: number[], points: number[], nextCards: number, nextDealer: string) => {
      for (const [u, p, v] of order) await rpc(u, 'submit_prediction', rid, p, v);
      await rpc(U.host, 'start_playing', rid);
      await rpc(U.host, 'set_recording_mode', rid, 'quick');
      const res = JSON.stringify(ids.map((p, i) => ({ player_id: p, actual: actual[i], points: points[i] })));
      return rpc(U.host, 'complete_round', rid, res, nextCards, nextDealer);
    };
    // round 1 (5 cards, order host,b,c,d): host +3 reaches the target alone
    let out = await play([[U.host, pid.host, 0], [U.b, pid.b, 0], [U.c, pid.c, 0], [U.d, pid.d, 1]], [3, 1, 1, 0], [3, 1, 0, 0], 4, pid.b);
    expect(out.finished).toBe(false);
    rid = out.next_round_id;
    // round 2 (4 cards, order b,c,d,host): host -2 (falls to 1), b → 4, c → 3
    out = await play([[U.b, pid.b, 0], [U.c, pid.c, 0], [U.d, pid.d, 0], [U.host, pid.host, 1]], [1, 1, 1, 1], [-2, 3, 3, 0], 3, pid.c);
    expect(out.finished).toBe(true);
    const gp = await rows(U.b, 'select player_id, final_score, finish_rank from public.game_players where game_id=$1 order by finish_rank', [g.game_id]);
    expect(gp.map((x) => x.player_id)).toEqual([pid.b, pid.c, pid.host, pid.d]); // host reached 3 in round 1 but ended on 1
    expect(gp.map((x) => x.final_score)).toEqual([4, 3, 1, 0]);
  });
});
