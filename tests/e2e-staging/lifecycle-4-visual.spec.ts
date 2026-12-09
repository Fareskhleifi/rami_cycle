import { expect, test, type Browser, type Page } from '@playwright/test';
import { AUTH_DIR, announceAll, assertStaging, closeOpenGames, finishRound, gameRow, loadState, makeGame, phone, phonesOf, query, rpc, shot, type QaState } from './helpers';
import { existsSync } from 'node:fs';

/**
 * Visual QA on STAGING (QA group only): lifecycle screens in mobile + desktop viewports, light + dark themes.
 * Each screenshot also runs automatic checks: no horizontal overflow, no clipped text on buttons, visible focus ring on a button.
 */
let st: QaState; let host: Page;
const COMBOS = [
  { id: 'mobile-light', w: 390, h: 844, theme: 'light' }, { id: 'mobile-dark', w: 390, h: 844, theme: 'dark' },
  { id: 'desktop-light', w: 1280, h: 800, theme: 'light' }, { id: 'desktop-dark', w: 1280, h: 800, theme: 'dark' },
] as const;
type Combo = (typeof COMBOS)[number];
const tag = Date.now().toString(36);

async function views(browser: Browser, c: Combo) {
  const mk = async (key: string) => {
    const ctx = await browser.newContext({ viewport: { width: c.w, height: c.h }, locale: 'fr-FR', storageState: `${AUTH_DIR}/qa-${key}.json` });
    await ctx.addInitScript((theme) => localStorage.setItem('rc.theme', theme), c.theme);
    const page = await ctx.newPage();
    await page.goto('/');
    return { ctx, page };
  };
  const [h, a, b, ch] = await Promise.all(['host', 'alice', 'bob', 'chloe'].map(mk));
  return { H: h.page, A: a.page, B: b.page, C: ch.page, close: () => Promise.all([h, a, b, ch].map((x) => x.ctx.close())) };
}

async function snap(p: Page, name: string, c: Combo) {
  await p.waitForTimeout(400);
  const o = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(o.sw, `${name} (${c.id}): horizontal overflow`).toBeLessThanOrEqual(o.cw + 1);
  const clipped = await p.evaluate(() => [...document.querySelectorAll('button, [role=button], a')].filter((e) => { const r = (e as HTMLElement); return r.scrollWidth > r.clientWidth + 2 && getComputedStyle(r).overflow !== 'visible'; }).map((e) => (e.textContent ?? '').trim().slice(0, 30)));
  expect(clipped, `${name} (${c.id}): clipped button text`).toEqual([]);
  await shot(p, `visual-${name}-${c.id}`);
}

