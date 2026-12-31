import { expect, test } from '@playwright/test'
import { api, newBusiness, sql, twoStep } from './helpers'

test('an administrator sees what happened to emails, finds an address and allows it again', async ({ page }) => {
  const admin = await newBusiness(page, 'PT')
  await twoStep(page, { email: admin.email, admin: true })
  await page.goto('/platform')
  await page.getByRole('link', { name: 'Email', exact: true }).click()
  await expect(page.getByText('Real email is locked in the code')).toBeVisible()
  await expect(page.getByText(/Account emails in 24 hours: \d+ \/ 150/)).toBeVisible()

  await page.getByRole('button', { name: 'Check now' }).click()
  await expect(page.getByText('Save BREVO_API_KEY as a secret in Cloudflare')).toBeVisible()
  // Nothing to connect without a key.
  await expect(page.getByRole('button', { name: 'Switch on delivery reports' })).toHaveCount(0)

  await page.getByLabel('Email').fill(admin.email)
  await page.getByRole('button', { name: 'Look up' }).click()
  await expect(page.getByText('Handed over').last()).toBeVisible()
  // As if Brevo had said that the mailbox does not exist.
  const { emails } = await api<{ emails: { id: string }[] }>(page, 'POST', '/platform/email/address', { email: admin.email })
  await sql(`INSERT INTO email_blocks SELECT address_hash, 'bounced', strftime('%Y-%m-%dT%H:%M:%fZ') FROM system_emails WHERE id = '${emails[0]!.id}'`)
  await page.getByRole('button', { name: 'Look up' }).click()
  await expect(page.getByText('nothing is sent there for 30 days')).toBeVisible()
  await page.getByRole('button', { name: 'Allow again' }).click()
  await expect(page.getByText('nothing is sent there for 30 days')).toHaveCount(0)
  await page.goto('/platform')
  await page.getByText('Show the last 50').click()
  await expect(page.getByText('Address allowed again').first()).toBeVisible()
})
