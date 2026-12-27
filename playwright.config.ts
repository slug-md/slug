import {defineConfig, devices} from '@playwright/test'
import {ports} from './scripts/worktree-ports'

export default defineConfig({
  testDir: './apps/blog/e2e',
  fullyParallel: true,
  timeout: 30_000,
  retries: 0,
  reporter: 'list',
  globalSetup: './apps/blog/e2e/global-setup.ts',
  use: {
    baseURL: `http://127.0.0.1:${ports.blogTest}`,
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