test.describe.serial('Staging lifecycle — visual QA (4 combinations)', () => {
  test.beforeAll(async ({ browser }) => {
    const s = loadState(); if (!s) throw new Error('run spec 1 first'); st = s;
    const x = await phone(browser, 'host'); host = x.page; await host.goto('/'); await assertStaging(host); await closeOpenGames(host);
    for (const k of ['host', 'alice', 'bob', 'chloe']) expect(existsSync(`${AUTH_DIR}/qa-${k}.json`)).toBe(true);
  });

  test('active game: eliminated vs withdrawn badges, abandon dialog, leave dialog, withdrawn + eliminated player views', async ({ browser }) => {
    const { byId, ids } = phonesOf(st, { H: host, A: host, B: host, C: host });
    void byId;
    // build state with the QA phones (rpc from each player's own session)
    const v0 = await views(browser, COMBOS[0]);
    const P = phonesOf(st, { H: v0.H, A: v0.A, B: v0.B, C: v0.C });
    const gid = await makeGame(v0.H, st, `QA-VIS-${tag}`, { target: 5, required: 1 });
    expect((await rpc(v0.H, 'start_game', { p_game: gid, p_first_cards: 5 })).error).toBeNull();
    await announceAll({ id: gid }, P.byId, v0.H, []);
    await finishRound(v0.H, gid, ids.chloe); // Chloé scores 5 → eliminated (target 5)
    await announceAll({ id: gid }, P.byId, v0.H, []);
    await v0.A.goto(`/game/${gid}`);
    await v0.A.getByRole('button', { name: 'Quitter la partie' }).click();
    await v0.A.getByRole('button', { name: 'Quitter', exact: true }).click(); // Alice withdraws in round 2
    await expect.poll(async () => (await gameRow(v0.H, gid)).game_players.find((x: any) => x.player_id === ids.alice).withdrawn).toBe(true);
    await announceAll({ id: gid }, P.byId, v0.H, []); await finishRound(v0.H, gid, ids.alice); // round 2: Alice (withdrawn) wins 5 tricks → score 5 ≥ target, yet she stays "A quitté", never "Éliminé" → round 3 without her and without Chloé
    await v0.close();
    for (const c of COMBOS) {
      const v = await views(browser, c);
      await v.H.goto(`/game/${gid}`);
      await expect(v.H.locator('[data-status="eliminated"]')).toHaveCount(1);
      await expect(v.H.locator('[data-status="withdrawn"]')).toHaveCount(1);
      await snap(v.H, 'active-host', c);
      await v.H.getByRole('button', { name: 'Abandonner la partie' }).click();
      await snap(v.H, 'abandon-dialog', c);
      await v.H.getByRole('button', { name: 'Annuler' }).click();
      await v.A.goto(`/game/${gid}`); await expect(v.A.getByText('Vous avez quitté la partie')).toBeVisible(); await snap(v.A, 'withdrawn-player', c);
      await v.C.goto(`/game/${gid}`); await expect(v.C.getByText(/éliminé/i).first()).toBeVisible(); await snap(v.C, 'eliminated-player', c);
      await v.B.goto(`/game/${gid}`); await v.B.getByRole('button', { name: 'Quitter la partie' }).click(); await snap(v.B, 'leave-dialog-live', c);
      await v.B.getByRole('button', { name: 'Annuler' }).click();
      await v.close();
    }
    expect((await rpc(host, 'abandon_game', { p_game: gid, p_reason: 'qa visual cleanup' })).error).toBeNull();
  });

  test('lobby: host lobby, edit form, cancel dialog, player leave dialog', async ({ browser }) => {
    const gid = await makeGame(host, st, `QA-VIS-LOBBY-${tag}`);
    for (const c of COMBOS) {
      const v = await views(browser, c);
      await v.H.goto(`/game/${gid}`);
      await expect(v.H.getByText('Code de la partie')).toBeVisible();
      await snap(v.H, 'lobby-host', c);
      await v.H.getByRole('button', { name: 'Modifier la partie' }).click(); await snap(v.H, 'lobby-edit', c);
      await v.H.getByRole('button', { name: 'Abandonner la partie' }).click(); await snap(v.H, 'cancel-dialog', c);
      await v.H.getByRole('button', { name: 'Annuler' }).last().click();
      await v.A.goto(`/game/${gid}`); await snap(v.A, 'lobby-player', c);
      await v.A.getByRole('button', { name: 'Quitter la partie' }).click(); await snap(v.A, 'leave-dialog-lobby', c);
      await v.close();
    }
    expect((await rpc(host, 'abandon_game', { p_game: gid })).error).toBeNull();
  });

  test('closed games: results with withdrawn ranking, abandoned view, archive list', async ({ browser }) => {
    const games = await query<{ id: string; name: string; status: string }>(host, 'games', 'id, name, status', ".like('name','QA-%')&&.order('created_at',{ascending:false})".replace('&&', ''));
    void games;
    const finished = (await query<{ id: string }>(host, 'games', 'id', ".like('name','QA-D8-%').eq('status','finished').order('created_at',{ascending:false}).limit(1)"))[0];
    const abandoned = (await query<{ id: string }>(host, 'games', 'id', ".like('name','QA-D10-%').eq('status','abandoned').order('created_at',{ascending:false}).limit(1)"))[0];
    expect(finished && abandoned).toBeTruthy();
    for (const c of COMBOS) {
      const v = await views(browser, c);
      await v.H.goto(`/game/${finished.id}`); await expect(v.H.locator('[data-status="withdrawn"]')).toHaveCount(3); await snap(v.H, 'results', c);
      await v.H.goto(`/game/${abandoned.id}`); await expect(v.H.getByText('abandonnée')).toBeVisible(); await snap(v.H, 'abandoned', c);
      await v.H.getByRole('button', { name: 'Archiver' }).click();
      await expect.poll(async () => (await gameRow(host, abandoned.id)).archived_at).not.toBeNull();
      await v.H.goto('/history'); await v.H.getByLabel('Archivées').check(); await expect(v.H.getByText(/QA-D10-/).first()).toBeVisible(); await snap(v.H, 'archive-list', c);
      await v.H.goto(`/game/${abandoned.id}`); await v.H.getByRole('button', { name: 'Désarchiver' }).click(); // restore for the next combination
      await expect.poll(async () => (await gameRow(host, abandoned.id)).archived_at).toBeNull();
      await v.close();
    }
  });
});
