import { Hono } from 'hono'
import { z } from 'zod'
import { CHANNELS, ROLES } from '../../shared/constants'
import { normalizeEmail, normalizePhone } from '../../shared/domain/phone'
import { MODULE_KEYS, moduleInfo } from '../../shared/modules'
import { CATALOG_PLANS, PERIODS } from '../../shared/plans'
import { businessSchema, inviteSchema, reauthSchema, resellerCode, serviceSchema, staffSchema } from '../../shared/schemas'
import { settingsSchema } from '../../shared/settings'
import { emailTransport, sendSystemEmail } from '../email/system-email'
import type { AppContext } from '../env'
import { auditStatement } from '../lib/audit'
import { allow } from '../lib/auth'
import { newId, randomToken, sha256 } from '../lib/crypto'
import { ApiError, notFound } from '../lib/errors'
import { DAY_MS } from '../../shared/constants'
import { rateLimit } from '../lib/rate-limit'
import { readBody } from '../lib/util'
import { reauthenticate } from '../services/account'
import { addressHash, suppressStatement } from '../services/consent'
import { expiredCustomerSql, retentionCutoff } from '../services/customers'
import { assertMemberLeft, loadCatalog, loadSubscription, planView } from '../services/plans'
import { findReseller, linkStatement, unlinkStatement } from '../services/resellers'

export const business = new Hono<AppContext>()

business.get('/settings', allow('settings.read'), (c) => c.json({ settings: c.get('tenant').settings }))

business.put('/settings', allow('settings.write'), async (c) => {
  const settings = await readBody(c, settingsSchema)
  const t = c.get('tenant')
  await c.env.DB.batch([
    // An old tab must not switch the two-step rule: that part always stays as it is stored.
    c.env.DB.prepare(`UPDATE tenants SET settings = json_set(?, '$.security', json(COALESCE(json_extract(settings, '$.security'), '{}'))), updated_at = ? WHERE id = ?`).bind(JSON.stringify(settings), new Date().toISOString(), t.id),
    auditStatement(c.env.DB, {
      tenantId: t.id,
      actorId: c.get('user').id,
      action: 'settings.updated',
      metadata: {
        marketingMax: settings.messaging.marketingMax,
        marketingPeriodDays: settings.messaging.marketingPeriodDays,
        quietHours: settings.messaging.quietHoursEnabled,
        customerRetentionMonths: settings.privacy.customerRetentionMonths,
      },
    }),
  ])
  return c.json({ settings: { ...settings, security: t.settings.security } })
})

business.put('/profile', allow('settings.write'), async (c) => {
  const b = await readBody(c, businessSchema)
  const t = c.get('tenant')
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE tenants SET name = ?, business_type = ?, country = ?, timezone = ?, default_language = ?, updated_at = ? WHERE id = ?')
      .bind(b.name, b.businessType, b.country, b.timezone, b.defaultLanguage, new Date().toISOString(), t.id),
    auditStatement(c.env.DB, { tenantId: t.id, actorId: c.get('user').id, action: 'business.updated' }),
  ])
  return c.json({ ok: true })
})

business.post('/onboarded', allow('settings.write'), async (c) => {
  await c.env.DB.prepare('UPDATE tenants SET onboarded_at = COALESCE(onboarded_at, ?) WHERE id = ?').bind(new Date().toISOString(), c.get('tenant').id).run()
  return c.json({ ok: true })
})

