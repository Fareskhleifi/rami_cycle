import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { existsSync, mkdirSync } from 'node:fs';

/**
 * E2E against the REAL Supabase project, inside the existing `TEST smoke` group only.
 *  - No groups or players are created: the four labelled test profiles are recovered with the group code.
 *  - Each player's anonymous session is saved in .e2e-auth/ and reused, so runs don't pile up auth users.
 *  - One game per run, named "E2E TEST ONLY - do not reuse", scored with the TEST-ONLY formula
 *    (exact +10, wrong 0, -2 per trick of difference). It is abandoned at the end so it never blocks the group.
 * Needs E2E_GROUP_CODE (invite code of TEST smoke). Two serial tests share the game:
 *  1. full round 1 (hidden predictions, forbidden value, reveal, tricks, results, Realtime)
 *  2. reconnect during round 2 (see "reconnect" test)
 */
const CODE = process.env.E2E_GROUP_CODE ?? '';
// Safety: the app under test must talk to THIS Supabase project ref (the staging one), never production.
const EXPECT_REF = process.env.E2E_EXPECT_REF ?? '';
const GAME_NAME = 'E2E TEST ONLY - do not reuse';
const PLAYERS = ['Tester', 'TEST Bob (e2e)', 'TEST Carl (e2e)', 'TEST Dana (e2e)'] as const;
const AUTH_DIR = '.e2e-auth';
const T = 0, B = 1, C = 2, D = 3;

/** Runs code in the page against the app's own Supabase client. Never hangs: a stuck call fails after 20 s. */
const sdk = (page: Page, body: string) =>
  Promise.race([
    page.evaluate(`(async () => { const { supabase } = await import('/src/lib/supabase/client.ts'); ${body} })()`),
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error('page call timed out: ' + body.slice(0, 60))), 20_000)),
  ]);

async function login(browser: Browser, index: number): Promise<{ ctx: BrowserContext; page: Page }> {
  mkdirSync(AUTH_DIR, { recursive: true });
  const file = `${AUTH_DIR}/p${index}.json`;
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, locale: 'fr-FR', ...(existsSync(file) ? { storageState: file } : {}),
  });
  const page = await ctx.newPage();
  await page.goto('/');
  const home = page.getByRole('heading', { name: 'TEST smoke' });
  const onboarding = page.getByRole('tab', { name: 'Récupérer' });
  await expect(home.or(onboarding)).toBeVisible({ timeout: 30_000 });
  if (await onboarding.isVisible()) {
    // recover the labelled test profile with the group code (the app's own device-recovery flow)
    await onboarding.click();
    await page.getByLabel("Code d'invitation").fill(CODE);
    await page.getByRole('button', { name: 'Continuer' }).click();
    await page.getByRole('button', { name: new RegExp(PLAYERS[index].replace(/[()]/g, '\\$&')) }).click();
    await expect(home).toBeVisible({ timeout: 30_000 });
  }
  await ctx.storageState({ path: file });
  return { ctx, page };
}

/**
 * The connection badge (role="status") is only rendered on Home, Group and the Game screens — NOT on
 * History/Stats/Settings. So the reliable "connected" signal exists only while the player is on the game page.
 */
const online = (p: Page) => expect(p.getByRole('status')).toHaveText('En ligne', { timeout: 30_000 });

