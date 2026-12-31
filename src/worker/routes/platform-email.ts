import { Hono } from 'hono'
import { z } from 'zod'
import { normalizeEmail } from '../../shared/domain/phone'
import { DAY_MS } from '../../shared/constants'
import { BrevoAccount } from '../email/brevo-account'
import { blockedReason, emailHash } from '../email/delivery'
import { emailTransport, REAL_EMAIL_APPROVED } from '../email/system-email'
import type { AppContext } from '../env'
import { auditStatement } from '../lib/audit'
import { requirePlatformAdmin } from '../lib/auth'
import { ApiError, notFound } from '../lib/errors'
import { limitsOf } from '../lib/limits'
import { rateLimit } from '../lib/rate-limit'
import { readBody } from '../lib/util'

/** Never shows an address: one has to be typed in. */
export const platformEmail = new Hono<AppContext>()
platformEmail.use(requirePlatformAdmin)

platformEmail.get('/', async (c) => {
  const now = Date.now()
  const ago = (days: number) => new Date(now - days * DAY_MS).toISOString()
  const [day, week, problems, blocks] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT COALESCE(SUM(kind <> 'consent_confirm'), 0) AS account, COALESCE(SUM(kind = 'consent_confirm'), 0) AS consent FROM system_emails WHERE created_at > ?`).bind(ago(1)),
    c.env.DB.prepare('SELECT status, COUNT(*) AS n FROM system_emails WHERE created_at > ? GROUP BY status').bind(ago(7)),
    c.env.DB.prepare(`SELECT id, kind, status, code, created_at AS createdAt FROM system_emails WHERE status IN ('delayed','failed','blocked','bounced','complained') ORDER BY created_at DESC LIMIT 20`),
    c.env.DB.prepare('SELECT COUNT(*) AS n FROM email_blocks'),
  ])
  return c.json({
    mode: emailTransport(c.env)?.mode ?? 'off',
    /** The lock in the code. Settings alone cannot open it. */
    approved: REAL_EMAIL_APPROVED,
    day: day!.results[0],
    limits: limitsOf(c.env).emailsPerDay,
    week: Object.fromEntries((week!.results as { status: string; n: number }[]).map((r) => [r.status, r.n])),
    problems: problems!.results,
    blocked: (blocks!.results[0] as { n: number }).n,
  })
})

const audit = (c: { env: AppContext['Bindings']; get: (k: 'user') => { id: string } }, action: string) =>
  auditStatement(c.env.DB, { tenantId: null, actorId: c.get('user').id, actorType: 'platform_admin', action })

platformEmail.post('/check', async (c) => {
  await rateLimit(c, 'email-check', c.get('user').id, 20, 3600)
  return c.json({ checks: await new BrevoAccount(c.env).check() })
})
platformEmail.post('/connect', async (c) => {
  await rateLimit(c, 'email-check', c.get('user').id, 20, 3600)
  if (!(await new BrevoAccount(c.env).connect())) throw new ApiError(409, 'email_connect_failed')
  await audit(c, 'platform.email_connected').run()
  return c.json({ ok: true })
})

const addressOf = (raw: string) => {
  const email = normalizeEmail(raw)
  if (!email) throw new ApiError(422, 'validation_failed', [{ path: 'email', code: 'invalid_email' }])
  return email
}
const addressSchema = z.object({ email: z.string().max(254) })
/** For someone who says that no email arrives. In the body, so the address is in no log. */
platformEmail.post('/address', async (c) => {
  const hash = await emailHash(c.env, addressOf((await readBody(c, addressSchema)).email))
  const { results } = await c.env.DB.prepare('SELECT id, kind, status, code, created_at AS createdAt FROM system_emails WHERE address_hash = ? ORDER BY created_at DESC LIMIT 10').bind(hash).all()
  return c.json({ emails: results, blocked: await blockedReason(c.env, hash, 'consent') })
})
platformEmail.post('/address/unblock', async (c) => {
  const hash = await emailHash(c.env, addressOf((await readBody(c, addressSchema)).email))
  const r = await c.env.DB.prepare('DELETE FROM email_blocks WHERE address_hash = ?').bind(hash).run()
  if (r.meta.changes === 0) throw notFound()
  await audit(c, 'platform.email_unblocked').run()
  return c.json({ ok: true })
})