/** How many customers the retention period would erase, before the owner saves it. */
business.get('/privacy/preview', allow('settings.write'), async (c) => {
  const months = z.coerce.number().int().min(1).max(120).safeParse(c.req.query('months'))
  if (!months.success) throw new ApiError(422, 'validation_failed')
  const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM (${expiredCustomerSql})`)
    .bind(c.get('tenant').id, retentionCutoff(months.data, new Date()))
    .first<number>('n')
  return c.json({ customers: n ?? 0 })
})

// --- Services and staff (readable by everyone in the team; needed for forms) ---

business.get('/catalog', async (c) => {
  const [services, staff] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT id, name, return_interval_days AS returnIntervalDays, active FROM services WHERE tenant_id = ? ORDER BY active DESC, name').bind(c.get('tenant').id),
    c.env.DB.prepare('SELECT id, name, active FROM staff_members WHERE tenant_id = ? ORDER BY active DESC, name').bind(c.get('tenant').id),
  ])
  const bool = (rows: unknown[]) => (rows as { active: number }[]).map((r) => ({ ...r, active: r.active === 1 }))
  return c.json({ services: bool(services!.results), staff: bool(staff!.results) })
})

business.post('/services', allow('catalog.write'), async (c) => {
  const s = await readBody(c, serviceSchema)
  const id = newId()
  await c.env.DB.prepare('INSERT INTO services (id, tenant_id, name, return_interval_days, active, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, c.get('tenant').id, s.name, s.returnIntervalDays, s.active ? 1 : 0, new Date().toISOString())
    .run()
  return c.json({ id }, 201)
})

business.put('/services/:id', allow('catalog.write'), async (c) => {
  const s = await readBody(c, serviceSchema)
  const r = await c.env.DB.prepare('UPDATE services SET name = ?, return_interval_days = ?, active = ? WHERE tenant_id = ? AND id = ?')
    .bind(s.name, s.returnIntervalDays, s.active ? 1 : 0, c.get('tenant').id, c.req.param('id'))
    .run()
  if (r.meta.changes === 0) throw notFound()
  return c.json({ ok: true })
})

business.post('/staff', allow('catalog.write'), async (c) => {
  const s = await readBody(c, staffSchema)
  const id = newId()
  await c.env.DB.prepare('INSERT INTO staff_members (id, tenant_id, name, active, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, c.get('tenant').id, s.name, s.active ? 1 : 0, new Date().toISOString())
    .run()
  return c.json({ id }, 201)
})

business.put('/staff/:id', allow('catalog.write'), async (c) => {
  const s = await readBody(c, staffSchema)
  const r = await c.env.DB.prepare('UPDATE staff_members SET name = ?, active = ? WHERE tenant_id = ? AND id = ?')
    .bind(s.name, s.active ? 1 : 0, c.get('tenant').id, c.req.param('id'))
    .run()
  if (r.meta.changes === 0) throw notFound()
  return c.json({ ok: true })
})

// --- Team ---

business.get('/team', allow('team.manage'), async (c) => {
  const t = c.get('tenant').id
  const [members, invitations] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT u.id, u.name, u.email, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ? ORDER BY u.name').bind(t),
    c.env.DB.prepare('SELECT id, email, role, expires_at AS expiresAt FROM invitations WHERE tenant_id = ? AND accepted_at IS NULL AND expires_at > ? ORDER BY created_at').bind(t, new Date().toISOString()),
  ])
  return c.json({ members: members!.results, invitations: invitations!.results })
})

/** The owner also receives the link once, because the email can be simulated, late or held back by a limit. */
business.post('/team/invitations', allow('team.manage'), async (c) => {
  const body = await readBody(c, inviteSchema)
  const email = normalizeEmail(body.email)
  if (!email) throw new ApiError(422, 'validation_failed', [{ path: 'email', code: 'invalid_email' }])
  const t = c.get('tenant').id
  const member = await c.env.DB.prepare('SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ? AND u.email = ?').bind(t, email).first()
  if (member) throw new ApiError(409, 'already_member')
  await assertMemberLeft(c.env, t, { email })
  // Each one can cause an email to a stranger.
  await rateLimit(c, 'invite', c.get('user').id, 20, 86_400)
  const token = randomToken()
  const id = newId()
  const at = Date.now()
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM invitations WHERE tenant_id = ? AND email = ? AND accepted_at IS NULL').bind(t, email),
    c.env.DB.prepare('INSERT INTO invitations (id, tenant_id, email, role, token_hash, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, t, email, body.role, await sha256(token), c.get('user').id, new Date(at).toISOString(), new Date(at + 7 * DAY_MS).toISOString()),
    auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'team.invited', targetType: 'invitation', targetId: id, metadata: { role: body.role } }),
  ])
  const url = `${c.env.PUBLIC_ORIGIN}/invite/${token}`
  const tenant = c.get('tenant')
  const mode = emailTransport(c.env)?.mode
  const sent = mode !== undefined && (await sendSystemEmail(c.env, { kind: 'team_invite', to: email, language: tenant.defaultLanguage, vars: { link: url, business: tenant.name } }))
  return c.json({ id, url, email: !sent ? 'none' : mode === 'live' ? 'sent' : 'simulated' }, 201)
})

business.delete('/team/invitations/:id', allow('team.manage'), async (c) => {
  const r = await c.env.DB.prepare('DELETE FROM invitations WHERE tenant_id = ? AND id = ?').bind(c.get('tenant').id, c.req.param('id')).run()
  if (r.meta.changes === 0) throw notFound()
  return c.json({ ok: true })
})

/** The conditions live in the statement, so two simultaneous requests cannot remove the last owner. */
const notLastOwner = `(role <> 'owner' OR (SELECT COUNT(*) FROM memberships o WHERE o.tenant_id = ?1 AND o.role = 'owner') > 1)`

business.put('/team/:userId', allow('team.manage'), async (c) => {
  const { role } = await readBody(c, z.object({ role: z.enum(ROLES) }))
  const t = c.get('tenant').id
  const userId = c.req.param('userId')
  if (!(await c.env.DB.prepare('SELECT 1 FROM memberships WHERE tenant_id = ? AND user_id = ?').bind(t, userId).first())) throw notFound()
  const r = await c.env.DB.prepare(`UPDATE memberships SET role = ?3 WHERE tenant_id = ?1 AND user_id = ?2 AND (?3 = 'owner' OR ${notLastOwner})`).bind(t, userId, role).run()
  if (r.meta.changes === 0) throw new ApiError(409, 'last_owner')
  await auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'team.role_changed', targetType: 'user', targetId: userId, metadata: { role } }).run()
  return c.json({ ok: true })
})

business.delete('/team/:userId', allow('team.manage'), async (c) => {
  const t = c.get('tenant').id
  const userId = c.req.param('userId')
  if (!(await c.env.DB.prepare('SELECT 1 FROM memberships WHERE tenant_id = ? AND user_id = ?').bind(t, userId).first())) throw notFound()
  const r = await c.env.DB.prepare(`DELETE FROM memberships WHERE tenant_id = ?1 AND user_id = ?2 AND ${notLastOwner}`).bind(t, userId).run()
  if (r.meta.changes === 0) throw new ApiError(409, 'last_owner')
  await auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'team.removed', targetType: 'user', targetId: userId }).run()
  return c.json({ ok: true })
})

// --- Security ---

const SECURITY_DAYS = 30
/** Of the business itself. */
const BUSINESS_EVENTS = ['security.two_step_required', 'security.two_step_optional', 'team.invited', 'team.joined', 'team.removed', 'team.role_changed', 'customers.exported', 'customer.data_exported', 'customer.erased', 'sending.stopped', 'sending.resumed']
/** Of the account of a team member, from the day they joined. */
const ACCOUNT_EVENTS = ['user.password_changed', 'user.password_reset', 'user.two_step_on', 'user.two_step_off', 'user.two_step_recovered', 'user.recovery_started']

business.get('/security', allow('audit.read'), async (c) => {
  const t = c.get('tenant')
  const since = new Date(Date.now() - SECURITY_DAYS * DAY_MS).toISOString()
  const [members, events, failed] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare('SELECT u.id, u.name, m.role, u.totp_enabled_at IS NOT NULL AS twoStep FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ? ORDER BY twoStep, u.name').bind(t.id),
    c.env.DB.prepare(
      `SELECT * FROM (
         SELECT a.id, a.action, a.actor_type AS actorType, u.name AS actorName, a.created_at AS createdAt FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id AND a.actor_type = 'user'
         WHERE a.tenant_id = ?1 AND a.created_at > ?2 AND a.action IN (SELECT value FROM json_each(?3))
         UNION ALL
         SELECT a.id, a.action, a.actor_type, u.name, a.created_at FROM audit_logs a JOIN memberships m ON m.tenant_id = ?1 AND m.user_id = a.actor_user_id JOIN users u ON u.id = m.user_id
         WHERE a.tenant_id IS NULL AND a.created_at > ?2 AND a.created_at >= m.created_at AND a.action IN (SELECT value FROM json_each(?4))
       ) ORDER BY createdAt DESC LIMIT 50`,
    ).bind(t.id, since, JSON.stringify(BUSINESS_EVENTS), JSON.stringify(ACCOUNT_EVENTS)),
    // Counted per person: a guessing campaign must not push everything else out of the list.
    c.env.DB.prepare(
      `SELECT u.id, u.name, COUNT(*) AS count, MAX(a.created_at) AS lastAt FROM audit_logs a JOIN memberships m ON m.tenant_id = ?1 AND m.user_id = a.actor_user_id JOIN users u ON u.id = m.user_id
       WHERE a.tenant_id IS NULL AND a.created_at > ?2 AND a.created_at >= m.created_at AND a.action = 'user.sign_in_failed' GROUP BY u.id ORDER BY count DESC`,
    ).bind(t.id, since),
  ])
  return c.json({
    periodDays: SECURITY_DAYS,
    required: t.settings.security.requireTwoStep,
    members: members!.results.map((m) => ({ ...m, twoStep: m.twoStep === 1 })),
    events: events!.results,
    failedSignIns: failed!.results,
  })
})

/** Whoever switches it on must already use it. Switching it off asks for the password and a code. */
business.put('/two-step-rule', allow('settings.write'), async (c) => {
  const body = await readBody(c, z.discriminatedUnion('required', [z.object({ required: z.literal(true) }), reauthSchema.extend({ required: z.literal(false) })]))
  const t = c.get('tenant')
  const user = c.get('user')
  if (body.required) {
    if (!user.twoStep) throw new ApiError(409, 'two_step_own_first')
  } else {
    await rateLimit(c, 'password', user.id, 10, 900)
    await reauthenticate(c.env, user.id, body)
  }
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE tenants SET settings = json_set(settings, '$.security', json(?)), updated_at = ? WHERE id = ?`).bind(JSON.stringify({ requireTwoStep: body.required }), new Date().toISOString(), t.id),
    auditStatement(c.env.DB, { tenantId: t.id, actorId: user.id, action: body.required ? 'security.two_step_required' : 'security.two_step_optional' }),
  ])
  return c.json({ ok: true })
})

