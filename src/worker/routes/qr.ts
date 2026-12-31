import { Hono } from 'hono'
import { z } from 'zod'
import type { Channel, Language } from '../../shared/constants'
import { qrConfigSchema } from '../../shared/settings'
import type { AppContext } from '../env'
import { auditStatement } from '../lib/audit'
import { allow, requireModule } from '../lib/auth'
import { newId } from '../lib/crypto'
import { ApiError, notFound } from '../lib/errors'
import { readBody } from '../lib/util'
import { askConsent } from '../services/consent-requests'
import { referralStatement, referrerOf } from '../services/loyalty'
import { findDuplicates, getCustomer, insertCustomerStatement } from '../services/customers'
import { assertCustomersLeft } from '../services/plans'

export const qr = new Hono<AppContext>()
qr.use(requireModule('qr'))

qr.get('/', allow('qr.read'), async (c) => {
  const row = await c.env.DB.prepare('SELECT code, published, config FROM qr_pages WHERE tenant_id = ?').bind(c.get('tenant').id).first<{ code: string; published: number; config: string }>()
  if (!row) throw notFound()
  return c.json({ code: row.code, url: `${c.env.PUBLIC_ORIGIN}/q/${row.code}`, published: row.published === 1, config: qrConfigSchema.parse(JSON.parse(row.config)) })
})

qr.put('/', allow('qr.write'), async (c) => {
  const b = await readBody(c, z.object({ published: z.boolean(), config: qrConfigSchema }))
  const t = c.get('tenant').id
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE qr_pages SET published = ?, config = ?, updated_at = ? WHERE tenant_id = ?').bind(b.published ? 1 : 0, JSON.stringify(b.config), new Date().toISOString(), t),
    auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'qr.updated', metadata: { published: b.published } }),
  ])
  return c.json({ ok: true })
})

interface CheckinRow {
  id: string
  first_name: string
  last_name: string
  email: string | null
  phone: string | null
  language: Language | null
  consents: string
  consent_text: string
  referral_code: string | null
  created_at: string
}

qr.get('/checkins', allow('checkins.manage'), async (c) => {
  const { referral } = c.get('modules')
  const t = c.get('tenant').id
  const { results } = await c.env.DB.prepare(`SELECT * FROM checkins WHERE tenant_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 50`).bind(t).all<CheckinRow>()
  return c.json({
    checkins: await Promise.all(
      results.map(async (r) => ({
        id: r.id,
        firstName: r.first_name,
        lastName: r.last_name,
        email: r.email,
        phone: r.phone,
        language: r.language,
        marketingChannels: JSON.parse(r.consents) as Channel[],
        createdAt: r.created_at,
        matches: await findDuplicates(c.env, t, r),
        invitedBy: referral ? ((await referrerOf(c.env, t, r.referral_code))?.name ?? null) : null,
      })),
    ),
  })
})

/**
 * A person in the shop confirms that the check-in is genuine. Only then is a customer created or linked and the
 * consent recorded, so nobody can sign up someone else's number from a QR code.
 */
qr.post('/checkins/:id/confirm', allow('checkins.manage'), async (c) => {
  const { customerId } = await readBody(c, z.object({ customerId: z.string().max(40).nullable().default(null) }))
  const t = c.get('tenant').id
  const actorId = c.get('user').id
  const row = await c.env.DB.prepare(`SELECT * FROM checkins WHERE tenant_id = ? AND id = ? AND status = 'pending'`).bind(t, c.req.param('id')).first<CheckinRow>()
  if (!row) throw notFound()

  const existing = customerId ? await getCustomer(c.env, t, customerId) : null
  if (existing && !(row.email && existing.email === row.email) && !(row.phone && existing.phone === row.phone)) throw new ApiError(409, 'contact_mismatch')
  if (!existing && (await findDuplicates(c.env, t, row)).length > 0) throw new ApiError(409, 'duplicate_customer')
  if (!existing) await assertCustomersLeft(c.env, t)

  const id = existing?.id ?? newId()
  // An existing profile keeps its own details; consent applies to the addresses that match.
  const contact = existing
    ? { email: existing.email === row.email ? row.email : null, phone: existing.phone === row.phone ? row.phone : null }
    : { email: row.email, phone: row.phone }
  const channels = (JSON.parse(row.consents) as Channel[]).filter((ch) => (ch === 'email' ? contact.email : contact.phone))
  const asked = await askConsent(c.env, {
    tenant: c.get('tenant'), customer: { id, ...contact, language: existing?.language ?? row.language }, channels, source: 'qr_checkin', evidence: `${row.consent_text} [${row.created_at}]`, actorId,
  })
  // Only someone new can be invited; an existing customer is simply linked.
  const referrer = existing || !c.get('modules').referral ? null : await referrerOf(c.env, t, row.referral_code)
  // status is NOT NULL, so a second, simultaneous confirmation aborts the whole transaction.
  const guard = c.env.DB.prepare(`UPDATE checkins SET status = CASE WHEN status = 'pending' THEN 'confirmed' ELSE NULL END, customer_id = ?, resolved_at = ?, resolved_by = ? WHERE tenant_id = ? AND id = ?`)
  await c.env.DB.batch([
    ...(existing
      ? []
      : [
          insertCustomerStatement(c.env, t, id, { firstName: row.first_name, lastName: row.last_name, email: row.email, phone: row.phone, language: row.language, preferredStaffId: null, notes: '' }, 'qr'),
        ]),
    guard.bind(id, new Date().toISOString(), actorId, t, row.id),
    ...(referrer ? [referralStatement(c.env, t, referrer.id, id)] : []),
    ...asked.statements,
    auditStatement(c.env.DB, { tenantId: t, actorId, action: 'checkin.confirmed', targetType: 'customer', targetId: id, metadata: { newCustomer: !existing } }),
  ])
  c.executionCtx.waitUntil(asked.notify())
  return c.json({ customerId: id, pending: asked.pending, blocked: asked.blocked })
})

qr.post('/checkins/:id/dismiss', allow('checkins.manage'), async (c) => {
  // Contact details of a dismissed check-in are not kept.
  const r = await c.env.DB.prepare(`DELETE FROM checkins WHERE tenant_id = ? AND id = ? AND status = 'pending'`).bind(c.get('tenant').id, c.req.param('id')).run()
  if (r.meta.changes === 0) throw notFound()
  return c.json({ ok: true })
})
