import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { api, dueCustomer, newBusiness } from './helpers'

const axeSource = readFileSync('node_modules/axe-core/axe.min.js', 'utf8')

/** Automated rules find only part of all problems; they do not prove that the app is accessible. */
async function problems(page: Page): Promise<string[]> {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('.loading')).toHaveCount(0)
  await page.evaluate(axeSource)
  return page.evaluate(async () => {
    const { axe } = window as unknown as { axe: { run: (o: object) => Promise<{ violations: { id: string; nodes: { html: string }[] }[] }> } }
    const { violations } = await axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] })
    return violations.map((v) => `${location.pathname} ${v.id}: ${v.nodes.map((n) => n.html.slice(0, 120)).join(' | ')}`)
  })
}

test('pages have no accessibility problems that can be detected automatically', async ({ page }) => {
  test.slow()
  const found: string[] = []
  for (const path of ['/login', '/signup', '/confirm-signup/x', '/forgot-password', '/reset-password/x', '/verify-email/x', '/lost-code', '/recover/x', '/mailbox']) {
    await page.goto(path)
    found.push(...(await problems(page)))
  }
  const { haircut } = await newBusiness(page)
  const { id } = await dueCustomer(page, haircut, 'Ada')
  for (const firstName of ['Bo', 'Bob']) await api(page, 'POST', '/customers', { firstName, phone: '+31612345678', allowDuplicate: true })
  await api(page, 'PUT', '/loyalty/program', { active: true, pointsPerVisit: 10, referralPoints: 0 })
  const { cardUrl } = await api<{ cardUrl: string }>(page, 'GET', `/loyalty/customers/${id}`)
  const bookingUrl = `/b/${cardUrl.split('/').at(-1)}`
  const { url } = await api<{ url: string }>(page, 'GET', '/qr')
  for (const path of ['/', '/onboarding', '/customers', `/customers/${id}`, `/customers/${id}/edit`, '/customers/duplicates', '/customers/requests', bookingUrl, '/customers/import', '/growth', '/growth/segments', '/growth/care', '/growth/loyalty', '/growth/reports', '/businesses', '/growth/feedback', '/campaigns', '/campaigns/new?audience=due', '/campaigns/templates', '/campaigns/outbox', '/qr', '/settings', '/settings/business', '/settings/services', '/settings/messaging', '/settings/sync', '/settings/privacy', '/settings/team', '/settings/security', '/settings/modules', '/settings/plan', '/settings/lab', '/settings/lab?show=started', '/settings/lab?show=inbox', '/settings/lab?show=wallet', '/settings/lab?show=channels', '/settings/lab?show=brand', '/settings/audit', '/settings/account', '/account', url]) {
    await page.goto(path)
    found.push(...(await problems(page)))
  }
  await page.goto('/settings/privacy')
  await page.getByRole('button', { name: 'Delete business' }).click()
  found.push(...(await problems(page)))
  expect(found).toEqual([])
})
