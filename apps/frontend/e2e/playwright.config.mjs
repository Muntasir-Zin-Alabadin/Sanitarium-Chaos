// Playwright config for the local-stack journey (task 2.33, design 8.3, Req 32.4, 32.5).
// Started by scripts/e2e/run-journey.mjs (`pnpm e2e:local`), which brings up the stack
// and passes the frontend URL in E2E_WEB_URL. Not meant to run on its own.
import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.E2E_WEB_URL;
if (!baseURL) throw new Error('E2E_WEB_URL is not set; run the journey with `pnpm e2e:local`');

export default defineConfig({
  testDir: '.',
  testMatch: 'journey.spec.mjs',
  // One worker: the journeys share one Backend and run one after another.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: true,
  // Examination request timeout is 105 s; the whole journey stays well below 3 minutes.
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  outputDir: '../test-results/e2e',
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
