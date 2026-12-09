import { expect, test, type Page } from '@playwright/test';

/** One-card game on ONE shared phone, played fully offline. Verifies privacy between turns and the four official outcomes. */
const NAMES = ['Alice', 'Bob', 'Chloé'];

async function startOneCardGame(page: Page) {
  await page.goto('/local/new');
  for (let i = 0; i < NAMES.length; i++) await page.getByLabel(`Joueur ${i + 1}`, { exact: true }).fill(NAMES[i]);
  await page.getByLabel('Cartes min.').fill('1');
  await page.getByLabel('Cartes max.').fill('1');
  await page.getByRole('button', { name: 'Démarrer la partie locale' }).click();
}

/** Each player in turn: handoff screen (names only) → "I am X" → choose → confirm. Returns the handoff texts seen. */
async function announceAll(page: Page, choices: Record<string, 'Je gagne' | 'Je perds'>) {
  const seen: string[] = [];
  for (let i = 0; i < NAMES.length; i++) {
    const handoff = page.getByTestId('handoff');
    await expect(handoff).toBeVisible();
    seen.push(await page.locator('body').innerText());
    const who = (await handoff.getByRole('button').innerText()).replace(/^Je suis /, '').replace(/ — Continuer$/, '');
    await handoff.getByRole('button').click();
    await expect(page.getByTestId('entry')).toBeVisible();
    await page.getByTestId('entry').getByRole('button', { name: choices[who], exact: true }).click();
    await page.getByRole('button', { name: 'Valider et passer la main' }).click();
  }
  return seen;
}

test('offline one-card round: private announcements, reveal, real winner, official scoring', async ({ page, context }) => {
  await startOneCardGame(page);
  await context.setOffline(true); // from here on, no network at all

  // Alice and Bob announce "Je perds"; the last announcer cannot make the sum equal 1 → whoever is last is told which value is forbidden
  const seen = await announceAll(page, { Alice: 'Je perds', Bob: 'Je perds', 'Chloé': 'Je perds' });

  // privacy: no handoff screen ever shows an announcement
  for (const text of seen) expect(text).not.toMatch(/Je gagne|Je perds/);

  // reveal shows all three announcements with the one-card wording
  await expect(page.getByText('Prédictions révélées')).toBeVisible();
  await expect(page.getByText('Je perds', { exact: true })).toHaveCount(3);
  await page.getByRole('button', { name: 'Commencer les plis' }).click();

  // the real card play decides: Bob wins the single trick although he said "Je perds" → +1
  await page.getByRole('button', { name: /Bob/ }).click();
  await page.getByRole('button', { name: 'Terminer la manche' }).click();

  const score = (n: string) => page.locator('div.divide-y > div', { hasText: n }).first().locator('span.tabular-nums').last();
  await expect(score('Bob')).toHaveText('1');
  await expect(score('Alice')).toHaveText('0');
  await expect(score('Chloé')).toHaveText('0');
});

test('refresh keeps the game, and the next announcer screen stays private', async ({ page }) => {
  await startOneCardGame(page);
  await page.getByTestId('handoff').getByRole('button').click();
  await page.getByTestId('entry').getByRole('button', { name: 'Je gagne', exact: true }).click();
  await page.getByRole('button', { name: 'Valider et passer la main' }).click();
  await page.reload();
  await expect(page.getByTestId('handoff')).toBeVisible(); // back on a handoff screen, not on someone's choice
  await expect(page.locator('body')).not.toContainText('Je gagne');
});

