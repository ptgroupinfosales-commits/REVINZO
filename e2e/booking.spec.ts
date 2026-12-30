import { expect, test } from '@playwright/test'
import { api, dueCustomer, newBusiness, noSidewaysScroll, PASSWORD, unique } from './helpers'

test('a customer asks for a day from the loyalty card, and the team plans the visit', async ({ page, browser }) => {
  const { haircut } = await newBusiness(page, 'Bloom')
  const { id } = await dueCustomer(page, haircut, 'Mila')
  await api(page, 'PUT', '/loyalty/program', { active: true, pointsPerVisit: 10, referralPoints: 0 })
  const { cardUrl } = await api<{ cardUrl: string }>(page, 'GET', `/loyalty/customers/${id}`)

  const context = await browser.newContext({ locale: 'en-GB', viewport: { width: 390, height: 800 } })
  const customer = await context.newPage()
  await customer.goto(cardUrl)
  await customer.getByRole('link', { name: 'Ask for a visit' }).click()
  await expect(customer.getByText('This is not a booking yet.')).toBeVisible()
  const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10)
  await customer.getByLabel('Day', { exact: true }).fill(day)
  await customer.getByLabel('Time of day').selectOption('Afternoon')
  await customer.getByLabel('Service').selectOption('Haircut')
  await customer.getByLabel('Note').fill('With Sam please')
  await customer.getByRole('button', { name: 'Send request' }).click()
  await expect(customer.getByText('Your request was sent.')).toBeVisible()
  await noSidewaysScroll(customer)

  await page.goto('/')
  const todo = page.getByRole('listitem').filter({ hasText: '1 request for a visit' })
  await todo.getByRole('link').click()
  await expect(page.getByText('With Sam please')).toBeVisible()
  await page.getByRole('button', { name: 'Plan visit: Mila Example' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Date and time')).toHaveValue(`${day}T14:00`)
  await dialog.getByRole('button', { name: 'Plan visit' }).click()
  await expect(page.getByText('The visit of Mila Example is planned.')).toBeVisible()
  await expect(page.getByText('No open requests.')).toBeVisible()
  await page.goto(`/customers/${id}`)
  await expect(page.getByText('Booked').first()).toBeVisible()

  // Asking again and changing one's mind.
  await customer.reload()
  await customer.getByLabel('Day', { exact: true }).fill(day)
  await customer.getByRole('button', { name: 'Send request' }).click()
  await customer.getByRole('button', { name: 'Withdraw request' }).click()
  await expect(customer.getByText('Your request was withdrawn.')).toBeVisible()
  await context.close()
})

test('someone deletes their own account', async ({ page, browser }) => {
  await newBusiness(page)
  await page.goto('/settings/account')
  const remove = async (p: typeof page) => {
    await p.getByRole('button', { name: 'Delete my account' }).click()
    await p.getByRole('dialog').getByLabel('Password').fill(PASSWORD)
    await p.getByRole('dialog').getByRole('button', { name: 'Delete my account' }).click()
  }
  await remove(page)
  await expect(page.getByText('You are the only owner of a business.')).toBeVisible()

  const { url } = await api<{ url: string }>(page, 'POST', '/business/team/invitations', { email: `sam-${unique()}@example.com`, role: 'staff' })
  const context = await browser.newContext({ locale: 'en-GB' })
  const staff = await context.newPage()
  await api(staff, 'POST', '/auth/invitations/accept', { token: url.split('/').at(-1), name: 'Sam', password: PASSWORD, language: 'en' })
  await staff.goto('/settings/account')
  await remove(staff)
  await expect(staff.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await context.close()
})
