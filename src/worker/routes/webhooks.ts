import { Hono } from 'hono'
import { WEBHOOK_HEADER, webhookToken } from '../email/brevo-account'
import { applyReport } from '../email/delivery'
import type { AppContext } from '../env'
import { safeEqual } from '../lib/crypto'
import { ApiError } from '../lib/errors'
import { log } from '../lib/log'

/** Called by other computers: no cookie, no Origin and, on TEST, no access code. Each route proves the caller with a secret of its own. */
export const webhooks = new Hono<AppContext>()
const MAX = 100

webhooks.post('/brevo', async (c) => {
  if (!safeEqual(c.req.header(WEBHOOK_HEADER) ?? '', await webhookToken(c.env))) throw new ApiError(401, 'not_signed_in')
  const body: unknown = await c.req.json().catch(() => null)
  const reports = Array.isArray(body) ? body : [body]
  if (reports.length > MAX) throw new ApiError(413, 'body_too_large')
  let applied = 0
  for (const r of reports) if (await applyReport(c.env, r)) applied++
  // Numbers only: a report holds the address of a person.
  log('info', 'email_reports', { received: reports.length, applied })
  // Unknown ones are fine too. Anything else than 200 makes Brevo send them again.
  return c.json({ ok: true })
})