test('help center works offline: search, official one-card examples, practice calculator', async ({ page, context }) => {
  await page.goto('/local/help');
  await context.setOffline(true);
  await page.getByLabel('Rechercher dans les règles').fill('élimination');
  await expect(page.getByRole('heading', { name: 'Élimination' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Manche à une carte' })).toHaveCount(0);
  await page.getByLabel('Rechercher dans les règles').fill('je gagne');
  const rows = page.locator('#onecard tbody tr');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText('-1');
  await expect(rows.nth(2)).toContainText('+1');
  await page.getByLabel('Rechercher dans les règles').fill('');
  // practice: 5 cards, announce 2, actually 3 → +1
  await expect(page.getByTestId('practice-result')).toContainText('+1');
  await page.getByTestId('practice').getByRole('button', { name: '0', exact: true }).first().click(); // announce 0
  await expect(page.getByTestId('practice-result')).toContainText('+3'); // |0 - 3|
});

test('full offline game to the end: elimination, winner, and a Match Story from recorded data only', async ({ page, context }) => {
  await page.goto('/local/new');
  for (let i = 0; i < NAMES.length; i++) await page.getByLabel(`Joueur ${i + 1}`, { exact: true }).fill(NAMES[i]);
  await page.getByLabel('Score à atteindre').fill('2');   // eliminated at 2 points
  await page.getByLabel('Joueurs requis').fill('1');
  await page.getByLabel('Cartes min.').fill('1');
  await page.getByLabel('Cartes max.').fill('1');
  await page.getByRole('button', { name: 'Démarrer la partie locale' }).click();
  await context.setOffline(true);

  // every round: all say "Je perds"; Alice wins the real trick when she can, so Alice scores +1 each round; others 0.
  // Alice reaches 2 after round 2 → eliminated; Bob and Chloé remain (2 > 1 required) → continue; then Bob wins +1, +1 → out; Chloé wins.
  const winners = ['Alice', 'Alice', 'Bob', 'Bob'];
  for (const w of winners) {
    if (await page.getByText('Fin de partie', { exact: false }).count()) break;
    const n = await page.getByTestId('handoff').count();
    if (!n) break;
    const active = await page.locator('div.divide-y > div').filter({ hasNotText: 'Éliminé' }).count();
    for (let i = 0; i < active; i++) {
      await page.getByTestId('handoff').getByRole('button').click();
      await page.getByTestId('entry').getByRole('button', { name: 'Je perds', exact: true }).click();
      await page.getByRole('button', { name: 'Valider et passer la main' }).click();
    }
    await page.getByRole('button', { name: 'Commencer les plis' }).click();
    await page.getByRole('button', { name: new RegExp(w) }).click();
    await page.getByRole('button', { name: 'Terminer la manche' }).click();
  }
  await expect(page.getByTestId('story')).toBeVisible();
  await expect(page.getByTestId('story')).toContainText('Victoire : Chloé');
  await expect(page.getByTestId('story')).toContainText('Première élimination : Alice, à la manche 2');
});

test('one-card round: the LAST announcer is free (both answers enabled whatever the others said)', async ({ page }) => {
  await startOneCardGame(page);
  for (let i = 0; i < 2; i++) { // the first two announce "Je perds"
    await page.getByTestId('handoff').getByRole('button').click();
    await page.getByTestId('entry').getByRole('button', { name: 'Je perds', exact: true }).click();
    await page.getByRole('button', { name: 'Valider et passer la main' }).click();
  }
  await page.getByTestId('handoff').getByRole('button').click();
  const entry = page.getByTestId('entry');
  await expect(entry.getByRole('button', { name: 'Je gagne', exact: true })).toBeEnabled(); // used to be forbidden (total would equal the card)
  await expect(entry.getByRole('button', { name: 'Je perds', exact: true })).toBeEnabled();
  await expect(entry.getByText(/ne pouvez pas annoncer/)).toHaveCount(0);
  await entry.getByRole('button', { name: 'Je gagne', exact: true }).click();
  await page.getByRole('button', { name: 'Valider et passer la main' }).click();
  await expect(page.getByText('Prédictions révélées')).toBeVisible();
});

test('a 3+ card round still forbids the total for the last announcer (local)', async ({ page }) => {
  await page.goto('/local/new');
  for (let i = 0; i < NAMES.length; i++) await page.getByLabel(`Joueur ${i + 1}`, { exact: true }).fill(NAMES[i]);
  await page.getByLabel('Cartes min.').fill('3');
  await page.getByLabel('Cartes max.').fill('3');
  await page.getByRole('button', { name: 'Démarrer la partie locale' }).click();
  for (const v of ['1', '2']) { // 1 + 2 = 3 so far
    await page.getByTestId('handoff').getByRole('button').click();
    await page.getByTestId('entry').getByRole('button', { name: v, exact: true }).click();
    await page.getByRole('button', { name: 'Valider et passer la main' }).click();
  }
  await page.getByTestId('handoff').getByRole('button').click();
  await expect(page.getByTestId('entry').getByRole('button', { name: '0', exact: true })).toBeDisabled(); // 3 + 0 = 3 cards → forbidden
  await expect(page.getByTestId('entry').getByRole('button', { name: '1', exact: true })).toBeEnabled();
});
