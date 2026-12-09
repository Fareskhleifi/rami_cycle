import { beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_SEQUENCE } from '@/features/game';

/** Game lifecycle (D8 leave/withdrawal, D10 cancel/abandon, D11 archive, D12 lobby editing) + idempotent tricks, on the real migrations. */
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
let T = '', B = '', C = '', D = '';
const owner = (): Record<string, string> => ({ [T]: U.host, [B]: U.b, [C]: U.c, [D]: U.d });
const seq = JSON.stringify(DEFAULT_SEQUENCE);
const scoring = JSON.stringify({ mode: 'penalty' });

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
  const g = await rpc(U.host, 'create_group', 'Lifecycle', 'Tester');
  groupId = g.group_id; T = g.player_id;
  B = (await rpc(U.b, 'join_group', g.invite_code, null, 'Bob')).player_id;
  C = (await rpc(U.c, 'join_group', g.invite_code, null, 'Carl')).player_id;
  D = (await rpc(U.d, 'join_group', g.invite_code, null, 'Dana')).player_id;
});

// one unfinished game per group: tidy the previous test's game (direct SQL, test database only)
const lobby = async (name: string, players = [T, B, C, D], required = 2) => {
  await db.exec("update public.games set status = 'cancelled' where status in ('lobby','in_progress')");
  return (await rpc(U.host, 'create_game', groupId, name, players, T, 10, required, scoring, seq, 'multi')).game_id as string;
};
const started = async (name: string) => {
  const gid = await lobby(name);
  const rid: string = await rpc(U.host, 'start_game', gid, 4);
  return { gid, rid };
};
const game = async (gid: string) => (await rows(U.host, 'select * from public.games where id=$1', [gid]))[0];
const seats = async (gid: string) => rows<{ player_id: string; seat_order: number }>(U.host, 'select player_id, seat_order from public.game_players where game_id=$1 order by seat_order', [gid]);
const audit = async (gid: string) => (await rows<{ action_type: string }>(U.host, 'select action_type from public.audit_logs where game_id=$1 order by created_at', [gid])).map((x) => x.action_type);

describe('cancel / abandon (D10)', () => {
  it('lobby → cancelled; in progress → abandoned; a closed game cannot be closed again', async () => {
    const a = await lobby('cancel-lobby');
    await rpc(U.host, 'abandon_game', a, 'plus personne');
    expect((await game(a)).status).toBe('cancelled');
    await fails(rpc(U.host, 'abandon_game', a), 'game_closed');

    const { gid } = await started('abandon-live');
    await rpc(U.host, 'abandon_game', gid, 'arrêt');
    expect((await game(gid)).status).toBe('abandoned');
    expect(await audit(gid)).toContain('game_abandoned');
  });
  it('only the host may close a game', async () => {
    const a = await lobby('cancel-denied');
    await fails(rpc(U.b, 'abandon_game', a), 'not_host');
    expect((await game(a)).status).toBe('lobby');
  });
});

describe('archive (D11): hide, never delete', () => {
  it('only closed games, only the host, reversible, nothing deleted', async () => {
    const a = await lobby('archive-me');
    await fails(rpc(U.host, 'archive_game', a), 'game_not_closed');
    await rpc(U.host, 'abandon_game', a);
    await fails(rpc(U.b, 'archive_game', a), 'not_host');
    await rpc(U.host, 'archive_game', a);
    expect((await game(a)).archived_at).not.toBeNull();
    await fails(rpc(U.host, 'archive_game', a), 'already_archived');
    expect((await seats(a)).length).toBe(4); // data intact
    await rpc(U.host, 'unarchive_game', a);
    expect((await game(a)).archived_at).toBeNull();
    await fails(rpc(U.host, 'unarchive_game', a), 'not_archived');
    expect(await audit(a)).toEqual(expect.arrayContaining(['game_archived', 'game_unarchived']));
  });
});

