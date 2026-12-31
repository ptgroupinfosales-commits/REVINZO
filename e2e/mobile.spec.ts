import { expect, test } from '@playwright/test'
import { api, dueCustomer, newBusiness } from './helpers'

test('add a visit with the phone menu', async ({ page }) => {
  const { haircut } = await newBusiness(page)
  await dueCustomer(page, haircut, 'Tess')
  await page.goto('/')
  const menu = page.getByRole('navigation', { name: 'Main menu' })
  await expect(menu).toBeInViewport()
  await menu.getByRole('link', { name: 'Customers' }).tap()
  await page.getByRole('link', { name: /Tess/ }).tap()
  await page.getByRole('button', { name: 'Add visit' }).tap()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Service').selectOption({ label: 'Haircut' })
  await dialog.getByRole('button', { name: 'Save' }).tap()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('Active', { exact: true })).toBeVisible()
})

test('language and settings are one tap away on a phone', async ({ page }) => {
  await newBusiness(page)
  await page.goto('/')
  await page.locator('.phone-bar').getByLabel('Language').selectOption('nl')
  await expect(page.getByRole('heading', { name: 'Overzicht' })).toBeVisible()
  await page.locator('.phone-bar').getByRole('link', { name: 'Instellingen' }).tap()
  await expect(page.getByRole('heading', { name: 'Instellingen' })).toBeVisible()
  await expect(async () => {
    const { user } = await api<{ user: { language: string } }>(page, 'GET', '/auth/me')
    expect(user.language).toBe('nl')
  }).toPass()
})
