import {defineConfig, devices} from '@playwright/test'
export default defineConfig({
  testDir: './e2e',
  use: {baseURL: 'http://127.0.0.1:4183'},
  webServer: {
    command: 'pnpm build && pnpm exec wrangler dev -c worker/wrangler.jsonc --ip 127.0.0.1 --port 4183',
    url: 'http://127.0.0.1:4183',
    timeout: 90000,
  },
  projects: [
    {name: 'chromium', use: devices['Desktop Chrome']},
    {name: 'firefox', use: devices['Desktop Firefox']},
    {name: 'webkit', use: devices['Desktop Safari']},
  ],
})
