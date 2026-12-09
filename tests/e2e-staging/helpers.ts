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

export async function phone(browser: Browser, key: 'host' | 'alice' | 'bob' | 'chloe'): Promise<{ ctx: BrowserContext; page: Page }> {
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
