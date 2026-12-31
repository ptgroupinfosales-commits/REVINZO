import { rmSync } from 'node:fs'
import { defineConfig, devices } from '@playwright/test'

const PORT = 4173
const STATE = '.wrangler/e2e-state'
// Every run starts with an empty database of its own. Workers load this file too and must not delete it.
if (!process.env.TEST_WORKER_INDEX) rmSync(STATE, { recursive: true, force: true })

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: 4,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: { baseURL: `http://localhost:${PORT}`, locale: 'en-GB', timezoneId: 'Europe/Amsterdam', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /mobile/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile|layout/ },
    // The sizes of an iPad in the browser that is installed. Safari itself is not covered.
    { name: 'tablet', use: { ...devices['iPad (gen 7)'], defaultBrowserType: 'chromium' }, testMatch: /layout|loyalty|crm/ },
    { name: 'tablet-wide', use: { ...devices['iPad (gen 7) landscape'], defaultBrowserType: 'chromium' }, testMatch: /layout/ },
  ],
  webServer: {
    command: [
      'npx vite build --logLevel warn',
      `npx wrangler d1 migrations apply DB --local --persist-to ${STATE}`,
      `npx wrangler dev --port ${PORT} --persist-to ${STATE} --var PUBLIC_ORIGIN:http://localhost:${PORT} --var APP_SECRET:e2e-only-secret-0123456789abcdef0123456789`,
    ].join(' && '),
    url: `http://localhost:${PORT}/api/health`,
    env: { CI: '1' },
    timeout: 90_000,
    reuseExistingServer: false,
  },
})
