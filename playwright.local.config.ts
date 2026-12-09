import { defineConfig, devices } from '@playwright/test';

/** Local pass-and-play E2E: browser-only engine, no Supabase, no network needed. Safe: touches no remote data. */
export default defineConfig({
  testDir: 'tests/e2e-local',
  timeout: 90_000,
  workers: 1,
  globalTimeout: 300_000,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5173', ...devices['iPhone 14'], defaultBrowserType: 'chromium', channel: 'chrome' },
  webServer: { command: 'npm run dev -- --port 5173', url: 'http://localhost:5173/local', reuseExistingServer: true },
});