// --- Emergency stop: managers can stop, only owners can resume ---

business.post('/sending/stop', allow('sending.pause'), async (c) => {
  const t = c.get('tenant').id
  const at = new Date().toISOString()
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE tenants SET sending_paused = 1, sending_paused_at = ?, updated_at = ? WHERE id = ?').bind(at, at, t),
    auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'sending.stopped' }),
  ])
  return c.json({ ok: true })
})

business.post('/sending/resume', allow('sending.resume'), async (c) => {
  const t = c.get('tenant').id
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE tenants SET sending_paused = 0, sending_paused_at = NULL, updated_at = ? WHERE id = ?').bind(new Date().toISOString(), t),
    auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'sending.resumed' }),
  ])
  return c.json({ ok: true })
})

// --- Closing the business ---

/**
 * Everything of the business goes with the tenant row, and so do accounts that existed only for this business.
 * Asks for the exact name and the password, because it cannot be undone.
 */
business.post('/delete', allow('business.delete'), async (c) => {
  const body = await readBody(c, reauthSchema.extend({ name: z.string().max(100) }))
  const t = c.get('tenant')
  const userId = c.get('user').id
  await rateLimit(c, 'password', userId, 10, 900)
  if (body.name.trim() !== t.name) throw new ApiError(422, 'validation_failed', [{ path: 'name', code: 'name_mismatch' }])
  await reauthenticate(c.env, userId, body)
  await c.env.DB.batch([
    c.env.DB.prepare(
      `DELETE FROM users WHERE is_platform_admin = 0 AND id IN (SELECT user_id FROM memberships WHERE tenant_id = ?1)
         AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.user_id = users.id AND o.tenant_id <> ?1)
         AND NOT EXISTS (SELECT 1 FROM reseller_users r WHERE r.user_id = users.id)`,
    ).bind(t.id),
    c.env.DB.prepare('DELETE FROM tenants WHERE id = ?').bind(t.id),
    // Kept without a tenant: only that it happened.
    auditStatement(c.env.DB, { tenantId: null, actorId: userId, action: 'business.deleted', targetType: 'business', targetId: t.id }),
  ])
  return c.json({ ok: true })
})