describe('lobby editing (D12): lobby only', () => {
  const sc = { minCards: 1, maxCards: 5, initialDirection: 'desc', mode: 'pingpong' };
  it('the host edits settings in the lobby; everything is frozen at start', async () => {
    const gid = await lobby('edit-me');
    await rpc(U.host, 'update_game_settings', gid, 'Renommée', 7, 1, sc, 'multi');
    const g = await game(gid);
    expect([g.name, g.target_score, g.required_winners]).toEqual(['Renommée', 7, 1]);
    await fails(rpc(U.b, 'update_game_settings', gid, 'x', 7, 1, sc, 'multi'), 'not_host');
    await fails(rpc(U.host, 'update_game_settings', gid, 'x', 0, 1, sc, 'multi'), 'target_invalid');
    await fails(rpc(U.host, 'update_game_settings', gid, 'x', 7, 4, sc, 'multi'), 'required_winners_invalid');
    await fails(rpc(U.host, 'update_game_settings', gid, 'x', 7, 1, { ...sc, minCards: 3, maxCards: 2 }, 'multi'), 'sequence_invalid');
    await rpc(U.host, 'start_game', gid, 4);
    await fails(rpc(U.host, 'update_game_settings', gid, 'tard', 8, 1, sc, 'multi'), 'game_not_in_lobby');
    await fails(rpc(U.host, 'lobby_add_player', gid, C), 'game_not_in_lobby');
    await fails(rpc(U.host, 'lobby_remove_player', gid, C), 'game_not_in_lobby');
  });
  it('add / remove players keeps seats contiguous; a table under 3 cannot start; the host cannot be removed', async () => {
    const gid = await lobby('seats', [T, B, C]);
    await rpc(U.host, 'lobby_add_player', gid, D);
    await fails(rpc(U.host, 'lobby_add_player', gid, D), 'duplicate_players');
    await rpc(U.host, 'lobby_remove_player', gid, B);
    expect((await seats(gid)).map((s) => s.seat_order)).toEqual([0, 1, 2]);
    await fails(rpc(U.host, 'lobby_remove_player', gid, T), 'host_transfer_required');
    await rpc(U.host, 'lobby_remove_player', gid, C);
    await fails(rpc(U.host, 'start_game', gid, 4), 'player_count_invalid');
  });
});

describe('leave (D8) and the host rule (D9 not decided)', () => {
  it('leaving the lobby removes the player and reseats the others', async () => {
    const gid = await lobby('leave-lobby');
    expect(await rpc(U.b, 'leave_game', gid)).toMatchObject({ left: true, phase: 'lobby' });
    expect((await seats(gid)).map((s) => s.player_id)).toEqual([T, C, D]);
    await fails(rpc(U.b, 'leave_game', gid), 'not_in_game');
  });
  it('the host cannot leave: no silent change of group permissions', async () => {
    const gid = await lobby('host-leave');
    await fails(rpc(U.host, 'leave_game', gid), 'host_transfer_required');
    expect((await rows(U.host, `select 1 from public.group_members where player_id=$1 and role='host'`, [T])).length).toBe(1);
  });
  it('leaving a game in progress is a withdrawal: still in this round, out from the next, ranked after the eliminated', async () => {
    const { gid, rid } = await started('leave-live');
    expect(await rpc(U.b, 'leave_game', gid)).toMatchObject({ left: true, phase: 'in_progress', out_from_round: 2 });
    const me = (await rows(U.host, 'select withdrawn, eliminated_round from public.game_players where game_id=$1 and player_id=$2', [gid, B]))[0];
    expect(me).toEqual({ withdrawn: true, eliminated_round: 1 });
    await fails(rpc(U.b, 'leave_game', gid), 'already_out');

    // round 1 still counts Bob: predictions in seat order, then the real result
    const order = (await seats(gid)).map((s) => s.player_id);
    const r1 = (await rows(U.host, 'select * from public.rounds where id=$1', [rid]))[0];
    const di = order.indexOf(r1.dealer_player_id);
    const order1 = [...order.slice(di), ...order.slice(0, di)]; // the dealer announces first, the player before the dealer last
    for (const p of order1) await rpc(owner()[p], 'submit_prediction', rid, p, 0); // 0 each: never forbidden with 4 cards
    await rpc(U.host, 'start_playing', rid);
    const actuals = Object.fromEntries(order.map((p, i) => [p, i === 0 ? r1.cards_per_player : 0]));
    for (let i = 0; i < r1.cards_per_player; i++) await rpc(U.host, 'record_trick', rid, order[0]);
    const done = await rpc(U.host, 'complete_round', rid, JSON.stringify(order.map((p) => ({ player_id: p, actual: actuals[p] }))), 1, T);
    expect(done.finished).toBe(false);

    // round 2: Bob is out, the game goes on with 3
    const r2 = (await rows(U.host, 'select id from public.rounds where game_id=$1 and round_number=2', [gid]))[0];
    const next = await rpc(U.host, 'forbidden_prediction', r2.id, T).catch((e: Error) => e.message);
    expect(next === null || typeof next === 'number' || next === 'unknown_player').toBe(true);
    await fails(rpc(U.b, 'submit_prediction', r2.id, B, 0), 'unknown_player');
    const st = await rows(U.host, 'select player_id, withdrawn from public.game_players where game_id=$1', [gid]);
    expect(st.filter((x) => x.withdrawn).map((x) => x.player_id)).toEqual([B]);
  });
});

