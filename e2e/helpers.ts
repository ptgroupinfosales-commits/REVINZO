import { execFileSync } from 'node:child_process'
import { expect, type Page } from '@playwright/test'
// @ts-expect-error a plain script without types
import { tool } from '../scripts/tool.mjs'
import { totpCode } from '../src/worker/lib/totp'

export const PASSWORD = 'correct-horse-battery'
export const ORIGIN = 'http://localhost:4173'
let seq = 0
export const unique = () => `${Date.now().toString(36)}${process.env.TEST_WORKER_INDEX ?? ''}x${++seq}`

/** Same session as the page, so a test can set things up quickly and then use the real interface. */
export async function api<T = Record<string, unknown>>(page: Page, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, data?: unknown): Promise<T> {
  const me = await page.request.get('/api/auth/me')
  const csrf = me.ok() ? ((await me.json()) as { csrfToken: string }).csrfToken : ''
  const res = await page.request.fetch(`/api${path}`, { method, data, headers: { Origin: ORIGIN, 'X-CSRF-Token': csrf } })
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true)
  return (await res.json()) as T
}

/** Follows the link in the newest simulated email, which leaves shortly after the answer. */
export async function mailLink(page: Page, email: string, path: string): Promise<string> {
  let link: string | undefined
  await expect(async () => {
    const { emails } = await api<{ emails: { recipient: string; body: string }[] }>(page, 'GET', '/dev/mailbox')
    link = emails.filter((m) => m.recipient === email).map((m) => m.body.match(new RegExp(`/${path}/[\\w-]+`))?.[0]).find(Boolean)
    expect(link).toBeTruthy()
  }).toPass({ timeout: 10_000 })
  return link!
}

/** A fresh, onboarded salon. Quiet hours are off so results do not depend on the time of day. */
export async function newBusiness(page: Page, name = 'Salon Test', { doubleOptIn = false } = {}) {
  const email = `owner-${unique()}@example.com`
  await api(page, 'POST', '/auth/signup', {
    userName: 'Olivia Owner',
    email,
    password: PASSWORD,
    language: 'en',
    business: { name, businessType: 'salon', country: 'NL', timezone: 'Europe/Amsterdam', defaultLanguage: 'en' },
  })
  await api(page, 'POST', '/auth/signup/confirm', { token: (await mailLink(page, email, 'confirm-signup')).split('/').at(-1), password: PASSWORD })
  await api(page, 'POST', '/business/onboarded')
  const { settings } = await api<{ settings: { messaging: object; privacy: object } }>(page, 'GET', '/business/settings')
  await api(page, 'PUT', '/business/settings', { ...settings, messaging: { ...settings.messaging, quietHoursEnabled: false }, privacy: { ...settings.privacy, doubleOptIn } })
  const { services } = await api<{ services: { id: string; name: string }[] }>(page, 'GET', '/business/catalog')
  return { email, haircut: services.find((s) => s.name === 'Haircut')!.id }
}

export async function dueCustomer(page: Page, serviceId: string, firstName: string, { consent = true, booked = false } = {}) {
  const email = `${firstName.toLowerCase()}-${unique()}@example.com`
  const { id } = await api<{ id: string }>(page, 'POST', '/customers', { firstName, lastName: 'Example', email })
  const visit = (days: number, status: string) =>
    api(page, 'POST', `/customers/${id}/appointments`, { serviceId, startAt: new Date(Date.now() + days * 86_400_000).toISOString(), status })
  await visit(-45, 'completed')
  if (booked) await visit(5, 'booked')
  if (consent) await api(page, 'POST', `/customers/${id}/consents`, { channel: 'email', purpose: 'marketing', action: 'granted', evidence: 'Signed form' })
  return { id, email }
}

/** Turns on two-step sign-in, and appoints the person in the database when they run the platform. */
export async function twoStep(page: Page, { email, admin = false }: { email: string; admin?: boolean }) {
  const { secret } = await api<{ secret: string }>(page, 'POST', '/auth/two-step/setup', { password: PASSWORD })
  const { recoveryCodes } = await api<{ recoveryCodes: string[] }>(page, 'POST', '/auth/two-step/enable', { code: await totpCode(secret, Math.floor(Date.now() / 30_000)) })
  if (admin) await sql(`UPDATE users SET is_platform_admin = 1 WHERE email = '${email}'`)
  return recoveryCodes
}

/** Straight into the database of this run. */
export async function sql(command: string) {
  const [node, args] = tool('wrangler', ['d1', 'execute', 'DB', '--local', '--persist-to', '.wrangler/e2e-state', '--command', command]) as [string, string[]]
  // The running server can hold the database for a moment.
  await expect(() => void execFileSync(node, args, { stdio: 'ignore' })).toPass({ timeout: 15_000 })
}

export async function signIn(page: Page, email: string) {
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
}

export const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), page.url()).toBeLessThanOrEqual(0)

/** In the sidebar of a wide screen; on a phone and an upright tablet it is on the account page. */
export async function signOut(page: Page, label: string) {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  if (page.viewportSize()!.width < 900) await page.goto('/settings/account')
  await page.getByRole('button', { name: label }).filter({ visible: true }).first().click()
}
