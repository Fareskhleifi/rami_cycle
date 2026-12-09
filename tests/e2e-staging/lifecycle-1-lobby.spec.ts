import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { RUN, assertStaging, createGroupUi, joinGroupUi, loadState, manifest, phone, query, rpc, saveState, savePhone, shot } from './helpers';

/**
 * Lobby lifecycle in a REAL browser against STAGING, with a dedicated group `QA-LIFECYCLE-<run>`.
 * Four isolated browser contexts = four phones (Host + A, B, C). Nothing pre-existing is touched.
 */
const GROUP = loadState()?.group ?? `QA-LIFECYCLE-${RUN}`;
const created: Record<string, unknown> = { run: RUN, group: GROUP, games: [] as string[] };

let H: Page, A: Page, B: Page, C: Page;
let ctxs: BrowserContext[] = [];
let code = '';
let ids: Record<string, string> = {};
let gameId = '';

const gameUrl = (id: string) => `/game/${id}`;
const open = async (p: Page, id: string) => { await p.goto(gameUrl(id)); };
const lobbyOf = async (p: Page, id: string) => (await query(p, 'games', '*, game_players(player_id, seat_order, ready)', `.eq('id','${id}')`))[0];

test.describe.serial('Staging lifecycle — lobby', () => {
  test.beforeAll(async ({ browser }) => {
    const mk = async (k: 'host' | 'alice' | 'bob' | 'chloe') => { const x = await phone(browser, k); ctxs.push(x.ctx); return x.page; };
    H = await mk('host'); A = await mk('alice'); B = await mk('bob'); C = await mk('chloe');
  });
  test.afterAll(async () => { manifest(created); await Promise.all(ctxs.map((c) => c.close())); });

  test('0 setup: QA group + 3 players via the real onboarding UI (first run only, sessions are then reused); environment is Staging', async () => {
    let st = loadState();
    if (!st) {
      code = await createGroupUi(H, GROUP, 'QA Host');
      for (const [p, n] of [[A, 'QA Alice'], [B, 'QA Bob'], [C, 'QA Chloé']] as const) {
        await joinGroupUi(p, code, n);
        await expect(p.getByRole('heading', { name: GROUP })).toBeVisible({ timeout: 30_000 });
      }
      await expect.poll(async () => (await query(H, 'players', 'id')).length, { timeout: 20_000 }).toBe(4);
      const players = await query<{ id: string; display_name: string }>(H, 'players', 'id, display_name');
      st = { group: GROUP, groupId: (await query<{ id: string }>(H, 'groups', 'id'))[0].id, code, players: Object.fromEntries(players.map((x) => [x.display_name, x.id])) };
      saveState(st);
      await Promise.all([['host', H], ['alice', A], ['bob', B], ['chloe', C]].map(async ([k]) => savePhone(ctxs[['host', 'alice', 'bob', 'chloe'].indexOf(k as string)], k as string)));
    } else {
      await H.goto('/');
      await expect(H.getByRole('heading', { name: GROUP })).toBeVisible({ timeout: 30_000 });
    }
    code = st.code; ids = st.players;
    for (const p of [H, A, B, C]) { if (p.url() === 'about:blank') await p.goto('/'); await assertStaging(p); }
    expect(Object.keys(ids).sort()).toEqual(['QA Alice', 'QA Bob', 'QA Chloé', 'QA Host']);
    created.groupId = st.groupId; created.players = ids;
    await shot(H, 'lobby-00-home-host');
  });

  test('5.1 invalid join attempt is handled', async ({ browser }) => {
    const x = await phone(browser, 'stranger'); ctxs.push(x.ctx); // a signed-in user who belongs to NO group
    await x.page.goto('/');
    await x.page.getByRole('tab', { name: 'Rejoindre' }).click();
    await x.page.getByLabel("Code d'invitation").fill('ZZZZZZ');
    await x.page.getByRole('button', { name: 'Continuer' }).click();
    await expect(x.page.getByText(/invalide|introuvable|Code/i).first()).toBeVisible();
    await expect(x.page.getByRole('heading', { name: GROUP })).toHaveCount(0);
    await shot(x.page, 'lobby-01-invalid-code');
  });

  test('5.1 host creates a lobby through the UI; everyone sees it', async () => {
    await H.goto('/new-game');
    await H.getByLabel('Nom de la partie (optionnel)').fill(`QA-L1-${RUN}`);
    for (const n of ['QA Host', 'QA Alice', 'QA Bob', 'QA Chloé']) await H.getByRole('button', { name: new RegExp(n) }).first().click();
    await H.getByRole('button', { name: 'Créer la partie' }).click();
    await expect(H.getByText('Code de la partie')).toBeVisible({ timeout: 30_000 });
    gameId = H.url().split('/game/')[1];
    (created.games as string[]).push(gameId);
    const g = await lobbyOf(H, gameId);
    expect(g.status).toBe('lobby');
    expect(g.game_players).toHaveLength(4);
    await shot(H, 'lobby-02-host-lobby');
    for (const p of [A, B, C]) { await open(p, gameId); await expect(p.getByText('Code de la partie')).toBeVisible(); }
    // Host-only controls: host sees edit / abandon / start, a player sees none of them but sees Leave
    await expect(H.getByRole('button', { name: 'Modifier la partie' })).toBeVisible();
    await expect(A.getByRole('button', { name: 'Modifier la partie' })).toHaveCount(0);
    await expect(A.getByRole('button', { name: 'Démarrer la partie' })).toHaveCount(0);
    await expect(A.getByRole('button', { name: 'Quitter la partie' })).toBeVisible();
    await expect(H.getByRole('button', { name: 'Quitter la partie' })).toHaveCount(0); // the host cannot leave (D9 undecided)
    await shot(A, 'lobby-03-player-lobby');
  });

  test('5.2 host edits settings; participants see them live; persists after refresh; non-host is rejected server-side', async () => {
    await H.getByRole('button', { name: 'Modifier la partie' }).click();
    await H.getByLabel('Nom de la partie (optionnel)').fill(`QA-L1-renamed-${RUN}`);
    await H.getByLabel('Score à atteindre').fill('7');
    await H.getByLabel('Joueurs requis').fill('1');
    await shot(H, 'lobby-04-edit-form');
    await H.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(H.getByText('Partie mise à jour.')).toBeVisible();
    await expect(A.getByText(`QA-L1-renamed-${RUN}`).first()).toBeVisible({ timeout: 20_000 }); // Realtime
    await expect(A.getByText(/7 points/).first()).toBeVisible();
    await A.reload();
    await expect(A.getByText(`QA-L1-renamed-${RUN}`).first()).toBeVisible();
    const g = await lobbyOf(H, gameId);
    expect([g.target_score, g.required_winners, g.name]).toEqual([7, 1, `QA-L1-renamed-${RUN}`]);
    // direct RPC by a non-host (bypassing the UI): rejected, nothing changed
    const r = await rpc(A, 'update_game_settings', { p_game: gameId, p_name: 'hack', p_target: 1, p_required: 1, p_sequence: g.sequence_config, p_mode: 'multi' });
    expect(r.error).toMatch(/not_host/);
    expect((await lobbyOf(H, gameId)).target_score).toBe(7);
    // validation by the backend
    const bad = await rpc(H, 'update_game_settings', { p_game: gameId, p_name: 'x', p_target: 0, p_required: 1, p_sequence: g.sequence_config, p_mode: 'multi' });
    expect(bad.error).toMatch(/target_invalid/);
  });

  test('5.3 seats: remove slots, Start disabled under 3, backend refuses the start, re-seating stays contiguous', async () => {
    await H.reload();
    await H.getByRole('button', { name: 'Retirer QA Chloé' }).click();
    await expect.poll(async () => (await lobbyOf(H, gameId)).game_players.length).toBe(3);
    await H.getByRole('button', { name: 'Retirer QA Bob' }).click();
    await expect.poll(async () => (await lobbyOf(H, gameId)).game_players.length).toBe(2);
    await expect(H.getByRole('button', { name: 'Démarrer la partie' })).toBeDisabled();
    const r = await rpc(H, 'start_game', { p_game: gameId, p_first_cards: 4 });
    expect(r.error).toMatch(/player_count_invalid/);
    await shot(H, 'lobby-05-two-players-start-disabled');
    // the removed players' pages no longer show them as seated
    await expect.poll(async () => (await lobbyOf(H, gameId)).game_players.map((p: any) => p.seat_order).sort()).toEqual([0, 1]);
    // the host cannot remove themselves
    const self = await rpc(H, 'lobby_remove_player', { p_game: gameId, p_player: ids['QA Host'] });
    expect(self.error).toMatch(/host_transfer_required/);
    // non-host cannot add / remove seats
    expect((await rpc(A, 'lobby_add_player', { p_game: gameId, p_player: ids['QA Bob'] })).error).toMatch(/not_host/);
    expect((await rpc(A, 'lobby_remove_player', { p_game: gameId, p_player: ids['QA Host'] })).error).toMatch(/not_host/);
    // add Bob back (no UI button exists for adding a seat: server function only)
    expect((await rpc(H, 'lobby_add_player', { p_game: gameId, p_player: ids['QA Bob'] })).error).toBeNull();
    expect((await rpc(H, 'lobby_add_player', { p_game: gameId, p_player: ids['QA Bob'] })).error).toMatch(/duplicate_players/);
    expect((await lobbyOf(H, gameId)).game_players).toHaveLength(3);
  });

  test('5.4 a player leaves the lobby: removed, others reseated, refresh/reconnect keeps it, cannot leave twice', async () => {
    await open(A, gameId);
    await A.getByRole('button', { name: 'Quitter la partie' }).click();
    await expect(A.getByRole('dialog')).toContainText('Vous serez retiré');
    await shot(A, 'lobby-06-leave-confirm');
    await A.getByRole('button', { name: 'Quitter', exact: true }).click();
    await expect.poll(async () => (await lobbyOf(H, gameId)).game_players.length).toBe(2);
    const seats = (await lobbyOf(H, gameId)).game_players.map((p: any) => p.seat_order).sort();
    expect(seats).toEqual([0, 1]);
    await A.reload();
    await expect(A.getByRole('button', { name: 'Quitter la partie' })).toHaveCount(0);
    expect((await rpc(A, 'leave_game', { p_game: gameId })).error).toMatch(/not_in_game/);
    // the game stays available for the others and start remains blocked under 3
    await expect(H.getByRole('button', { name: 'Démarrer la partie' })).toBeDisabled();
    await expect(H.getByText('QA Alice')).toHaveCount(0);
  });

  test('5.5 cancel: a non-host is rejected; the host confirms; state "cancelled"; not shown as active; cannot be continued', async () => {
    expect((await rpc(B, 'abandon_game', { p_game: gameId })).error).toMatch(/not_host/);
    expect((await lobbyOf(H, gameId)).status).toBe('lobby');
    await H.getByRole('button', { name: 'Abandonner la partie' }).click();
    await expect(H.getByText(/La partie sera fermée/)).toBeVisible();
    await shot(H, 'lobby-07-cancel-confirm');
    await H.getByRole('button', { name: 'Abandonner la partie' }).last().click();
    await expect.poll(async () => (await lobbyOf(H, gameId)).status).toBe('cancelled');
    await expect(H.getByText('Partie en cours')).toHaveCount(0);
    await open(B, gameId);
    await expect(B.getByText(/annulée/)).toBeVisible();
    expect((await rpc(H, 'start_game', { p_game: gameId, p_first_cards: 4 })).error).toMatch(/game_not_in_lobby/);
    expect((await rpc(H, 'abandon_game', { p_game: gameId })).error).toMatch(/game_closed/);
    await shot(B, 'lobby-08-cancelled-view');
    const audit = await query<{ action_type: string }>(H, 'audit_logs', 'action_type', `.eq('game_id','${gameId}')`);
    expect(audit.map((a) => a.action_type)).toContain('game_cancelled');
  });
});