// --- Suppression list: only hashes are stored, so addresses can be added and checked but not listed ---

const suppressionSchema = z.object({ channel: z.enum(CHANNELS), address: z.string().trim().min(3).max(254) })

business.get('/suppressions', allow('settings.read'), async (c) => {
  const { results } = await c.env.DB.prepare('SELECT channel, reason, COUNT(*) AS count FROM suppressions WHERE tenant_id = ? GROUP BY channel, reason ORDER BY channel, reason').bind(c.get('tenant').id).all()
  return c.json({ suppressions: results })
})

business.post('/suppressions', allow('settings.write'), async (c) => {
  const { channel, address } = await readBody(c, suppressionSchema)
  const t = c.get('tenant')
  const value = channel === 'email' ? normalizeEmail(address) : normalizePhone(address, t.country)
  if (!value) throw new ApiError(422, 'validation_failed', [{ path: 'address', code: channel === 'email' ? 'invalid_email' : 'invalid_phone' }])
  await c.env.DB.batch([
    suppressStatement(c.env, t.id, channel, await addressHash(c.env, t.id, value), 'manual'),
    auditStatement(c.env.DB, { tenantId: t.id, actorId: c.get('user').id, action: 'suppression.added', metadata: { channel } }),
  ])
  return c.json({ ok: true }, 201)
})

