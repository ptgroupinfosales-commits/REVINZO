import { Hono } from 'hono'
import { CHANNELS, DAY_MS, type Channel, type Language } from '../../shared/constants'
import { normalizeEmail, normalizePhone } from '../../shared/domain/phone'
import { CONSENT_TEXT, CONSENT_TEXT_VERSION } from '../../shared/presets'
import { bookingRequestSchema, bookingWithdrawSchema, checkinSchema, feedbackSchema, linkSchema, optOutSchema, preferencesSchema } from '../../shared/schemas'
import { qrConfigSchema } from '../../shared/settings'
import type { AppContext, Env, Tenant } from '../env'
import { auditStatement } from '../lib/audit'
import { loadModules, loadTenant, requireSameOrigin } from '../lib/auth'
import { newId, readToken } from '../lib/crypto'
import { ApiError, notFound } from '../lib/errors'
import { limitByIp, rateLimit } from '../lib/rate-limit'
import { readBody } from '../lib/util'
import { localDay, readRequestToken, REQUEST_DAYS, takesRequests } from '../services/booking-requests'
import { addressHash, addressMark, consentStatements, suppressStatement } from '../services/consent'
import { askConsent, confirmRequest, findRequest } from '../services/consent-requests'
import { balanceOf, cardHolder, expiryOf, loadProgram, referralUrl, referrerOf } from '../services/loyalty'
import { getCustomer, parseContact } from '../services/customers'

/** No sign-in. Responses never reveal whether a person is a customer. */
export const publicRoutes = new Hono<AppContext>()

async function loadPage(env: Env, code: string) {
  const row = await env.DB.prepare('SELECT tenant_id, config FROM qr_pages WHERE code = ? AND published = 1').bind(code).first<{ tenant_id: string; config: string }>()
  const tenant = row && (await loadTenant(env, row.tenant_id))
  const modules = tenant && (await loadModules(env, tenant.id))
  if (!row || !tenant || tenant.status !== 'active' || !modules?.qr) throw notFound()
  return { tenant, modules, config: qrConfigSchema.parse(JSON.parse(row.config)) }
}

publicRoutes.get('/qr/:code', async (c) => {
  await limitByIp(c, 'public-read', 120, 60)
  const { tenant, modules, config } = await loadPage(c.env, c.req.param('code'))
  // Says that there is an invitation, never from whom.
  const program = modules.referral && c.req.query('r') && (await referrerOf(c.env, tenant.id, c.req.query('r'))) ? await loadProgram(c.env, tenant.id) : null
  const { contact } = tenant.settings
  return c.json({
    name: tenant.name,
    language: tenant.defaultLanguage,
    headline: config.headline,
    description: config.description,
    openingHours: config.openingHours,
    phone: contact.phone,
    address: contact.address,
    website: contact.website,
    bookingUrl: config.showBooking ? contact.bookingUrl : '',
    showCheckin: config.showCheckin,
    referralPoints: program?.active ? program.referralPoints : 0,
    consentText: Object.fromEntries(Object.entries(CONSENT_TEXT).map(([l, text]) => [l, text.replace('{business}', tenant.name)])),
  })
})

