import { expect, test } from '@playwright/test'
// @ts-expect-error a plain script without types
import { invitation } from '../scripts/admin.mjs'
import { totpCode } from '../src/worker/lib/totp'
import { api, mailLink, newBusiness, ORIGIN, PASSWORD, sql, twoStep, unique } from './helpers'

test('an administrator changes a price, adds a reseller, and the reseller brings a business', async ({ page, browser }) => {
  const person = await browser.newPage()
  const { email } = await newBusiness(person, 'Office')
  const admin = await newBusiness(page, 'PT')
  const [recoveryCode] = await twoStep(page, { email: admin.email, admin: true })

  await page.goto('/platform/plans')
  await expect(page.getByText('Provisional prices for this test')).toBeVisible()
  await expect(page.getByText('€79 per month')).toBeVisible()
  await page.getByRole('button', { name: 'Change: Pro' }).click()
  await page.getByLabel('Price per month (€)').fill('84.50')
  await page.getByLabel('Messages per month').fill('60000')
  await page.getByRole('button', { name: 'Save' }).first().click()
  await expect(page.getByText('€84.50 per month')).toBeVisible()
  await page.goto('/platform')
  await page.getByText('Show the last 50').click()
  await expect(page.getByText('Price per month (€): €79 → €84.50, Messages per month: 50,000 → 60,000')).toBeVisible()

  await page.getByRole('link', { name: 'Resellers' }).click()
  const name = `Partner ${unique()}`
  await page.getByLabel('Name of the reseller').fill(name)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('button', { name: `Manage: ${name}` }).click()
  // An address without an account is named at its field.
  const add = page.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: 'Add', exact: true })
  const confirm = async (code: string) => {
    await add.click()
    await page.getByRole('dialog').getByLabel('Password').fill(PASSWORD)
    await page.getByRole('dialog').getByLabel('Code').fill(code)
    await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click()
  }
  await page.getByLabel('Email').fill('nobody@example.com')
  await confirm(recoveryCode!)
  await expect(page.getByText('There is no account')).toBeVisible()
  await page.getByLabel('Email').fill(email)
  await confirm(recoveryCode!)
  await expect(page.getByText('Two-step sign-in is off')).toBeVisible()

  // The reseller cannot see anything before two-step sign-in is on.
  await person.goto('/settings')
  await person.getByRole('link', { name: 'Reseller area' }).click()
  await expect(person.getByText('Resellers need two-step sign-in.')).toBeVisible()
  await expect(person.getByRole('textbox', { name: 'Sign-up link' })).toHaveCount(0)
  await twoStep(person, { email })
  await person.reload()
  const link = await person.getByRole('textbox', { name: 'Sign-up link' }).inputValue()

  const guest = await browser.newPage()
  await guest.goto(link)
  await expect(guest.getByText(`You sign up through ${name}.`)).toBeVisible()
  const address = `owner-${unique()}@example.com`
  await guest.getByLabel('Business name').fill('Brought Salon')
  await guest.getByLabel('Your name').fill('Bo')
  await guest.getByLabel('Email').fill(address)
  await guest.getByLabel('Password').fill(PASSWORD)
  await guest.getByRole('button', { name: 'Create business' }).click()
  await expect(guest.getByText('We sent you a link.')).toBeVisible()
  await api(guest, 'POST', '/auth/signup/confirm', { token: (await mailLink(guest, address, 'confirm-signup')).split('/').at(-1), password: PASSWORD })
  // The first steps, with the links customers need.
  await guest.goto('/')
  await guest.getByLabel('Booking link').fill('https://example.com/book')
  await guest.getByRole('button', { name: 'Save' }).last().click()
  await expect(guest.getByText('Saved', { exact: false }).first()).toBeVisible()
  expect((await api<{ settings: { contact: { bookingUrl: string } } }>(guest, 'GET', '/business/settings')).settings.contact.bookingUrl).toBe('https://example.com/book')

  await person.reload()
  await expect(person.getByText('Brought Salon')).toBeVisible()
  await guest.goto('/settings/plan')
  await expect(guest.getByText(`Your business is with ${name}.`)).toBeVisible()
  await guest.getByRole('button', { name: 'Leave this reseller' }).click()
  await guest.getByRole('dialog').getByRole('button', { name: 'Leave this reseller' }).click()
  await expect(guest.getByText('Does a reseller help you?')).toBeVisible()
  await person.reload()
  await expect(person.getByText('No businesses yet.')).toBeVisible()
})

test('the first administrator makes an account with the link, sets up two-step sign-in and gets to work', async ({ page }) => {
  const { link, sql: store } = invitation(ORIGIN) as { link: string; sql: string }
  await sql(store)
  await page.goto('/admin-setup')
  await expect(page.getByText('This link is no longer valid')).toBeVisible()
  await page.goto(link)
  await page.reload()
  await page.getByLabel('Your name').fill('Ada')
  await page.getByLabel('Email').fill(`ada-${unique()}@example.com`)
  await page.getByLabel('Password').fill('four-words-in-a-row')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByText('Platform administrators need two-step sign-in.')).toBeVisible()
  // The secret is gone from the address bar.
  expect(page.url()).toBe(`${ORIGIN}/platform`)
  await page.getByRole('button', { name: 'Set up' }).click()
  await page.getByRole('dialog').getByLabel('Password').fill('four-words-in-a-row')
  await page.getByRole('dialog').getByRole('button', { name: 'Set up' }).click()
  const secret = (await page.locator('form code').innerText()).trim()
  await page.getByLabel('Code', { exact: true }).fill(await totpCode(secret, Math.floor(Date.now() / 30_000)))
  await page.getByRole('button', { name: 'Turn on' }).click()
  await page.getByRole('button', { name: 'I saved the codes' }).click()
  await expect(page.getByRole('link', { name: 'Plans and prices' })).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download list (CSV)' }).click()
  expect((await download).suggestedFilename()).toBe('revinzo-businesses.csv')
})

test('a trial with a last day shows on the first page of the business', async ({ page, browser }) => {
  const admin = await browser.newPage()
  const { email } = await newBusiness(admin, 'PT')
  await twoStep(admin, { email, admin: true })
  const name = `Trial ${unique()}`
  await newBusiness(page, name)
  await admin.goto('/platform')
  await admin.getByLabel('Search for a business').fill(name)
  await admin.getByRole('button', { name: `Manage: ${name}` }).click()
  await admin.getByLabel('Plan', { exact: true }).selectOption('growth')
  await admin.getByLabel(/Free trial/).check()
  await admin.getByLabel(/Last day/).fill(new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10))
  await admin.getByRole('button', { name: 'Set plan' }).click()
  await expect(admin.getByText(/Plan: Growth · Trial · Last day/)).toBeVisible()
  await admin.getByRole('button', { name: `Manage: ${name}` }).click({ trial: true })
  await page.goto('/')
  await expect(page.getByText(/Your trial of Growth ends after/)).toBeVisible()
  await page.getByRole('link', { name: 'See plans' }).click()
  await expect(page.getByText('You are trying this plan free of charge.')).toBeVisible()
  await page.getByLabel('Pay per').selectOption('year')
  await expect(page.getByText('€390 per year')).toBeVisible()
})
