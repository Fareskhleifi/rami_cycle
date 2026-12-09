import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

export const STAGING_REF = 'zfqlbbhjiymipogjrprt';
export const PROD_REF = 'vilfqubwrjzpfrixrhrg';
export const RUN = Date.now().toString(36);
export const EVIDENCE = 'qa-evidence';
mkdirSync(EVIDENCE, { recursive: true });

/** Runs code in the page with the app's own Supabase client (same session as the UI). Never hangs. */
export const sdk = <T = unknown>(page: Page, body: string): Promise<T> =>
  Promise.race([
    page.evaluate(`(async () => { const { supabase } = await import('/src/lib/supabase/client.ts'); ${body} })()`) as Promise<T>,
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error('page call timed out: ' + body.slice(0, 80))), 25_000)),
  ]);

/** Calls an RPC as the page's user. Returns { data, error } where error is the server's message (e.g. "not_host"). */
export const rpc = (page: Page, fn: string, args: Record<string, unknown> = {}) =>
  sdk<{ data: any; error: string | null }>(page, `const r = await supabase.rpc(${JSON.stringify(fn)}, ${JSON.stringify(args)}); return { data: r.data, error: r.error ? r.error.message : null };`);

export const query = <T = any>(page: Page, table: string, select: string, filter = '') =>
  sdk<T[]>(page, `const q = supabase.from(${JSON.stringify(table)}).select(${JSON.stringify(select)}); const r = await (${filter ? `q${filter}` : 'q'}); if (r.error) throw new Error(r.error.message); return r.data;`);

export async function assertStaging(page: Page) {
  const url = await sdk<string>(page, 'return supabase.supabaseUrl;');
  expect(url, 'the app under test must talk to STAGING').toContain(STAGING_REF);
  expect(url).not.toContain(PROD_REF);
}

export async function newPlayer(browser: Browser, name: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR', deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${name}] pageerror:`, e.message));
  return { ctx, page };
}

export const shot = (page: Page, name: string) => page.screenshot({ path: `${EVIDENCE}/${name}.png`, fullPage: true });
export const manifest = (data: unknown) => writeFileSync(`${EVIDENCE}/manifest-${RUN}.json`, JSON.stringify(data, null, 2));

/** Creates the group through the real onboarding UI. Returns the invite code. */
export async function createGroupUi(page: Page, group: string, me: string): Promise<string> {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Créer un groupe' }).click();
  await page.getByLabel('Nom du groupe').fill(group);
  await page.getByLabel('Prénom ou pseudo').fill(me);
  await page.getByRole('button', { name: 'Créer un groupe' }).last().click();
  await expect(page.getByRole('heading', { name: group })).toBeVisible({ timeout: 30_000 });
  await page.goto('/group');
  await page.getByRole('button', { name: 'Générer un code' }).click();
  const code = page.locator('p.font-mono').first();
  await expect(code).toBeVisible({ timeout: 30_000 });
  const txt = (await code.innerText()).trim();
  await page.goto('/');
  return txt;
}

/** Joins as a NEW player through the real UI (join tab → code → new player). */
export async function joinGroupUi(page: Page, code: string, me: string) {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Rejoindre' }).click();
  await page.getByLabel("Code d'invitation").fill(code);
  await page.getByRole('button', { name: 'Continuer' }).click();
  await page.getByLabel('Nouveau joueur').fill(me);
  await page.getByRole('button', { name: 'Rejoindre' }).last().click();
}

/* ── Persistent QA identities ──────────────────────────────────────────────────────────────────────
 * Supabase limits anonymous sign-ins per IP (HTTP 429), so the four QA phones are created ONCE and their
 * sessions are saved in .e2e-auth/ (git-ignored). Later runs and spec files reuse them: no new auth users. */
import { existsSync, readFileSync } from 'node:fs';
export const AUTH_DIR = '.e2e-auth';
export const QA_STATE = `${AUTH_DIR}/qa-state.json`;
export type QaState = { group: string; groupId: string; code: string; players: Record<string, string> };
export const loadState = (): QaState | null => (existsSync(QA_STATE) ? (JSON.parse(readFileSync(QA_STATE, 'utf8')) as QaState) : null);
export const saveState = (s: QaState) => { mkdirSync(AUTH_DIR, { recursive: true }); writeFileSync(QA_STATE, JSON.stringify(s, null, 2)); };