publicRoutes.post('/qr/:code/checkin', requireSameOrigin, async (c) => {
  await limitByIp(c, 'checkin', 10, 600)
  const { tenant, config } = await loadPage(c.env, c.req.param('code'))
  if (!config.showCheckin) throw notFound()
  await rateLimit(c, 'checkin-business', tenant.id, 200, 3600)
  const b = await readBody(c, checkinSchema)
  const contact = parseContact(b, tenant.country)
  if (!contact.email && !contact.phone) throw new ApiError(422, 'validation_failed', [{ path: 'email', code: 'contact_required' }])
  const channels = b.marketingChannels.filter((ch) => (ch === 'email' ? contact.email : contact.phone))
  await c.env.DB.prepare(
    `INSERT INTO checkins (id, tenant_id, first_name, last_name, email, phone, language, consents, consent_text, referral_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      newId(),
      tenant.id,
      b.firstName,
      b.lastName,
      contact.email,
      contact.phone,
      b.language,
      JSON.stringify([...new Set(channels)]),
      channels.length ? `${CONSENT_TEXT_VERSION}/${b.language}: ${CONSENT_TEXT[b.language].replace('{business}', tenant.name)}` : '',
      (await referrerOf(c.env, tenant.id, b.referralCode)) ? b.referralCode : null,
      new Date().toISOString(),
    )
    .run()
  return c.json({ ok: true }, 201)
})

/** Opt-out by address. It can only ever reduce contact, so it needs no proof of identity. */
publicRoutes.post('/qr/:code/opt-out', requireSameOrigin, async (c) => {
  await limitByIp(c, 'checkin', 10, 600)
  const { tenant } = await loadPage(c.env, c.req.param('code'))
  const { contact } = await readBody(c, optOutSchema)
  const email = normalizeEmail(contact)
  const phone = email ? null : normalizePhone(contact, tenant.country)
  if (!email && !phone) throw new ApiError(422, 'validation_failed', [{ path: 'contact', code: 'invalid_contact' }])
  const channels: Channel[] = email ? ['email'] : ['sms', 'whatsapp']
  const hash = await addressHash(c.env, tenant.id, (email ?? phone)!)
  const { results } = await c.env.DB.prepare('SELECT id, email, phone FROM customers WHERE tenant_id = ?1 AND (email = ?2 OR phone = ?3)')
    .bind(tenant.id, email, phone)
    .all<{ id: string; email: string | null; phone: string | null }>()
  const changes = await Promise.all(
    results.flatMap((customer) =>
      channels.map((channel) =>
        consentStatements(c.env, { tenantId: tenant.id, customerId: customer.id, contact: customer, channel, purpose: 'marketing', action: 'withdrawn', source: 'preferences_page', evidence: 'qr_page_opt_out' }),
      ),
    ),
  )
  await c.env.DB.batch([...channels.map((ch) => suppressStatement(c.env, tenant.id, ch, hash, 'unsubscribe')), ...changes.flat()])
  return c.json({ ok: true })
})

// --- Preferences link in every marketing message ---

async function readPreferencesToken(env: Env, token: string): Promise<{ tenant: Tenant; customerId: string; channel: Channel; address: string }> {
  const parts = await readToken(env.APP_SECRET, 'preferences', token)
  const tenant = parts && (await loadTenant(env, parts[0]!))
  if (!parts || !tenant) throw notFound()
  const merged = await env.DB.prepare('SELECT customer_id FROM customer_aliases WHERE tenant_id = ? AND old_id = ?').bind(tenant.id, parts[1]!).first<string>('customer_id')
  return { tenant, customerId: merged ?? parts[1]!, channel: parts[2] as Channel, address: parts[3] ?? '' }
}

/** Only reads: link scanners that open every URL must not unsubscribe anyone. */
publicRoutes.get('/preferences/:token', async (c) => {
  await limitByIp(c, 'public-read', 120, 60)
  const { tenant, customerId, channel } = await readPreferencesToken(c.env, c.req.param('token'))
  const customer = await getCustomer(c.env, tenant.id, customerId)
  const { results } = await c.env.DB.prepare(`SELECT channel FROM consents WHERE tenant_id = ? AND customer_id = ? AND purpose = 'marketing' AND status = 'granted'`).bind(tenant.id, customerId).all<{ channel: Channel }>()
  const granted = new Set(results.map((r) => r.channel))
  return c.json({
    businessName: tenant.name,
    language: customer.language ?? tenant.defaultLanguage,
    channel,
    marketing: Object.fromEntries(CHANNELS.filter((ch) => (ch === 'email' ? customer.email : customer.phone)).map((ch) => [ch, granted.has(ch)])),
  })
})

publicRoutes.post('/preferences', requireSameOrigin, async (c) => {
  await limitByIp(c, 'preferences', 30, 600)
  const b = await readBody(c, preferencesSchema)
  const { tenant, customerId, channel: through, address } = await readPreferencesToken(c.env, b.token)
  const customer = await getCustomer(c.env, tenant.id, customerId)
  const wanted = CHANNELS.filter((ch) => b.marketing[ch] !== undefined && (ch === 'email' ? customer.email : customer.phone))
  const change = { tenant, customer, source: 'preferences_page' as const, evidence: 'preferences_link' }
  const withdrawn = await Promise.all(
    wanted
      .filter((ch) => !b.marketing[ch])
      .map((channel) => consentStatements(c.env, { tenantId: tenant.id, customerId, contact: customer, channel, purpose: 'marketing', action: 'withdrawn', source: change.source, evidence: change.evidence })),
  )
  // A link that came by SMS or WhatsApp proves the number, as long as it is still the same one. Email is confirmed by email.
  const proven = through !== 'email' && customer.phone && (await addressMark(c.env, tenant.id, customer.phone)) === address
  const asked = await askConsent(c.env, { ...change, channels: wanted.filter((ch) => b.marketing[ch]), proven: proven ? ['sms', 'whatsapp'] : [] })
  const statements = [...withdrawn.flat(), ...asked.statements]
  if (statements.length) {
    await c.env.DB.batch([...statements, auditStatement(c.env.DB, { tenantId: tenant.id, actorType: 'public', action: 'consent.preferences_changed', targetType: 'customer', targetId: customerId })])
  }
  c.executionCtx.waitUntil(asked.notify())
  return c.json({ ok: true, pending: asked.pending, blocked: asked.blocked })
})

// --- Confirming consent from the mailbox ---

/** Only reads: programs that open every link in an email must not confirm anything. */
publicRoutes.get('/consent/:token', async (c) => {
  await limitByIp(c, 'public-read', 120, 60)
  const request = await findRequest(c.env, c.req.param('token'))
  const tenant = request && (await loadTenant(c.env, request.tenant_id))
  if (!request || !tenant) throw new ApiError(404, 'link_invalid')
  const customer = await getCustomer(c.env, tenant.id, request.customer_id)
  const language = customer.language ?? tenant.defaultLanguage
  return c.json({ businessName: tenant.name, language })
})

publicRoutes.post('/consent', requireSameOrigin, async (c) => {
  await limitByIp(c, 'preferences', 30, 600)
  const request = await findRequest(c.env, (await readBody(c, linkSchema)).token)
  if (!request) throw new ApiError(404, 'link_invalid')
  await confirmRequest(c.env, request, await getCustomer(c.env, request.tenant_id, request.customer_id))
  return c.json({ ok: true })
})

/** RFC 8058 one-click target for mail clients: no Origin header, no body needed. The signed token is the proof. */
publicRoutes.post('/unsubscribe/:token', async (c) => {
  await limitByIp(c, 'preferences', 30, 600)
  const { tenant, customerId, channel } = await readPreferencesToken(c.env, c.req.param('token'))
  const customer = await getCustomer(c.env, tenant.id, customerId)
  await c.env.DB.batch(
    await consentStatements(c.env, { tenantId: tenant.id, customerId, contact: customer, channel, purpose: 'marketing', action: 'withdrawn', source: 'unsubscribe', evidence: 'one_click' }),
  )
  return c.json({ ok: true })
})

// --- Private feedback ---

const reviewUrl = async (env: Env, tenant: Tenant) => ((await loadModules(env, tenant.id)).reviews ? tenant.settings.contact.reviewUrl : '')

async function readFeedbackToken(env: Env, token: string) {
  const parts = await readToken(env.APP_SECRET, 'feedback', token)
  const tenant = parts && (await loadTenant(env, parts[0]!))
  if (!parts || !tenant) throw notFound()
  const row = await env.DB.prepare(
    `SELECT a.customer_id, c.language, EXISTS (SELECT 1 FROM feedback f WHERE f.tenant_id = a.tenant_id AND f.appointment_id = a.id) AS answered
     FROM appointments a JOIN customers c ON c.tenant_id = a.tenant_id AND c.id = a.customer_id WHERE a.tenant_id = ? AND a.id = ? AND a.status = 'completed'`,
  )
    .bind(tenant.id, parts[1]!)
    .first<{ customer_id: string; language: Language | null; answered: number }>()
  if (!row) throw notFound()
  return { tenant, appointmentId: parts[1]!, ...row }
}

publicRoutes.get('/feedback/:token', async (c) => {
  await limitByIp(c, 'public-read', 120, 60)
  const f = await readFeedbackToken(c.env, c.req.param('token'))
  return c.json({ businessName: f.tenant.name, language: f.language ?? f.tenant.defaultLanguage, answered: f.answered === 1, reviewUrl: f.answered === 1 ? await reviewUrl(c.env, f.tenant) : '' })
})

publicRoutes.post('/feedback', requireSameOrigin, async (c) => {
  await limitByIp(c, 'feedback', 20, 600)
  const b = await readBody(c, feedbackSchema)
  const f = await readFeedbackToken(c.env, b.token)
  const r = await c.env.DB.prepare(
    'INSERT INTO feedback (id, tenant_id, customer_id, appointment_id, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
  )
    .bind(newId(), f.tenant.id, f.customer_id, f.appointmentId, b.rating, b.comment, new Date().toISOString())
    .run()
  if (r.meta.changes === 0) throw new ApiError(409, 'already_answered')
  // The same for every rating: asking only happy customers for a public review would mislead others.
  return c.json({ ok: true, reviewUrl: await reviewUrl(c.env, f.tenant) }, 201)
})

// --- Asking for a visit ---

async function openRequestPage(env: Env, token: string) {
  const found = await readRequestToken(env, token)
  const tenant = found && (await loadTenant(env, found.tenantId))
  if (!found || !tenant || tenant.status !== 'active') throw notFound()
  const modules = await loadModules(env, tenant.id)
  const now = new Date()
  return { tenant, customerId: found.customerId, open: takesRequests(tenant, modules), first: localDay(now, tenant.timezone), last: localDay(new Date(now.getTime() + REQUEST_DAYS * DAY_MS), tenant.timezone) }
}

/** Shows no name: whoever has the link learns only which day was asked for. */
publicRoutes.get('/booking/:token', async (c) => {
  await limitByIp(c, 'public-read', 120, 60)
  const p = await openRequestPage(c.env, c.req.param('token'))
  const [customer, services, request] = await Promise.all([
    getCustomer(c.env, p.tenant.id, p.customerId),
    c.env.DB.prepare('SELECT id, name FROM services WHERE tenant_id = ? AND active = 1 ORDER BY name').bind(p.tenant.id).all<{ id: string; name: string }>(),
    c.env.DB.prepare(`SELECT day, part, service_id AS serviceId, note FROM booking_requests WHERE tenant_id = ? AND customer_id = ? AND status = 'open'`).bind(p.tenant.id, p.customerId).first(),
  ])
  const { contact } = p.tenant.settings
  return c.json({ businessName: p.tenant.name, language: customer.language ?? p.tenant.defaultLanguage, open: p.open, firstDay: p.first, lastDay: p.last, services: services.results, request, phone: contact.phone, bookingUrl: contact.bookingUrl })
})

publicRoutes.post('/booking', requireSameOrigin, async (c) => {
  await limitByIp(c, 'booking', 20, 600)
  const b = await readBody(c, bookingRequestSchema)
  const p = await openRequestPage(c.env, b.token)
  if (!p.open) throw new ApiError(409, 'requests_closed')
  await rateLimit(c, 'booking-customer', p.customerId, 10, 86_400)
  if (b.day < p.first || b.day > p.last) throw new ApiError(422, 'validation_failed', [{ path: 'day', code: 'day_out_of_range' }])
  if (b.serviceId && !(await c.env.DB.prepare('SELECT 1 FROM services WHERE tenant_id = ? AND id = ? AND active = 1').bind(p.tenant.id, b.serviceId).first())) {
    throw new ApiError(422, 'validation_failed', [{ path: 'serviceId', code: 'not_found' }])
  }
  const at = new Date().toISOString()
  // A new id each time: a request that the team is looking at does not change under their hands.
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM booking_requests WHERE tenant_id = ? AND customer_id = ? AND status = 'open'`).bind(p.tenant.id, p.customerId),
    c.env.DB.prepare('INSERT INTO booking_requests (id, tenant_id, customer_id, service_id, day, part, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(newId(), p.tenant.id, p.customerId, b.serviceId, b.day, b.part, b.note, at),
  ])
  return c.json({ ok: true }, 201)
})

