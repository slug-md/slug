import {defineConfig, devices} from '@playwright/test'

export default defineConfig({
  testDir: './apps/blog/e2e',
  fullyParallel: true,
  timeout: 30_000,
  retries: 0,
  reporter: 'list',
  globalSetup: './apps/blog/e2e/global-setup.ts',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {...devices['Desktop Chrome']},
    },
    {
      name: 'firefox',
      use: {...devices['Desktop Firefox']},
    },
    {
      name: 'webkit',
      use: {...devices['Desktop Safari']},
    },
  ],
})