describe('idempotent trick recording', () => {
  it('a retried / double-tapped request is refused instead of recording a second trick', async () => {
    const { rid } = await started('tricks');
    const players = (await rows<{ player_id: string }>(U.host, 'select gp.player_id from public.game_players gp join public.rounds r on r.game_id = gp.game_id where r.id=$1 order by gp.seat_order', [rid])).map((x) => x.player_id);
    const r = (await rows(U.host, 'select * from public.rounds where id=$1', [rid]))[0];
    const first = players.indexOf(r.dealer_player_id);
    const order = [...players.slice(first), ...players.slice(0, first)];
    for (const p of order) await rpc(owner()[p], 'submit_prediction', rid, p, 0);
    await rpc(U.host, 'start_playing', rid);
    expect(await rpc(U.host, 'record_trick', rid, order[0], 0)).toBe(1);
    await fails(rpc(U.host, 'record_trick', rid, order[0], 0), 'trick_count_mismatch'); // same request replayed
    expect(await rpc(U.host, 'record_trick', rid, order[1], 1)).toBe(2);
    await fails(rpc(U.host, 'undo_trick', rid, 1), 'trick_count_mismatch');
    expect(await rpc(U.host, 'undo_trick', rid, 2)).toBe(1);
    // legacy callers without the argument still work
    expect(await rpc(U.host, 'record_trick', rid, order[1])).toBe(2);
  });
});

describe('permissions on the new functions', () => {
  it('anon can execute none of them', async () => {
    const r = await db.query<{ fn: string }>(`select p.proname fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname='public' and p.proname = any($1) and has_function_privilege('anon', p.oid, 'execute')`,
      [['abandon_game', 'archive_game', 'unarchive_game', 'update_game_settings', 'lobby_add_player', 'lobby_remove_player', 'leave_game', 'record_trick', 'undo_trick']]);
    expect(r.rows).toEqual([]);
  });
});

describe('withdrawn vs eliminated: ranking and rounds (D8 + elimination together)', () => {
  const six = JSON.stringify({ minCards: 6, maxCards: 6, initialDirection: 'desc', mode: 'pingpong' });
  const pid = (g: string) => rows<{ player_id: string; eliminated_round: number | null; withdrawn: boolean; finish_rank: number | null; final_score: number }>(U.host, 'select player_id, eliminated_round, withdrawn, finish_rank, final_score from public.game_players where game_id=$1', [g]);

  async function playRound(gid: string, rid: string, roundNo: number, winner: string) {
    const gps = await pid(gid);
    const inRound = gps.filter((x) => x.eliminated_round === null || x.eliminated_round >= roundNo).map((x) => x.player_id);
    for (let pass = 0; pass < inRound.length; pass++)
      for (const p of inRound) { try { await rpc(owner()[p], 'submit_prediction', rid, p, 0); } catch (e) { /* not this player's turn yet / already announced */ } }
    await rpc(U.host, 'start_playing', rid);
    for (let i = 0; i < 6; i++) await rpc(U.host, 'record_trick', rid, winner, i);
    const actuals = inRound.map((p) => ({ player_id: p, actual: p === winner ? 6 : 0 }));
    return rpc(U.host, 'complete_round', rid, JSON.stringify(actuals), 6, T);
  }

  it('a withdrawal never becomes an elimination, a withdrawn player is not scored after leaving, and the ranking is survivors → eliminated (later first) → withdrawn', async () => {
    await db.exec("update public.games set status = 'cancelled' where status in ('lobby','in_progress')");
    const gid = (await rpc(U.host, 'create_game', groupId, 'rank-mix', [T, B, C, D], T, 10, 1, scoring, six, 'multi')).game_id as string;
    let rid: string = await rpc(U.host, 'start_game', gid, 6);

    await rpc(U.b, 'leave_game', gid); // Bob withdraws during round 1 (still counted in it)
    let r = await playRound(gid, rid, 1, C); // Carl +6
    expect(r.finished).toBe(false); rid = r.next_round_id;
    let st = await pid(gid);
    expect(st.find((x) => x.player_id === B)).toMatchObject({ withdrawn: true, eliminated_round: 1, final_score: 0 });
    await fails(rpc(U.b, 'submit_prediction', rid, B, 0), 'unknown_player'); // out from round 2

    r = await playRound(gid, rid, 2, C); // Carl +6 = 12 → eliminated (round 2)
    rid = r.next_round_id;
    st = await pid(gid);
    expect(st.find((x) => x.player_id === C)).toMatchObject({ withdrawn: false, eliminated_round: 2 });
    expect(st.find((x) => x.player_id === B)).toMatchObject({ withdrawn: true, eliminated_round: 1, final_score: 0 }); // frozen, not overwritten

    r = await playRound(gid, rid, 3, D); rid = r.next_round_id; // Dana +6
    r = await playRound(gid, rid, 4, D); // Dana +6 = 12 → eliminated (round 4) → only Tester left → game over
    expect(r.finished).toBe(true);
    st = await pid(gid);
    const rank = (p: string) => st.find((x) => x.player_id === p)!.finish_rank!;
    expect(rank(T)).toBeLessThan(rank(D));
    expect(rank(D)).toBeLessThan(rank(C));   // eliminated later ranks first
    expect(rank(C)).toBeLessThan(rank(B));   // withdrawn after every eliminated player
    expect(st.find((x) => x.player_id === B)!.final_score).toBe(0);
    expect((await game(gid)).status).toBe('finished');
  });
});