export async function phone(browser: Browser, key: 'host' | 'alice' | 'bob' | 'chloe' | 'stranger'): Promise<{ ctx: BrowserContext; page: Page }> {
  mkdirSync(AUTH_DIR, { recursive: true });
  const file = `${AUTH_DIR}/qa-${key}.json`;
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, locale: 'fr-FR', deviceScaleFactor: 2, hasTouch: true, isMobile: true,
    ...(existsSync(file) ? { storageState: file } : {}),
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${key}] pageerror:`, e.message));
  return { ctx, page };
}
export const savePhone = (ctx: BrowserContext, key: string) => ctx.storageState({ path: `${AUTH_DIR}/qa-${key}.json` });

/* ── game drivers (use the app's own RPCs from the right phone) ─────────────────────────────────── */
export const SEQ5 = { minCards: 5, maxCards: 5, initialDirection: 'desc', mode: 'pingpong' };
export type Phones = { H: Page; A: Page; B: Page; C: Page };
export type Names = { host: string; alice: string; bob: string; chloe: string };
export const phonesOf = (st: QaState, p: Phones) => ({
  byId: { [st.players['QA Host']]: p.H, [st.players['QA Alice']]: p.A, [st.players['QA Bob']]: p.B, [st.players['QA Chloé']]: p.C } as Record<string, Page>,
  ids: { host: st.players['QA Host'], alice: st.players['QA Alice'], bob: st.players['QA Bob'], chloe: st.players['QA Chloé'] } as Names,
});

/** Closes any unfinished game of the QA group (only QA-created games are visible to the QA players). */
export async function closeOpenGames(host: Page) {
  const open = await query<{ id: string }>(host, 'games', 'id', ".in('status',['lobby','in_progress'])");
  for (const g of open) await rpc(host, 'abandon_game', { p_game: g.id, p_reason: 'qa cleanup (own test data)' });
}

export async function makeGame(host: Page, st: QaState, name: string, o: { target?: number; required?: number; seq?: object; mode?: string; players?: string[] } = {}) {
  const ids = [st.players['QA Host'], st.players['QA Alice'], st.players['QA Bob'], st.players['QA Chloé']];
  const r = await rpc(host, 'create_game', {
    p_group: st.groupId, p_name: name, p_player_ids: o.players ?? ids, p_dealer: ids[0], p_target: o.target ?? 10, p_required: o.required ?? 1,
    p_scoring: { mode: 'penalty' }, p_sequence: o.seq ?? SEQ5, p_mode: o.mode ?? 'multi', p_dealer_rotation: 'clockwise',
  });
  if (r.error) throw new Error('create_game: ' + r.error);
  return r.data.game_id as string;
}

export const gameRow = async (p: Page, id: string) =>
  (await query<any>(p, 'games', '*, game_players(*), rounds(*, prediction_submissions(*), tricks(*), round_results(*))', `.eq('id','${id}')`))[0];

export const lastRound = (g: any) => [...g.rounds].sort((a: any, b: any) => a.round_number - b.round_number).at(-1);

/** The player who must announce next in the round (dealer first, then clockwise, among participants not yet submitted). */
export function nextToAnnounce(g: any, round: any): string | null {
  const gps = [...g.game_players].sort((a: any, b: any) => a.seat_order - b.seat_order);
  const n = gps.length;
  const dealerSeat = gps.find((x: any) => x.player_id === round.dealer_player_id).seat_order;
  const inRound = gps.filter((x: any) => x.eliminated_round === null || x.eliminated_round >= round.round_number);
  const done = new Set(round.prediction_submissions.map((s: any) => s.player_id));
  const pending = inRound.filter((x: any) => !done.has(x.player_id)).sort((a: any, b: any) => ((a.seat_order - dealerSeat + n) % n) - ((b.seat_order - dealerSeat + n) % n));
  return pending[0]?.player_id ?? null;
}

/** Everybody announces 0 (never forbidden with 5 cards). `skip` = player answered through the UI by the caller. */
export async function announceAll(g0: { id: string }, byId: Record<string, Page>, host: Page, skip: string[] = []) {
  for (let i = 0; i < 8; i++) {
    const g = await gameRow(host, g0.id); const r = lastRound(g);
    if (r.status !== 'predicting') return;
    const next = nextToAnnounce(g, r);
    if (!next || skip.includes(next)) return;
    const who = byId[next];
    const res = await rpc(who, 'submit_prediction', { p_round: r.id, p_player: next, p_value: 0 });
    if (res.error) throw new Error(`announce(${next}): ${res.error}`);
  }
}

/** Plays the round with `winner` taking all 5 tricks; completes it as the host. */
export async function finishRound(host: Page, gameId: string, winner: string) {
  const g = await gameRow(host, gameId); const r = lastRound(g);
  const inRound = g.game_players.filter((x: any) => x.eliminated_round === null || x.eliminated_round >= r.round_number).map((x: any) => x.player_id);
  expect((await rpc(host, 'start_playing', { p_round: r.id })).error).toBeNull();
  for (let i = 0; i < r.cards_per_player; i++) {
    const t = await rpc(host, 'record_trick', { p_round: r.id, p_winner: winner, p_expected_count: i });
    if (t.error) throw new Error('record_trick: ' + t.error);
  }
  const done = await rpc(host, 'complete_round', { p_round: r.id, p_results: inRound.map((p: string) => ({ player_id: p, actual: p === winner ? r.cards_per_player : 0 })), p_next_cards: r.cards_per_player, p_next_dealer: r.dealer_player_id });
  if (done.error) throw new Error('complete_round: ' + done.error);
  return done.data as { finished: boolean; next_round_id: string | null };
}