test.describe.serial('TEST smoke game', () => {
  test.skip(!CODE || !EXPECT_REF, 'Set E2E_GROUP_CODE (TEST smoke invite code) and E2E_EXPECT_REF (staging project ref)');
  let pages: Page[] = [];
  let ctxs: BrowserContext[] = [];
  let gameUrl = '';
  let gameId = '';

  test.beforeAll(async ({ browser }) => {
    for (let i = 0; i < PLAYERS.length; i++) {
      const { ctx, page } = await login(browser, i);
      ctxs.push(ctx);
      pages.push(page);
    }
    for (const p of pages) {
      const url = (await sdk(p, 'return supabase.supabaseUrl;')) as string;
      if (!url.includes(EXPECT_REF)) throw new Error('The app is not connected to the expected staging project - refusing to run');
    }
    // never touch anything that is not our own leftover test game
    const active = (await sdk(pages[T], `const { data } = await supabase.from('games').select('id,name,status').in('status',['lobby','in_progress']); return data;`)) as { id: string; name: string | null }[];
    for (const g of active) {
      if (!g.name?.startsWith('E2E TEST ONLY')) throw new Error(`An active game that is not ours exists: ${g.name}`);
      await sdk(pages[T], `return await supabase.rpc('abandon_game', { p_game: ${JSON.stringify(g.id)}, p_reason: 'e2e leftover cleanup' });`);
    }
  });

  test.afterAll(async () => {
    if (gameId) await sdk(pages[T], `return await supabase.rpc('abandon_game', { p_game: ${JSON.stringify(gameId)}, p_reason: 'e2e cleanup' });`).catch(() => undefined);
    // a failed reconnect test must not leave a context offline: closing it could hang the whole run
    await Promise.all(ctxs.map((c) => c.setOffline(false).catch(() => undefined)));
    await Promise.all(ctxs.map((c) => c.close()));
  });

  test('full round: hidden predictions, forbidden value, reveal, tricks, results', async () => {
    const host = pages[T];

    // create the game: four test players, Tester first (= dealer), TEST-ONLY scoring
    await host.goto('/new-game');
    await host.getByLabel('Nom de la partie (optionnel)').fill(GAME_NAME);
    for (const n of PLAYERS) await host.locator('button[aria-pressed]').filter({ hasText: n }).first().click();
    await host.getByRole('radio', { name: 'Formule' }).click();
    await host.getByLabel('Points si la prédiction est exacte').fill('10');
    await host.getByLabel('Points si la prédiction est fausse').fill('0');
    await host.getByLabel("Pénalité par pli d'écart").fill('2');
    await host.getByRole('checkbox').check();
    await host.getByRole('button', { name: 'Créer la partie' }).click();
    await expect(host.getByRole('heading', { name: GAME_NAME })).toBeVisible();
    gameUrl = host.url();
    gameId = gameUrl.split('/').pop()!;
    await host.getByRole('button', { name: 'Démarrer la partie' }).click();
    await expect(host.getByText('Manche 1').first()).toBeVisible();

    for (const p of pages.slice(1)) {
      await p.goto(gameUrl);
      await expect(p.getByText('Manche 1').first()).toBeVisible();
    }
    // sequence + dealer: 5 cards, Tester deals
    await expect(host.getByText('5 cartes').first()).toBeVisible();
    await expect(host.getByText('Donneur: Tester')).toBeVisible();

    const pick = async (p: Page, v: number) => {
      await expect(p.getByText("À vous d'annoncer")).toBeVisible({ timeout: 20_000 });
      await p.getByRole('button', { name: String(v), exact: true }).click();
      await p.getByRole('button', { name: 'Confirmer ma prédiction' }).click();
      await expect(p.getByText('Prédiction verrouillée')).toBeVisible();
    };
    await pick(pages[T], 2);
    await pick(pages[B], 0);
    await pick(pages[C], 1);

    // hidden: nobody sees a reveal and nobody can read another player's value yet
    for (const p of pages) await expect(p.getByText('Prédictions révélées')).toHaveCount(0);
    const visible = (await sdk(pages[B], `const { data } = await supabase.from('predictions').select('player_id, rounds!inner(game_id)').eq('rounds.game_id', ${JSON.stringify(gameId)}); return data.length;`)) as number;
    expect(visible).toBe(1); // Bob only sees his own value

    // last bidder: 2+0+1 = 3 → 2 is forbidden and explained
    const dana = pages[D];
    await expect(dana.getByText("À vous d'annoncer")).toBeVisible({ timeout: 20_000 });
    await expect(dana.getByRole('button', { name: '2', exact: true })).toBeDisabled();
    await expect(dana.getByText('Vous ne pouvez pas annoncer 2')).toBeVisible();
    await dana.getByRole('button', { name: '1', exact: true }).click();
    await dana.getByRole('button', { name: 'Confirmer ma prédiction' }).click();

    // reveal reaches every client through Realtime (no reload)
    for (const p of pages) await expect(p.getByText('Prédictions révélées')).toBeVisible({ timeout: 20_000 });

    // tricks: Tester, Bob, Tester, Bob, Bob → T2 B3 C0 D0
    await host.getByRole('button', { name: 'Commencer les plis' }).click();
    const winner = (re: RegExp) => host.getByRole('button', { name: re }).click();
    for (const re of [/Tester/, /TEST Bob/, /Tester/, /TEST Bob/, /TEST Bob/]) await winner(re);
    await expect(host.getByText('Plis : 5 / 5')).toBeVisible();
    await expect(pages[C].getByText('Plis : 5 / 5')).toBeVisible({ timeout: 20_000 });
    await host.getByRole('button', { name: 'Terminer la manche' }).click();

    // results: T 2/2 +10, B 0/3 -6, C 1/0 -2, D 1/0 -2 ; visible on another client without reload
    const carl = pages[C];
    await expect(carl.getByText('Manche 2').first()).toBeVisible({ timeout: 20_000 });
    for (const pts of ['+10', '-6', '-2']) await expect(carl.getByText(pts, { exact: true }).first()).toBeVisible();
    const scores = (await sdk(carl, `const { data } = await supabase.from('game_players').select('final_score').eq('game_id', ${JSON.stringify(gameId)}); return data.map(x => x.final_score).sort((a,b)=>a-b);`)) as number[];
    expect(scores).toEqual([-6, -2, -2, 10]);
    await host.goto('/history');
    await expect(host.locator('a[href="/history/' + gameId + '"]')).toContainText('1 manche(s)'); // this run's game only
  });

  /** Reconnect scenario (round 2, dealer Bob, 4 cards). A drop is simulated with the browser offline flag
   *  plus closing the app's Realtime socket, which is the path the app's own reconnect logic reacts to. */
  const mark = (m: string) => process.stderr.write('[' + new Date().toISOString().slice(11, 19) + '] ' + m + '\n');
  const drop = async (i: number) => {
    mark('drop ' + PLAYERS[i]);
    await ctxs[i].setOffline(true);
    await sdk(pages[i], `supabase.realtime.disconnect(); return true;`);
    // the socket close is asynchronous: wait until it is REALLY closed, otherwise a quick connect() is ignored
    await expect.poll(() => sdk(pages[i], 'return supabase.realtime.isConnected();'), { timeout: 10_000 }).toBe(false);
    await pages[i].evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(pages[i].getByRole('status')).toHaveText('Hors ligne', { timeout: 10_000 });
  };
  const restore = async (i: number) => {
    await pages[i].waitForTimeout(1_500); // a realistic outage lasts more than a few milliseconds
    const t0 = Date.now();
    await ctxs[i].setOffline(false);
    await pages[i].evaluate(() => window.dispatchEvent(new Event('online')));
    await sdk(pages[i], `supabase.realtime.connect(); return true;`);
    await expect.poll(() => sdk(pages[i], 'return supabase.realtime.isConnected();'), { timeout: 30_000 }).toBe(true);
    await online(pages[i]);
    mark('restored ' + PLAYERS[i] + ' in ' + (Date.now() - t0) + ' ms');
  };
  const snap = (p: Page) =>
    sdk(p, `const { data } = await supabase.from('games').select('status, game_players(player_id,final_score), rounds(round_number,status,tricks(id),round_results(id),prediction_submissions(player_id))').eq('id', ${JSON.stringify(gameId)}).single();
      data.rounds.sort((a,b)=>a.round_number-b.round_number);
      return { status: data.status, scores: data.game_players.map(x=>x.final_score).sort((a,b)=>a-b),
        rounds: data.rounds.map(r=>({ n: r.round_number, status: r.status, tricks: r.tricks.length, results: r.round_results.length, subs: r.prediction_submissions.length })) };`) as Promise<{ status: string; scores: number[]; rounds: { n: number; status: string; tricks: number; results: number; subs: number }[] }>;

  test('reconnect: state resyncs after a drop mid-round, no duplicates', async () => {
    test.setTimeout(300_000);
    const [host, bob, carl, dana] = [pages[T], pages[B], pages[C], pages[D]];
    // test 1 leaves the host on /history (no badge there): put every player back on the live game page first
    for (const p of pages) {
      if (p.url() !== gameUrl) await p.goto(gameUrl);
      await expect(p.getByText('Manche 2').first()).toBeVisible({ timeout: 30_000 });
      await online(p);
    }
    const base = await snap(carl);
    expect(base.rounds.map((r) => r.n)).toEqual([1, 2]);
    expect(base.rounds[1]).toMatchObject({ status: 'predicting', subs: 0, tricks: 0, results: 0 });

    // — Carl drops during the predictions phase and misses Bob's submission —
    await drop(C);
    await expect(carl.getByText('En attente de TEST Bob (e2e)')).toBeVisible(); // Carl's last known view
    await expect(bob.getByText("À vous d'annoncer")).toBeVisible({ timeout: 20_000 });
    await bob.getByRole('button', { name: '1', exact: true }).click();
    await bob.getByRole('button', { name: 'Confirmer ma prédiction' }).click();
    await expect(bob.getByText('Prédiction verrouillée')).toBeVisible();
    await restore(C);
    // Carl must now be shown the CURRENT state (his turn), without reloading the page
    await expect(carl.getByText("À vous d'annoncer")).toBeVisible({ timeout: 30_000 });
    const mid = await snap(carl);
    expect(mid.rounds[1]).toMatchObject({ status: 'predicting', subs: 1, tricks: 0, results: 0 }); // Bob once, nothing duplicated
    expect(mid.scores).toEqual(base.scores);

    // Carl submits exactly once; Dana and Tester follow (last bidder: 1+1+1 = 3 → 1 forbidden)
    await carl.getByRole('button', { name: '1', exact: true }).click();
    await carl.getByRole('button', { name: 'Confirmer ma prédiction' }).click();
    await expect(dana.getByText("À vous d'annoncer")).toBeVisible({ timeout: 20_000 });
    // Dana drops at HER turn: the write control must be disabled (no unsafe offline write), then work once back
    await dana.getByRole('button', { name: '1', exact: true }).click();
    await drop(D);
    await expect(dana.getByRole('button', { name: 'Confirmer ma prédiction' })).toBeDisabled();
    await restore(D);
    await expect(dana.getByRole('button', { name: 'Confirmer ma prédiction' })).toBeEnabled({ timeout: 30_000 });
    await dana.getByRole('button', { name: 'Confirmer ma prédiction' }).click();
    await expect(host.getByText("À vous d'annoncer")).toBeVisible({ timeout: 20_000 });
    await expect(host.getByRole('button', { name: '1', exact: true })).toBeDisabled();
    await host.getByRole('button', { name: '0', exact: true }).click();
    await host.getByRole('button', { name: 'Confirmer ma prédiction' }).click();
    for (const p of pages) await expect(p.getByText('Prédictions révélées')).toBeVisible({ timeout: 20_000 });
    await host.getByRole('button', { name: 'Commencer les plis' }).click();

    // — Dana drops while the host records trick 1; she resyncs the trick count on reconnect —
    await expect(host.getByText('Plis : 0 / 4')).toBeVisible();
    await drop(D);
    await host.getByRole('button', { name: /TEST Bob/ }).click();
    await expect(host.getByText('Plis : 1 / 4')).toBeVisible();
    await expect(dana.getByText('Plis : 1 / 4')).toHaveCount(0); // she really missed it
    await restore(D);
    await expect(dana.getByText('Plis : 1 / 4')).toBeVisible({ timeout: 30_000 });

    // — the HOST drops: write controls are disabled (no unsafe writes); after reconnect one tap = one trick —
    await drop(T);
    await expect(host.getByRole('button', { name: /TEST Carl/ })).toBeDisabled();
    await restore(T);
    await expect(host.getByRole('button', { name: /TEST Carl/ })).toBeEnabled({ timeout: 30_000 });
    await host.getByRole('button', { name: /TEST Carl/ }).click();
    await expect(host.getByText('Plis : 2 / 4')).toBeVisible();
    for (const p of [bob, carl, dana]) await expect(p.getByText('Plis : 2 / 4')).toBeVisible({ timeout: 20_000 });

    // — final state: no duplicate rounds/predictions/tricks/results, scores and ranking untouched —
    for (const p of pages) {
      const end = await snap(p);
      expect(end.status).toBe('in_progress');
      expect(end.scores).toEqual(base.scores);
      expect(end.rounds).toEqual([
        { n: 1, status: 'completed', tricks: 5, results: 4, subs: 4 },
        { n: 2, status: 'playing', tricks: 2, results: 0, subs: 4 },
      ]);
    }
  });
});
