import { expect, test } from '@playwright/test'
import { api, dueCustomer, newBusiness, noSidewaysScroll, PASSWORD, twoStep, unique } from './helpers'

// Runs on a phone, a tablet upright and sideways, and a desktop.
for (const language of ['en', 'vi', 'nl', 'sk']) test(`every main page fits the screen (${language})`, async ({ page }) => {
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(String(e)))
  // Includes anything the content security policy blocks.
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  const { haircut } = await newBusiness(page, 'A salon with quite a long business name')
  const { id } = await dueCustomer(page, haircut, 'Maximiliana')
  const { url } = await api<{ url: string }>(page, 'GET', '/qr')
  await api(page, 'PUT', '/loyalty/program', { active: true, pointsPerVisit: 10, referralPoints: 0 })
  const { cardUrl } = await api<{ cardUrl: string }>(page, 'GET', `/loyalty/customers/${id}`)
  const bookingUrl = `/b/${cardUrl.split('/').at(-1)}`
  await api(page, 'POST', '/public/booking', { token: bookingUrl.split('/').at(-1), day: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10), part: 'afternoon', serviceId: haircut, note: 'A note that is quite long, to see how it wraps' })
  const paths = ['/', '/customers', '/customers/requests', bookingUrl, `/customers/${id}`, '/customers/new', '/customers/import', '/growth', '/growth/segments', '/growth/care', '/growth/loyalty', '/growth/reports', '/businesses', '/growth/feedback', '/campaigns', '/campaigns/new', '/campaigns/outbox', '/qr', '/settings', '/settings/business', '/settings/services', '/settings/messaging', '/settings/sync', '/settings/privacy', '/settings/team', '/settings/security', '/settings/modules', '/settings/plan', '/settings/lab', '/settings/lab?show=inbox', '/settings/lab?show=channels', '/settings/lab?show=brand', '/settings/audit', '/settings/account', '/confirm-signup/x', '/forgot-password', '/reset-password/x', '/verify-email/x', '/lost-code', '/recover/x', '/mailbox', url]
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

test('the pages for administrators and resellers fit the screen in every language', async ({ page }) => {
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  const { email } = await newBusiness(page, 'A salon with quite a long business name')
  const [code1] = await twoStep(page, { email, admin: true })
  const name = `A reseller with quite a long name ${unique()}`
  const { id } = await api<{ id: string }>(page, 'POST', '/platform/resellers', { name, commissionPercent: 20, commissionMonths: 12 })
  await api(page, 'POST', `/platform/resellers/${id}/users`, { email, password: PASSWORD, code: code1 })
  const { code } = await api<{ code: string }>(page, 'GET', `/platform/resellers/${id}`)
  await api(page, 'POST', '/business/reseller', { code })
  for (const language of ['en', 'vi', 'nl', 'sk']) {
    await api(page, 'POST', '/auth/language', { language })
    await page.goto('/')
    await page.evaluate((l) => localStorage.setItem('revinzo.language', l), language)
    for (const path of ['/platform', '/platform/plans', '/platform/resellers', '/platform/email', '/reseller', '/account', '/settings/plan', '/settings/modules', '/onboarding']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(page.locator('.loading')).toHaveCount(0)
      // Everything that can be opened is opened.
      if (path === '/platform/plans') for (let n = 4; n > 0; n--) await page.locator('button[aria-expanded="false"]').first().click()
      if (path === '/platform/resellers') await page.getByRole('listitem').filter({ hasText: name }).locator('button[aria-expanded]').click()
      await noSidewaysScroll(page)
    }
  }
  expect(problems).toEqual([])
})
