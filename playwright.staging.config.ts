import { defineConfig, devices } from '@playwright/test';

/**
 * Lifecycle E2E against the Rami Circle STAGING Supabase project ONLY (zfqlbbhjiymipogjrprt).
 * The dev server runs in vite mode "staging" (.env.staging, git-ignored) so it can never read the Production .env values.
 * Every spec also asserts the app's Supabase URL before doing anything.
 */
export default defineConfig({
  testDir: 'tests/e2e-staging',
  timeout: 240_000,
  workers: 1,
  globalTimeout: 1_500_000,
  reporter: [['list']],
  outputDir: 'qa-evidence/playwright',
  use: { baseURL: 'http://localhost:5174', ...devices['iPhone 14'], defaultBrowserType: 'chromium', channel: 'chrome', locale: 'fr-FR' },
  webServer: { command: 'npm run dev -- --mode staging --port 5174 --strictPort', url: 'http://localhost:5174', reuseExistingServer: false, timeout: 60_000 },
});
