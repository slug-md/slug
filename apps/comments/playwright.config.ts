import {defineConfig, devices} from '@playwright/test'
import {ports} from '../../scripts/worktree-ports'

const baseURL = `http://127.0.0.1:${ports.commentsTest}`

export default defineConfig({
  testDir: './e2e',
  use: {baseURL},
  webServer: {
    command: `pnpm -w dev:comments --ip 127.0.0.1 --port ${ports.commentsTest} --inspector-port 0 --persist-to .wrangler/test-state`,
    url: baseURL,
    timeout: 90000,
  },
  projects: [
    {name: 'chromium', use: devices['Desktop Chrome']},
    {name: 'firefox', use: devices['Desktop Firefox']},
    {name: 'webkit', use: devices['Desktop Safari']},
  ],
})