/** Always possible, also after the business stopped taking requests. */
publicRoutes.post('/booking/withdraw', requireSameOrigin, async (c) => {
  await limitByIp(c, 'booking', 20, 600)
  const p = await openRequestPage(c.env, (await readBody(c, bookingWithdrawSchema)).token)
  await c.env.DB.prepare(`UPDATE booking_requests SET status = 'withdrawn', note = '', closed_at = ? WHERE tenant_id = ? AND customer_id = ? AND status = 'open'`).bind(new Date().toISOString(), p.tenant.id, p.customerId).run()
  return c.json({ ok: true })
})

// --- Loyalty card ---

/** First name, points and rewards for whoever holds the personal link. Nothing can be changed or spent here. */
publicRoutes.get('/card/:token', async (c) => {
  await limitByIp(c, 'public-read', 120, 60)
  const parts = await readToken(c.env.APP_SECRET, 'loyalty_card', c.req.param('token'))
  const tenant = parts && (await loadTenant(c.env, parts[0]!))
  if (!parts || !tenant || tenant.status !== 'active') throw notFound()
  const [modules, program, holder] = await Promise.all([
    loadModules(c.env, tenant.id),
    loadProgram(c.env, tenant.id),
    cardHolder(c.env, parts),
  ])
  if (!modules.loyalty || !program.active || !holder) throw notFound()
  const customer = await getCustomer(c.env, tenant.id, holder)
  const balance = await balanceOf(c.env, tenant.id, customer.id)
  const { results: rewards } = await c.env.DB.prepare('SELECT name, points FROM loyalty_rewards WHERE tenant_id = ? AND active = 1 ORDER BY points, name').bind(tenant.id).all<{ name: string; points: number }>()
  return c.json({
    businessName: tenant.name,
    language: customer.language ?? tenant.defaultLanguage,
    firstName: customer.first_name,
    balance,
    expiresAt: await expiryOf(c.env, tenant.id, customer.id),
    pointsPerVisit: program.pointsPerVisit,
    rewards,
    bookingUrl: tenant.settings.contact.bookingUrl,
    takesRequests: takesRequests(tenant, modules),
    referralPoints: program.referralPoints,
    referralUrl: modules.referral && program.referralPoints > 0 ? await referralUrl(c.env, tenant.id, customer.id) : null,
  })
})
