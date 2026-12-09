import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { assertStaging, announceAll, closeOpenGames, finishRound, gameRow, lastRound, loadState, makeGame, nextToAnnounce, phone, phonesOf, rpc, shot, type QaState } from './helpers';

/**
 * Active-game lifecycle on STAGING (D8 withdrawal). Uses the persistent QA phones created by spec 1.
 * Game flow is driven through the app's own RPCs from each player's browser; the lifecycle actions and what the
 * players SEE are exercised through the real UI.
 */
let st: QaState; let ctxs: BrowserContext[] = [];
let H: Page, A: Page, B: Page, C: Page;
let gid = '';
const P = () => phonesOf(st, { H, A, B, C });
const ratio = async (p: Page, id: string) => gameRow(p, id);

test.describe.serial('Staging lifecycle — leaving a game in progress (D8)', () => {
  test.beforeAll(async ({ browser }) => {
    const s = loadState(); if (!s) throw new Error('run spec 1 first (QA group missing)'); st = s;
    const mk = async (k: 'host' | 'alice' | 'bob' | 'chloe') => { const x = await phone(browser, k); ctxs.push(x.ctx); return x.page; };
    H = await mk('host'); A = await mk('alice'); B = await mk('bob'); C = await mk('chloe');
    await H.goto('/'); await assertStaging(H);
    await closeOpenGames(H);
  });
  test.afterAll(async () => { await Promise.all(ctxs.map((c) => c.close())); });

  test('start a 4-player game through the UI', async () => {
    gid = await makeGame(H, st, `QA-D8-${Date.now().toString(36)}`, { target: 10, required: 1 });
    await H.goto(`/game/${gid}`);
    await H.getByRole('button', { name: 'Démarrer la partie' }).click();
    await expect(H.getByText('Manche 1')).toBeVisible({ timeout: 20_000 });
    for (const p of [A, B, C]) { await p.goto(`/game/${gid}`); await expect(p.getByText('Manche 1')).toBeVisible({ timeout: 20_000 }); }
    await shot(H, 'active-01-round1-host');
  });

  test('6.1 Alice leaves BEFORE announcing: confirmation, still counted in round 1, host answers for her', async () => {
    await A.getByRole('button', { name: 'Quitter la partie' }).click();
    await expect(A.getByRole('dialog')).toContainText('Votre score est figé');
    await shot(A, 'active-02-leave-confirm');
    await A.getByRole('button', { name: 'Quitter', exact: true }).click();
    const alice = st.players['QA Alice'];
    await expect.poll(async () => (await ratio(H, gid)).game_players.find((x: any) => x.player_id === alice).withdrawn).toBe(true);
    let g = await ratio(H, gid);
    expect(g.game_players.find((x: any) => x.player_id === alice).eliminated_round).toBe(1); // out FROM round 2
    expect(g.status).toBe('in_progress');
    // repeated leave and any attempt to come back are refused by the server
    expect((await rpc(A, 'leave_game', { p_game: gid })).error).toMatch(/already_out/);
    expect((await rpc(H, 'lobby_add_player', { p_game: gid, p_player: alice })).error).toMatch(/game_not_in_lobby/);
    // everybody else sees "A quitté" (grey), not "Éliminé"
    await H.reload();
    const aliceRow = H.locator('div', { hasText: 'QA Alice' }).filter({ has: H.locator('[data-status="withdrawn"]') }).first();
    await expect(aliceRow).toBeVisible();
    await expect(H.locator('[data-status="withdrawn"]')).toContainText('A quitté');
    await expect(H.locator('[data-status="eliminated"]')).toHaveCount(0);
    await shot(H, 'active-03-withdrawn-badge');
    // round 1 must complete: the others announce through their own phones, the host answers for Alice through the UI
    const by = P().byId;
    for (let i = 0; i < 8; i++) {
      g = await ratio(H, gid); const r = lastRound(g);
      if (r.status !== 'predicting') break;
      const next = nextToAnnounce(g, r)!;
      if (next === alice) {
        await H.reload();
        await expect(H.getByRole('heading', { name: 'Annonce de QA Alice' })).toBeVisible({ timeout: 20_000 });
        await shot(H, 'active-04-host-answers-for-withdrawn');
        await H.getByRole('button', { name: '0', exact: true }).click();
        await H.getByRole('button', { name: 'Confirmer ma prédiction' }).click();
        await expect.poll(async () => lastRound(await ratio(H, gid)).prediction_submissions.some((s: any) => s.player_id === alice)).toBe(true);
      } else await announceAll({ id: gid }, by, H, [alice]);
    }
    expect(lastRound(await ratio(H, gid)).status).toBe('revealed');
  });

  test('6.1 round 1 completes with Alice counted; round 2 excludes her; her score is frozen; she cannot announce; dealer skips her', async () => {
    const { byId, ids } = P();
    const done = await finishRound(H, gid, ids.chloe); // Chloé takes all 5 tricks → +5, others announced 0 → +0
    expect(done.finished).toBe(false);
    const g = await ratio(H, gid);
    const alice = g.game_players.find((x: any) => x.player_id === ids.alice);
    expect(alice).toMatchObject({ withdrawn: true, eliminated_round: 1, final_score: 0 });
    expect(g.game_players.find((x: any) => x.player_id === ids.chloe).final_score).toBe(5);
    const r2 = lastRound(g);
    expect(r2.round_number).toBe(2);
    expect(r2.dealer_player_id).not.toBe(ids.alice);
    expect((await rpc(A, 'submit_prediction', { p_round: r2.id, p_player: ids.alice, p_value: 0 })).error).toMatch(/unknown_player|not_allowed/);
    // Alice reconnects (reload): sees the withdrawn card, no prediction panel, nothing duplicated
    await A.goto(`/game/${gid}`);
    await expect(A.getByText('Vous avez quitté la partie')).toBeVisible({ timeout: 20_000 });
    await expect(A.getByRole('button', { name: 'Confirmer ma prédiction' })).toHaveCount(0);
    await A.reload();
    await expect(A.getByText('Vous avez quitté la partie')).toBeVisible();
    expect((await ratio(H, gid)).game_players.find((x: any) => x.player_id === ids.alice).final_score).toBe(0);
    await shot(A, 'active-05-withdrawn-player-view');
    void byId;
  });

  test('6.1 Bob leaves AFTER announcing in round 2: still scored in round 2, out in round 3', async () => {
    const { byId, ids } = P();
    await announceAll({ id: gid }, byId, H, [ids.bob]); // everyone before Bob announces
    let g = await ratio(H, gid);
    // make sure Bob has announced: continue until it is Bob's turn, answer, then continue
    for (let i = 0; i < 8 && lastRound(g).status === 'predicting'; i++) {
      const r = lastRound(g); const next = nextToAnnounce(g, r)!;
      expect((await rpc(byId[next], 'submit_prediction', { p_round: r.id, p_player: next, p_value: 0 })).error).toBeNull();
      if (next === ids.bob) break;
      g = await ratio(H, gid);
    }
    g = await ratio(H, gid);
    expect(lastRound(g).prediction_submissions.some((s: any) => s.player_id === ids.bob)).toBe(true);
    await B.goto(`/game/${gid}`);
    await B.getByRole('button', { name: 'Quitter la partie' }).click();
    await B.getByRole('button', { name: 'Quitter', exact: true }).click();
    await expect.poll(async () => (await ratio(H, gid)).game_players.find((x: any) => x.player_id === ids.bob).withdrawn).toBe(true);
    await announceAll({ id: gid }, byId, H, []);
    const done = await finishRound(H, gid, ids.host); // host wins 5 tricks → +5 ; Bob announced 0 and got 0 → +0 (counted)
    expect(done.finished).toBe(false); // host + Chloé still active, required winners = 1
    g = await ratio(H, gid);
    expect(g.game_players.find((x: any) => x.player_id === ids.bob)).toMatchObject({ withdrawn: true, eliminated_round: 2, final_score: 0 });
    const r3 = lastRound(g);
    expect(r3.round_number).toBe(3);
    expect((await rpc(B, 'submit_prediction', { p_round: r3.id, p_player: ids.bob, p_value: 0 })).error).toMatch(/unknown_player|not_allowed/);
  });

  test('6.1 last active opponent leaves: game ends, host wins, ranking = survivor → withdrawn (later leaver first), badges "A quitté"', async () => {
    const { byId, ids } = P();
    await C.goto(`/game/${gid}`);
    await C.getByRole('button', { name: 'Quitter la partie' }).click();
    await C.getByRole('button', { name: 'Quitter', exact: true }).click();
    await expect.poll(async () => (await ratio(H, gid)).game_players.find((x: any) => x.player_id === ids.chloe).withdrawn).toBe(true);
    await announceAll({ id: gid }, byId, H, []);
    const done = await finishRound(H, gid, ids.chloe);
    expect(done.finished).toBe(true);
    const g = await ratio(H, gid);
    expect(g.status).toBe('finished');
    const rank = (id: string) => g.game_players.find((x: any) => x.player_id === id).finish_rank;
    expect(rank(ids.host)).toBe(1);
    expect(rank(ids.chloe)).toBeLessThan(rank(ids.bob));
    expect(rank(ids.bob)).toBeLessThan(rank(ids.alice));
    await H.goto(`/game/${gid}`);
    await expect(H.locator('[data-status="withdrawn"]')).toHaveCount(3);
    await expect(H.locator('[data-status="eliminated"]')).toHaveCount(0);
    await shot(H, 'active-06-results-withdrawn-ranking');
    await C.goto(`/game/${gid}`);
    await shot(C, 'active-07-results-player-view');
  });
});
