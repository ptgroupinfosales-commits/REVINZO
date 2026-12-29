import { expect, test } from '@playwright/test'
import { api, dueCustomer, newBusiness, noSidewaysScroll } from './helpers'

// Runs on a phone, a tablet upright and sideways, and a desktop.
for (const language of ['en', 'vi', 'nl', 'sk']) test(`every main page fits the screen (${language})`, async ({ page }) => {
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(String(e)))
  // Includes anything the content security policy blocks.
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  const { haircut } = await newBusiness(page, 'A salon with quite a long business name')
  const { id } = await dueCustomer(page, haircut, 'Maximiliana')
  const { url } = await api<{ url: string }>(page, 'GET', '/qr')
  const paths = ['/', '/customers', `/customers/${id}`, '/customers/new', '/customers/import', '/growth', '/growth/segments', '/growth/care', '/growth/loyalty', '/growth/reports', '/businesses', '/growth/feedback', '/campaigns', '/campaigns/new', '/campaigns/outbox', '/qr', '/settings', '/settings/business', '/settings/services', '/settings/messaging', '/settings/sync', '/settings/privacy', '/settings/team', '/settings/security', '/settings/modules', '/settings/plan', '/settings/lab', '/settings/lab?show=inbox', '/settings/lab?show=channels', '/settings/lab?show=brand', '/settings/audit', '/settings/account', '/confirm-signup/x', '/forgot-password', '/reset-password/x', '/verify-email/x', '/lost-code', '/recover/x', '/mailbox', url]
  await api(page, 'POST', '/auth/language', { language })
  await page.goto('/')
  await page.evaluate((l) => localStorage.setItem('revinzo.language', l), language)
  for (const path of paths) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('.loading')).toHaveCount(0)
    await noSidewaysScroll(page)
  }
  expect(problems).toEqual([])
})
