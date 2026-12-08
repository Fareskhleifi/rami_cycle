import { defineConfig, devices } from '@playwright/test';

/**
 * E2E runs against a REAL Supabase project (.env) and the existing `TEST smoke` group.
 * Required: E2E_GROUP_CODE (invite code of that group). Uses the locally installed Google Chrome
 * (channel 'chrome') so no browser download is needed; the iPhone profile is kept for viewport/UA/touch.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  workers: 1,
  globalTimeout: 600_000, // always end with a report instead of being killed from outside
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    ...devices['iPhone 14'],
    defaultBrowserType: 'chromium',
    channel: 'chrome',
  },
  webServer: { command: 'npm run dev -- --port 5173', url: 'http://localhost:5173', reuseExistingServer: true },
});