// --- Plan, modules and audit log ---

business.get('/plan', allow('settings.read'), async (c) => c.json(await planView(c.env, c.get('tenant').id)))

/** Only a request: a platform administrator decides, and nothing is paid here. Null takes it back. */
business.post('/plan/request', allow('settings.write'), async (c) => {
  const { plan, period } = await readBody(c, z.object({ plan: z.enum(CATALOG_PLANS).nullable(), period: z.enum(PERIODS).default('month') }))
  if (plan) {
    const entry = (await loadCatalog(c.env)).find((p) => p.plan === plan)
    if (!entry?.offered || (period === 'year' && entry.priceYear === null)) throw new ApiError(409, 'plan_not_offered')
  }
  const t = c.get('tenant').id
  const at = new Date().toISOString()
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO subscriptions (tenant_id, requested_plan, requested_at, updated_at, requested_period) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (tenant_id) DO UPDATE SET requested_plan = ?2, requested_at = ?3, updated_at = ?4, requested_period = ?5`,
    ).bind(t, plan, plan && at, at, period),
    auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: plan ? 'plan.requested' : 'plan.request_cancelled', metadata: { plan, period } }),
  ])
  return c.json({ ok: true })
})

/** The reseller then sees the name, the plan and its price. Never customers, messages or the team. */
business.post('/reseller', allow('settings.write'), async (c) => {
  const { code } = await readBody(c, z.object({ code: resellerCode }))
  const t = c.get('tenant').id
  await rateLimit(c, 'reseller-link', c.get('user').id, 10, 3600)
  if (!(await findReseller(c.env, code))) throw new ApiError(422, 'validation_failed', [{ path: 'code', code: 'reseller_unknown' }])
  const linked = await linkStatement(c.env, t, code, new Date().toISOString()).run()
  if (linked.meta.changes === 0) throw new ApiError(409, 'reseller_already')
  await auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'reseller.linked' }).run()
  return c.json({ ok: true })
})
business.delete('/reseller', allow('settings.write'), async (c) => {
  const t = c.get('tenant').id
  const left = await unlinkStatement(c.env, t).run()
  if (left.meta.changes === 0) throw notFound()
  await auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'reseller.unlinked' }).run()
  return c.json({ ok: true })
})

business.get('/modules', allow('settings.read'), async (c) => {
  const enabled = c.get('modules')
  const { plan } = await loadSubscription(c.env, c.get('tenant').id)
  return c.json({ modules: MODULE_KEYS.map((key) => ({ key, ...moduleInfo(key, c.env.APP_ENV === 'production'), enabled: enabled[key], inPlan: plan.modules.includes(key) })) })
})

business.get('/audit', allow('audit.read'), async (c) => {
  const before = c.req.query('before') ?? '9999'
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.actor_type AS actorType, u.name AS actorName, a.action, a.target_type AS targetType, a.target_id AS targetId, a.metadata, a.created_at AS createdAt
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id AND a.actor_type = 'user' WHERE a.tenant_id = ? AND a.created_at < ? ORDER BY a.created_at DESC LIMIT 50`,
  )
    .bind(c.get('tenant').id, before)
    .all<{ metadata: string }>()
  return c.json({ entries: results.map((r) => ({ ...r, metadata: JSON.parse(r.metadata) as unknown })) })
})
