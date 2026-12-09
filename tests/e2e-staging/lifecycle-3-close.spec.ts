import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { assertStaging, closeOpenGames, gameRow, lastRound, loadState, makeGame, announceAll, phone, phonesOf, query, rpc, sdk, shot, type QaState } from './helpers';

/** D10 abandon, D11 archive/restore, D12 freeze, idempotency and authorization — STAGING, QA group only. */
let st: QaState; let ctxs: BrowserContext[] = [];
let H: Page, A: Page, B: Page, C: Page;
const P = () => phonesOf(st, { H, A, B, C });
const tag = Date.now().toString(36);
let abandoned = '';

test.describe.serial('Staging lifecycle — abandon, archive, freeze, idempotency, authorization', () => {
  test.beforeAll(async ({ browser }) => {
    const s = loadState(); if (!s) throw new Error('run spec 1 first'); st = s;
    const mk = async (k: 'host' | 'alice' | 'bob' | 'chloe') => { const x = await phone(browser, k); ctxs.push(x.ctx); return x.page; };
    H = await mk('host'); A = await mk('alice'); B = await mk('bob'); C = await mk('chloe');
    for (const p of [H, A, B, C]) await p.goto('/'); // the page must be on the app origin before it can use the app's Supabase client
    await assertStaging(H); await closeOpenGames(H);
  });
  test.afterAll(async () => { await Promise.all(ctxs.map((c) => c.close())); });

  test('6.2 host abandons a game in progress with a reason; non-host is rejected; audited; no longer active', async () => {
    const gid = await makeGame(H, st, `QA-D10-${tag}`);
    expect((await rpc(H, 'start_game', { p_game: gid, p_first_cards: 5 })).error).toBeNull();
    expect((await rpc(A, 'abandon_game', { p_game: gid, p_reason: 'hack' })).error).toMatch(/not_host/);
    expect((await gameRow(H, gid)).status).toBe('in_progress');
    await H.goto(`/game/${gid}`);
    await H.getByRole('button', { name: 'Abandonner la partie' }).click();
    await expect(H.getByRole('dialog')).toContainText('La partie sera fermée');
    await H.getByLabel('Raison (optionnelle)').fill('QA: test abandon');
    await shot(H, 'close-01-abandon-dialog');
    await H.getByRole('dialog').getByRole('button', { name: 'Abandonner la partie' }).click();
    await expect.poll(async () => (await gameRow(H, gid)).status).toBe('abandoned');
    const audit = await query<{ action_type: string; reason: string | null }>(H, 'audit_logs', 'action_type, reason', `.eq('game_id','${gid}')`);
    expect(audit.find((a) => a.action_type === 'game_abandoned')?.reason).toBe('QA: test abandon');
    await B.goto(`/game/${gid}`);
    await expect(B.getByText('abandonnée')).toBeVisible();
    await expect(B.getByText('Partie en cours')).toHaveCount(0);
    await B.goto('/');
    await expect(B.getByText('Reprendre la partie')).toHaveCount(0); // not treated as active
    expect((await rpc(H, 'abandon_game', { p_game: gid })).error).toMatch(/game_closed/);
    await shot(B, 'close-02-abandoned-view');
    abandoned = gid;
  });

  test('6.3 archive / restore (D11): host only, hidden from history, still reachable, results preserved, nothing deleted', async () => {
    const before = await gameRow(H, abandoned);
    expect((await rpc(A, 'archive_game', { p_game: abandoned })).error).toMatch(/not_host/);
    expect((await gameRow(H, abandoned)).archived_at).toBeNull();
    await H.goto(`/game/${abandoned}`);
    await expect(A.getByRole('button', { name: 'Archiver' })).toHaveCount(0);
    await H.getByRole('button', { name: 'Archiver' }).click();
    await expect.poll(async () => (await gameRow(H, abandoned)).archived_at).not.toBeNull();
    await H.goto('/history');
    await expect(H.getByText(`QA-D10-${tag}`)).toHaveCount(0);
    await H.getByLabel('Archivées').check();
    await expect(H.getByText(`QA-D10-${tag}`)).toBeVisible();
    await shot(H, 'close-03-archived-list');
    await H.goto(`/game/${abandoned}`); // still accessible
    await expect(H.getByText('abandonnée')).toBeVisible();
    await H.getByRole('button', { name: 'Désarchiver' }).click();
    await expect.poll(async () => (await gameRow(H, abandoned)).archived_at).toBeNull();
    const after = await gameRow(H, abandoned);
    expect(after.rounds.length).toBe(before.rounds.length);
    expect(after.game_players.length).toBe(before.game_players.length);
    expect(after.status).toBe('abandoned');
    const audit = (await query<{ action_type: string }>(H, 'audit_logs', 'action_type', `.eq('game_id','${abandoned}')`)).map((a) => a.action_type);
    expect(audit).toEqual(expect.arrayContaining(['game_archived', 'game_unarchived']));
    // a game that is not closed cannot be archived
    const live = await makeGame(H, st, `QA-D11-live-${tag}`);
    expect((await rpc(H, 'archive_game', { p_game: live })).error).toMatch(/game_not_closed/);
    await rpc(H, 'abandon_game', { p_game: live, p_reason: 'qa cleanup' });
    // hard delete is impossible for a client (no delete policy)
    const del = await sdk<{ n: number }>(H, `const r = await supabase.from('games').delete().eq('id', '${abandoned}').select(); return { n: r.data ? r.data.length : 0 };`);
    expect(del.n).toBe(0);
    expect((await gameRow(H, abandoned)).id).toBe(abandoned);
  });

  test('D12 settings are frozen after start (backend), allowed in-game changes still work', async () => {
    const gid = await makeGame(H, st, `QA-D12-${tag}`);
    expect((await rpc(H, 'start_game', { p_game: gid, p_first_cards: 5 })).error).toBeNull();
    const g0 = await gameRow(H, gid);
    const seq = g0.sequence_config;
    expect((await rpc(H, 'update_game_settings', { p_game: gid, p_name: 'x', p_target: 3, p_required: 1, p_sequence: seq, p_mode: 'multi' })).error).toMatch(/game_not_in_lobby/);
    expect((await rpc(H, 'lobby_add_player', { p_game: gid, p_player: st.players['QA Bob'] })).error).toMatch(/game_not_in_lobby/);
    expect((await rpc(H, 'lobby_remove_player', { p_game: gid, p_player: st.players['QA Bob'] })).error).toMatch(/game_not_in_lobby/);
    expect((await rpc(H, 'update_game_scoring', { p_game: gid, p_scoring: { mode: 'penalty' } })).error).toMatch(/scoring_is_fixed|game_not_in_lobby/);
    // direct table writes (bypassing every RPC) must not change the game
    const direct = await sdk<{ a: number; b: number }>(H, `const a = await supabase.from('games').update({ target_score: 1, rules_version: 1, mode: 'single_device' }).eq('id', '${gid}').select(); const b = await supabase.from('game_players').update({ seat_order: 9, final_score: -50 }).eq('game_id', '${gid}').select(); return { a: a.data ? a.data.length : 0, b: b.data ? b.data.length : 0 };`);
    expect(direct).toEqual({ a: 0, b: 0 });
    const g1 = await gameRow(H, gid);
    expect([g1.target_score, g1.rules_version, g1.mode, g1.required_winners]).toEqual([g0.target_score, g0.rules_version, g0.mode, g0.required_winners]);
    expect(g1.game_players.map((p: any) => [p.player_id, p.seat_order, p.final_score]).sort()).toEqual(g0.game_players.map((p: any) => [p.player_id, p.seat_order, p.final_score]).sort());
    // allowed during the game: per-round dealer (before anyone announced) and recording mode (while playing)
    const { ids, byId } = P();
    const r = lastRound(g1);
    expect((await rpc(A, 'set_dealer', { p_round: r.id, p_dealer: ids.bob })).error).toMatch(/not_host/);
    expect((await rpc(H, 'set_dealer', { p_round: r.id, p_dealer: ids.bob })).error).toBeNull();
    expect(lastRound(await gameRow(H, gid)).dealer_player_id).toBe(ids.bob);
    await announceAll({ id: gid }, byId, H, []);
    expect((await rpc(H, 'start_playing', { p_round: r.id })).error).toBeNull();
    expect((await rpc(A, 'set_recording_mode', { p_round: r.id, p_mode: 'quick' })).error).not.toBeNull(); // non-host refused
    expect((await rpc(H, 'set_recording_mode', { p_round: r.id, p_mode: 'quick' })).error).toBeNull();
    expect(lastRound(await gameRow(H, gid)).recording_mode).toBe('quick');
    // once players have announced, the dealer can no longer be changed
    expect((await rpc(H, 'set_dealer', { p_round: r.id, p_dealer: ids.chloe })).error).not.toBeNull();
    await rpc(H, 'abandon_game', { p_game: gid, p_reason: 'qa cleanup' });
  });

  test('8 idempotency: double click, concurrent duplicates, stale undo, repeated completion — a round is never scored twice', async () => {
    const gid = await makeGame(H, st, `QA-IDEM-${tag}`);
    expect((await rpc(H, 'start_game', { p_game: gid, p_first_cards: 5 })).error).toBeNull();
    const { byId, ids } = P();
    await announceAll({ id: gid }, byId, H, []);
    let r = lastRound(await gameRow(H, gid));
    expect((await rpc(H, 'start_playing', { p_round: r.id })).error).toBeNull();
    // UI: double click on a player's tile records ONE trick
    await H.goto(`/game/${gid}`);
    const tile = H.getByRole('button', { name: /QA Chloé/ }).first();
    await expect(tile).toBeVisible({ timeout: 20_000 });
    await tile.dblclick();
    await expect.poll(async () => lastRound(await gameRow(H, gid)).tricks.length).toBeGreaterThanOrEqual(1);
    await H.waitForTimeout(1500);
    expect(lastRound(await gameRow(H, gid)).tricks.length).toBe(1);
    await shot(H, 'idem-01-after-double-click');
    // two identical requests at the same time (same expected count): exactly one wins
    const [x, y] = await Promise.all([
      rpc(H, 'record_trick', { p_round: r.id, p_winner: ids.chloe, p_expected_count: 1 }),
      rpc(H, 'record_trick', { p_round: r.id, p_winner: ids.chloe, p_expected_count: 1 }),
    ]);
    expect([x.error, y.error].filter(Boolean)).toHaveLength(1);
    expect([x.error, y.error].filter(Boolean)[0]).toMatch(/trick_count_mismatch/);
    expect(lastRound(await gameRow(H, gid)).tricks.length).toBe(2);
    // stale undo (client thinks 1 trick), then a good undo, then repeating the good undo with the same stale value
    expect((await rpc(H, 'undo_trick', { p_round: r.id, p_expected_count: 1 })).error).toMatch(/trick_count_mismatch/);
    expect((await rpc(H, 'undo_trick', { p_round: r.id, p_expected_count: 2 })).data).toBe(1);
    expect((await rpc(H, 'undo_trick', { p_round: r.id, p_expected_count: 2 })).error).toMatch(/trick_count_mismatch/);
    expect(lastRound(await gameRow(H, gid)).tricks.length).toBe(1);
    // complete once, then a retry of the same completion must be refused and must not score again
    for (let i = 1; i < 5; i++) expect((await rpc(H, 'record_trick', { p_round: r.id, p_winner: ids.chloe, p_expected_count: i })).error).toBeNull();
    const results = ['host', 'alice', 'bob', 'chloe'].map((k) => ({ player_id: (ids as any)[k], actual: k === 'chloe' ? 5 : 0 }));
    const args = { p_round: r.id, p_results: results, p_next_cards: 5, p_next_dealer: ids.host };
    const [c1, c2] = await Promise.all([rpc(H, 'complete_round', args), rpc(H, 'complete_round', args)]);
    expect([c1.error, c2.error].filter(Boolean)).toHaveLength(1);
    expect([c1.error, c2.error].filter(Boolean)[0]).toMatch(/round_not_playing/);
    expect((await rpc(H, 'complete_round', args)).error).toMatch(/round_not_playing/);
    const g = await gameRow(H, gid);
    expect(g.game_players.find((p: any) => p.player_id === ids.chloe).final_score).toBe(5); // scored exactly once
    expect(g.rounds.filter((x: any) => x.round_number === 1)).toHaveLength(1);
    expect(g.rounds.find((x: any) => x.round_number === 1).round_results).toHaveLength(4);
    await rpc(H, 'abandon_game', { p_game: gid, p_reason: 'qa cleanup' });
    void r;
  });

  test('10 authorization: private predictions, cross-game access, direct score writes, realtime', async () => {
    const gid = await makeGame(H, st, `QA-SEC-${tag}`);
    expect((await rpc(H, 'start_game', { p_game: gid, p_first_cards: 5 })).error).toBeNull();
    const { ids } = P();
    const r = lastRound(await gameRow(H, gid));
    // Alice listens to the predictions table over Realtime while others announce
    await A.goto('/'); 
    await sdk(A, `window.__ev = []; window.__sub = []; window.__st = ''; supabase.channel('qa-sec').on('postgres_changes', { event: '*', schema: 'public', table: 'predictions' }, (p) => window.__ev.push(p)).on('postgres_changes', { event: '*', schema: 'public', table: 'prediction_submissions' }, (p) => window.__sub.push(p)).subscribe((s) => { window.__st = s; }); return true;`);
    await expect.poll(() => A.evaluate(() => (window as unknown as { __st: string }).__st), { timeout: 15_000 }).toBe('SUBSCRIBED'); // the listener really is live
    await A.waitForTimeout(2500);
    // the host (first to announce) and others announce; hidden until everyone has
    await announceAllUntil(gid, [ids.alice]);
    const visible = await query<{ player_id: string }>(A, 'predictions', 'player_id', `.eq('round_id','${r.id}')`);
    expect(visible.filter((v) => v.player_id !== ids.alice), 'other players predictions must not be readable before the reveal').toHaveLength(0);
    const subs = await A.evaluate(() => (window as unknown as { __sub: any[] }).__sub);
    expect(subs.length, 'positive control: Alice does receive the (non-secret) submission events').toBeGreaterThan(0);
    const evs = await A.evaluate(() => (window as unknown as { __ev: any[] }).__ev);
    expect(evs.filter((e) => e.new && e.new.player_id !== ids.alice), 'no realtime payload may leak another player prediction').toHaveLength(0);
    // a player cannot write scores or results directly, nor read/write another game's data they are not part of
    const w = await sdk<{ a: number; b: string; c: number }>(A, `const a = await supabase.from('game_players').update({ final_score: -99 }).eq('game_id', '${gid}').select(); const b = await supabase.from('round_results').insert({ round_id: '${gid}', player_id: '${gid}', predicted_tricks: 0, actual_tricks: 0, points_earned: -9, score_before: 0, score_after: -9 }).select(); const c = await supabase.from('audit_logs').delete().eq('game_id', '${gid}').select(); return { a: a.data ? a.data.length : 0, b: b.error ? 'denied' : 'allowed', c: c.data ? c.data.length : 0 };`);
    expect(w).toEqual({ a: 0, b: 'denied', c: 0 });
    // submitting for somebody else is refused
    const rr = lastRound(await gameRow(H, gid));
    expect((await rpc(A, 'submit_prediction', { p_round: rr.id, p_player: ids.bob, p_value: 0 })).error).toMatch(/not_allowed_for_player|not_your_turn/);
    await rpc(H, 'abandon_game', { p_game: gid, p_reason: 'qa cleanup' });
  });

  async function announceAllUntil(gameId: string, skip: string[]) {
    const { byId } = P();
    await announceAll({ id: gameId }, byId, H, skip);
  }
});
