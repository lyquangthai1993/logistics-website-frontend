import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'admin-interventions.local.spec.ts',
  timeout: 180_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:4013',
    headless: true,
    screenshot: 'off',
    video: 'off',
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome']
  }
});
