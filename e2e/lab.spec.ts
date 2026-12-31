import { expect, test } from '@playwright/test'
import { api, newBusiness } from './helpers'

test('simulated modules tell one story and leave the real business alone', async ({ page }) => {
  await newBusiness(page)
  await page.goto('/settings')
  await page.getByRole('link', { name: 'Upcoming features (simulation)' }).click()
  await expect(page.getByText('Simulation with invented people.')).toBeVisible()
  await page.getByRole('button', { name: 'Ask everyone to confirm' }).click()
  await expect(page.getByText('Simulated messages: 3')).toBeVisible()
  await page.getByRole('button', { name: 'Customer says no: 09:00 Haircut' }).click()
  await page.getByRole('button', { name: 'Offer this time: 09:00 Haircut' }).click()
  await page.getByRole('button', { name: 'Customer accepts: Emil Vzor' }).click()
  await expect(page.getByText('Filled again')).toBeVisible()
  await expect(page.getByText('Too late')).toBeVisible()

  await page.getByRole('link', { name: 'Inbox' }).click()
  await page.getByRole('button', { name: 'Messages: Anna Example' }).click()
  await expect(page.getByText('No, sorry, I cannot come.')).toBeVisible()
  await page.getByRole('button', { name: 'Suggest a reply' }).click()
  await expect(page.getByLabel('Your reply')).toHaveValue('Hi Anna, thank you for telling us. Would you like another day?')
  await page.getByRole('button', { name: 'Send (simulated)' }).click()
  await expect(page.locator('.message').last()).toContainText('Would you like another day?')

  await page.getByRole('link', { name: 'Unfinished bookings' }).click()
  await page.getByRole('button', { name: 'Send a reminder: Fien Mau' }).click()
  await expect(page.getByText('Not sent: this person did not allow offers.')).toBeVisible()

  expect(await api<{ total: number }>(page, 'GET', '/customers')).toMatchObject({ total: 0 })
  await page.getByRole('button', { name: 'Start again' }).click()
  await page.getByRole('link', { name: 'Bookings', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Ask everyone to confirm' })).toBeVisible()
})
