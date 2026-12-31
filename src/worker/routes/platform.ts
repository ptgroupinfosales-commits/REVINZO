import { Hono } from 'hono'
import { z } from 'zod'
import { DAY_MS } from '../../shared/constants'
import { isBuilt, MODULES, moduleDef, moduleInfo, type ModuleKey } from '../../shared/modules'
import { currentPlan, ENDING_DAYS, missingModules, PLAN_MODULES, CATALOG_PLANS, type PlanKey } from '../../shared/plans'
import { planEntrySchema, reauthSchema, resellerSchema, setPlanSchema, trialSchema } from '../../shared/schemas'
import { toCsv } from '../../shared/domain/csv'
import { normalizeEmail } from '../../shared/domain/phone'
import { readMailbox } from '../email/mock-transport'
import { emailTransport } from '../email/system-email'
import type { AppContext } from '../env'
import { auditStatement } from '../lib/audit'
import { loadModules, loadTenant, requirePlatformAdmin } from '../lib/auth'
import { newId, randomToken } from '../lib/crypto'
import { ApiError, notFound } from '../lib/errors'
import { rateLimit } from '../lib/rate-limit'
import { readBody } from '../lib/util'
import { reauthenticate } from '../services/account'
import { loadCatalog, loadSubscription } from '../services/plans'
import { platformEmail } from './platform-email'
import { resellerBusinesses } from '../services/resellers'

/** Operates the platform. Deliberately has no route to customer records or message content. */
export const platform = new Hono<AppContext>()
platform.use(requirePlatformAdmin)
platform.route('/email', platformEmail)

const PAGE = 25

/** SQLite's lower() knows a to z only, so "Đẹp" and "đẹp" differ there. Looks for the usual ways to write the same words. */
function spellings(q: string): string[] {
  const small = q.toLowerCase()
  const names = small.replace(/(^|\s)(\S)/gu, (_, space: string, letter: string) => space + letter.toUpperCase())
  return [...new Set([q, small, names, q.toUpperCase()].map((s) => s.replace(/[A-Z]/g, (l) => l.toLowerCase())))]
}

platform.get('/', async (c) => {
  const words = (c.req.query('q') ?? '').trim().slice(0, 100)
  const q = words && JSON.stringify(spellings(words))
  const requests = c.req.query('requests') === '1' ? 1 : 0
  const ending = c.req.query('ending') === '1' ? 1 : 0
  const page = Math.min(10_000, Math.max(1, Math.trunc(Number(c.req.query('page'))) || 1))
  const now = new Date().toISOString()
  const where = `(?1 = '' OR EXISTS (SELECT 1 FROM json_each(?1) j WHERE instr(lower(t.name), j.value) > 0)) AND (?2 = 0 OR s.requested_plan IS NOT NULL) AND (?5 = 0 OR (s.valid_until > ?3 AND s.valid_until <= ?6))`
  const soon = new Date(Date.now() + ENDING_DAYS * DAY_MS).toISOString()
  const [state, totals, tenants, money, catalog] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT sending_paused FROM platform_state WHERE id = 1'),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS found, COALESCE(SUM(s.requested_plan IS NOT NULL), 0) AS requests, COALESCE(SUM(s.valid_until > ?3 AND s.valid_until <= ?6), 0) AS ending FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id = t.id WHERE ${where}`,
    ).bind(q, requests, now, null, ending, soon),
    c.env.DB.prepare(
      `SELECT t.id, t.name, t.business_type AS businessType, t.status, t.sending_paused AS sendingPaused, t.created_at AS createdAt, s.plan, s.valid_until AS validUntil, s.requested_plan AS requestedPlan, s.requested_period AS requestedPeriod, s.price, s.period, s.trial,
         (SELECT r.name FROM reseller_businesses b JOIN resellers r ON r.id = b.reseller_id WHERE b.tenant_id = t.id AND b.left_at IS NULL) AS reseller,
         (SELECT v.customers FROM data_versions v WHERE v.tenant_id = t.id) AS customers, (SELECT COUNT(*) FROM memberships m WHERE m.tenant_id = t.id) AS members,
         COALESCE((SELECT messages FROM usage_months u WHERE u.tenant_id = t.id AND u.month = substr(?3, 1, 7)), 0) AS messages
       FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id = t.id WHERE ${where} ORDER BY s.requested_at IS NULL, s.requested_at, t.created_at DESC, t.id LIMIT ${PAGE} OFFSET ?4`,
    ).bind(q, requests, now, (page - 1) * PAGE, ending, soon),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS paying, COALESCE(SUM(CASE s.period WHEN 'year' THEN s.price / 12.0 ELSE s.price END), 0) AS perMonth FROM subscriptions s JOIN tenants t ON t.id = s.tenant_id
       WHERE t.status = 'active' AND s.price > 0 AND s.trial = 0 AND (s.valid_until IS NULL OR s.valid_until > ?)`,
    ).bind(now),
    c.env.DB.prepare('SELECT plan, customers, members, messages_per_month AS messagesPerMonth FROM plan_catalog'),
  ])
  const { found, requests: open, ending: ends } = totals!.results[0] as { found: number; requests: number; ending: number }
  type Row = { plan: string | null; validUntil: string | null; sendingPaused: number; trial: number | null }
  return c.json({
    email: emailTransport(c.env)?.mode ?? 'off',
    sendingPaused: (state!.results[0] as { sending_paused: number }).sending_paused === 1,
    total: found,
    requests: open,
    ending: ends,
    /** Agreed prices added up. Nothing is charged. */
    money: money!.results[0],
    limits: catalog!.results,
    page,
    pages: Math.max(1, Math.ceil(found / PAGE)),
    // `plan` is what counts today; `chosenPlan` differs when that one has ended.
    tenants: (tenants!.results as Row[]).map((t) => ({ ...t, sendingPaused: t.sendingPaused === 1, trial: t.trial === 1, plan: currentPlan(t.plan, t.validUntil, now), chosenPlan: t.plan })),
  })
})

/** For bookkeeping outside the app: agreed prices, nothing about customers. */
platform.get('/export.csv', async (c) => {
  const now = new Date().toISOString()
  type Row = { name: string; country: string; status: string; plan: PlanKey | null; trial: number | null; price: number | null; period: string | null; until: string | null; since: string; reseller: string | null }
  const { results } = await c.env.DB.prepare(
    `SELECT t.name, t.country, t.status, s.plan, s.trial, s.price, s.period, s.valid_until AS until, t.created_at AS since,
       (SELECT r.name FROM reseller_businesses b JOIN resellers r ON r.id = b.reseller_id WHERE b.tenant_id = t.id AND b.left_at IS NULL) AS reseller
     FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id = t.id ORDER BY t.name COLLATE NOCASE, t.id LIMIT 10000`,
  ).all<Row>()
  const csv = toCsv([
    ['business', 'country', 'status', 'plan', 'trial', 'price_eur', 'period', 'last_day', 'since', 'reseller'],
    ...results.map((r) => {
      const plan = currentPlan(r.plan, r.until, now)
      // An ended plan costs nothing any more.
      const price = plan === r.plan ? r.price : null
      const lastDay = r.until && new Date(Date.parse(r.until) - DAY_MS).toISOString().slice(0, 10)
      return [r.name, r.country, r.status, plan, plan === r.plan && r.trial === 1 ? 'yes' : 'no', price === null ? '' : (price / 100).toFixed(2), price ? r.period : '', lastDay, r.since.slice(0, 10), r.reseller]
    }),
  ])
  await auditStatement(c.env.DB, { tenantId: null, actorId: c.get('user').id, actorType: 'platform_admin', action: 'platform.exported', metadata: { rows: results.length } }).run()
  return c.body('\uFEFF' + csv, 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="revinzo-businesses.csv"' })
})

/** What administrators did, and businesses that were closed. Never what happened inside a business. */
platform.get('/audit', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.action, a.metadata, a.created_at AS createdAt, u.name AS actorName, t.name AS businessName, r.name AS resellerName FROM audit_logs a
     LEFT JOIN users u ON u.id = a.actor_user_id LEFT JOIN tenants t ON t.id = a.tenant_id LEFT JOIN resellers r ON a.target_type = 'reseller' AND r.id = a.target_id
     WHERE (a.actor_type = 'platform_admin' OR a.action IN ('business.created', 'business.deleted', 'plan.requested', 'plan.request_cancelled')) AND a.created_at < ? ORDER BY a.created_at DESC LIMIT 50`,
  )
    .bind(c.req.query('before') ?? '9999')
    .all<{ metadata: string }>()
  return c.json({ entries: results.map((r) => ({ ...r, metadata: JSON.parse(r.metadata) as unknown })) })
})

/** Answers an open request as well. A smaller plan deletes nothing: what is too much stays, only more is refused. */
platform.post('/tenants/:id/plan', async (c) => {
  const b = await readBody(c, setPlanSchema)
  const id = c.req.param('id')
  if (!(await loadTenant(c.env, id))) throw notFound()
  const at = new Date().toISOString()
  // The chosen day still counts.
  const until = b.validUntil && new Date(Date.parse(`${b.validUntil}T00:00:00Z`) + DAY_MS).toISOString()
  if (until && until <= at) throw new ApiError(422, 'validation_failed', [{ path: 'validUntil', code: 'in_past' }])
  const entry = (await loadCatalog(c.env)).find((p) => p.plan === b.plan)
  // A trial, the pilot and the free plan cost nothing. Otherwise the price is written down, so a later price list changes nothing here.
  const listed = entry && (b.period === 'year' ? entry.priceYear : entry.priceMonth)
  if (b.trial && (!until || !entry || b.plan === 'free')) throw new ApiError(422, 'validation_failed', [{ path: 'validUntil', code: 'trial_needs_end' }])
  if (listed === null && b.price === null) throw new ApiError(422, 'validation_failed', [{ path: 'price', code: 'no_list_price' }])
  const price = b.trial || !entry || b.plan === 'free' ? 0 : (b.price ?? listed!)
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO subscriptions (tenant_id, plan, valid_until, updated_at, price, period, trial) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT (tenant_id) DO UPDATE SET plan = ?2, valid_until = ?3, requested_plan = NULL, requested_at = NULL, updated_at = ?4, price = ?5, period = ?6, trial = ?7`,
    ).bind(id, b.plan, until, at, price, b.period, b.trial ? 1 : 0),
    auditStatement(c.env.DB, { tenantId: id, actorId: c.get('user').id, actorType: 'platform_admin', action: 'plan.changed', metadata: { plan: b.plan, validUntil: b.validUntil, price, period: b.period, trial: b.trial } }),
  ])
  return c.json({ ok: true })
})
/** Leaves the plan as it is. */
platform.post('/tenants/:id/plan/decline', async (c) => {
  const id = c.req.param('id')
  const r = await c.env.DB.prepare('UPDATE subscriptions SET requested_plan = NULL, requested_at = NULL WHERE tenant_id = ? AND requested_plan IS NOT NULL').bind(id).run()
  if (r.meta.changes === 0) throw notFound()
  await auditStatement(c.env.DB, { tenantId: id, actorId: c.get('user').id, actorType: 'platform_admin', action: 'plan.declined' }).run()
  return c.json({ ok: true })
})

/** What happened to the plan of one business. */
platform.get('/tenants/:id/plan/history', async (c) => {
  const id = c.req.param('id')
  if (!(await loadTenant(c.env, id))) throw notFound()
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.action, a.metadata, a.created_at AS createdAt FROM audit_logs a WHERE a.tenant_id = ? AND a.action IN ('plan.changed', 'plan.declined', 'plan.requested', 'plan.request_cancelled', 'reseller.linked', 'reseller.unlinked') ORDER BY a.created_at DESC LIMIT 20`,
  ).bind(id).all<{ metadata: string }>()
  return c.json({ entries: results.map((r) => ({ ...r, metadata: JSON.parse(r.metadata) as unknown })) })
})

// --- Prices, limits and the start of new businesses ---

platform.get('/plans', async (c) => {
  const now = new Date().toISOString()
  const [plans, trial, { results }] = await Promise.all([
    loadCatalog(c.env),
    c.env.DB.prepare('SELECT trial_plan AS plan, trial_days AS days FROM platform_state WHERE id = 1').first(),
    c.env.DB.prepare(`SELECT CASE WHEN valid_until <= ?1 THEN 'free' ELSE plan END AS plan, COUNT(tenant_id) AS n FROM subscriptions WHERE plan IS NOT NULL GROUP BY 1`).bind(now).all<{ plan: string; n: number }>(),
  ])
  return c.json({ plans: plans.map((p) => ({ ...p, businesses: results.find((r) => r.plan === p.plan)?.n ?? 0 })), trial })
})

/** Limits count at once for every business on the plan; agreed prices stay. */
platform.put('/plans/:plan', async (c) => {
  const plan = z.enum(CATALOG_PLANS).safeParse(c.req.param('plan')).data
  if (!plan) throw notFound()
  const b = await readBody(c, planEntrySchema)
  const wrong = (path: string, code: string) => new ApiError(422, 'validation_failed', [{ path, code }])
  // An ended plan becomes the free one, so that must never cost anything.
  if (plan === 'free' && (b.priceMonth !== 0 || b.priceYear !== null)) throw wrong('priceMonth', 'free_has_no_price')
  const modules = PLAN_MODULES.filter((m) => b.modules.includes(m))
  if (missingModules(modules).length) throw wrong('modules', 'module_needs_other')
  const old = (await loadCatalog(c.env)).find((p) => p.plan === plan)!
  const [changed] = await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE plan_catalog SET price_month = ?, price_year = ?, customers = ?, members = ?, messages_per_month = ?, modules = ?, offered = ?, revision = revision + 1, updated_at = ? WHERE plan = ? AND revision = ?`,
    ).bind(b.priceMonth, b.priceYear, b.customers, b.members, b.messagesPerMonth, JSON.stringify(modules), b.offered ? 1 : 0, new Date().toISOString(), plan, b.revision),
    // Written only when the line above changed something.
    c.env.DB.prepare(
      `INSERT INTO audit_logs (id, tenant_id, actor_user_id, actor_type, action, metadata, created_at) SELECT ?, NULL, ?, 'platform_admin', 'catalog.changed', ?, ? WHERE changes() = 1`,
    ).bind(newId(), c.get('user').id, JSON.stringify({ plan, before: summary(old), after: summary({ ...b, modules }) }), new Date().toISOString()),
  ])
  if (changed!.meta.changes === 0) throw new ApiError(409, 'changed_meanwhile')
  return c.json({ ok: true })
})
const summary = (p: { priceMonth: number; priceYear: number | null; customers: number | null; members: number | null; messagesPerMonth: number | null; modules: readonly string[]; offered: boolean }) => ({
  priceMonth: p.priceMonth, priceYear: p.priceYear, customers: p.customers, members: p.members, messagesPerMonth: p.messagesPerMonth, modules: PLAN_MODULES.filter((m) => p.modules.includes(m)).length, offered: p.offered,
})

platform.put('/trial', async (c) => {
  const b = await readBody(c, trialSchema)
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE platform_state SET trial_plan = ?, trial_days = ? WHERE id = 1').bind(b.plan, b.days),
    auditStatement(c.env.DB, { tenantId: null, actorId: c.get('user').id, actorType: 'platform_admin', action: 'catalog.trial_changed', metadata: { plan: b.plan, days: b.days } }),
  ])
  return c.json({ ok: true })
})

// --- Resellers ---

const RESELLER = `SELECT r.id, r.name, r.code, r.status, r.commission_percent AS commissionPercent, r.commission_months AS commissionMonths, r.created_at AS createdAt FROM resellers r`
interface ResellerRow { id: string; name: string; code: string; status: string; commissionPercent: number; commissionMonths: number }
const oneReseller = async (c: { env: AppContext['Bindings'] }, id: string) => {
  const row = await c.env.DB.prepare(`${RESELLER} WHERE r.id = ?`).bind(id).first<ResellerRow>()
  if (!row) throw notFound()
  return row
}
const resellerAudit = (c: { env: AppContext['Bindings']; get: (k: 'user') => { id: string } }, action: string, id: string, metadata: Record<string, string | number | null> = {}) =>
  auditStatement(c.env.DB, { tenantId: null, actorId: c.get('user').id, actorType: 'platform_admin', action, targetType: 'reseller', targetId: id, metadata })

platform.get('/resellers', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT x.*, (SELECT COUNT(*) FROM reseller_businesses b WHERE b.reseller_id = x.id AND b.left_at IS NULL AND b.tenant_id IS NOT NULL) AS businesses FROM (${RESELLER}) x ORDER BY x.name COLLATE NOCASE LIMIT 200`,
  ).all()
  return c.json({ resellers: results })
})
platform.post('/resellers', async (c) => {
  const b = await readBody(c, resellerSchema)
  const id = newId()
  const at = new Date().toISOString()
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO resellers (id, name, code, status, commission_percent, commission_months, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)').bind(id, b.name, randomToken(9), b.status, b.commissionPercent, b.commissionMonths, at),
    resellerAudit(c, 'reseller.created', id, { percent: b.commissionPercent, months: b.commissionMonths }),
  ])
  return c.json({ id }, 201)
})
platform.get('/resellers/:id', async (c) => {
  const r = await oneReseller(c, c.req.param('id'))
  const [businesses, { results: users }] = await Promise.all([
    resellerBusinesses(c.env, { id: r.id, percent: r.commissionPercent, months: r.commissionMonths }),
    c.env.DB.prepare('SELECT u.id, u.name, u.email, u.totp_enabled_at IS NOT NULL AS twoStep FROM reseller_users x JOIN users u ON u.id = x.user_id WHERE x.reseller_id = ? ORDER BY u.name').bind(r.id).all<{ twoStep: number }>(),
  ])
  return c.json({ ...r, businesses, total: businesses.reduce((n, b) => n + b.commission, 0), users: users.map((u) => ({ ...u, twoStep: u.twoStep === 1 })) })
})
platform.put('/resellers/:id', async (c) => {
  const b = await readBody(c, resellerSchema)
  const { id } = await oneReseller(c, c.req.param('id'))
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE resellers SET name = ?, status = ?, commission_percent = ?, commission_months = ?, updated_at = ? WHERE id = ?').bind(b.name, b.status, b.commissionPercent, b.commissionMonths, new Date().toISOString(), id),
    resellerAudit(c, 'reseller.changed', id, { status: b.status, percent: b.commissionPercent, months: b.commissionMonths }),
  ])
  return c.json({ ok: true })
})
/** For a link that ended up in the wrong hands. Businesses that already joined stay. */
platform.post('/resellers/:id/code', async (c) => {
  const { id } = await oneReseller(c, c.req.param('id'))
  await c.env.DB.batch([c.env.DB.prepare('UPDATE resellers SET code = ?, updated_at = ? WHERE id = ?').bind(randomToken(9), new Date().toISOString(), id), resellerAudit(c, 'reseller.code_replaced', id)])
  return c.json({ ok: true })
})
/** Only an account that exists and has a confirmed address. */
platform.post('/resellers/:id/users', async (c) => {
  const b = await readBody(c, reauthSchema.extend({ email: z.string().max(254) }))
  const email = normalizeEmail(b.email)
  const { id } = await oneReseller(c, c.req.param('id'))
  const user = email && (await c.env.DB.prepare('SELECT id FROM users WHERE email = ? AND email_verified_at IS NOT NULL').bind(email).first<{ id: string }>())
  if (!user) throw new ApiError(422, 'validation_failed', [{ path: 'email', code: 'no_account' }])
  if (await c.env.DB.prepare('SELECT 1 FROM reseller_users WHERE user_id = ?').bind(user.id).first()) throw new ApiError(409, 'reseller_user_taken')
  // This opens the figures of other businesses to someone, so a session left open is not enough.
  await rateLimit(c, 'password', c.get('user').id, 10, 900)
  await reauthenticate(c.env, c.get('user').id, b)
  const added = await c.env.DB.prepare('INSERT INTO reseller_users (user_id, reseller_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').bind(user.id, id, new Date().toISOString()).run()
  if (added.meta.changes === 0) throw new ApiError(409, 'reseller_user_taken')
  await resellerAudit(c, 'reseller.user_added', id).run()
  return c.json({ ok: true }, 201)
})
platform.delete('/resellers/:id/users/:userId', async (c) => {
  const id = c.req.param('id')
  const r = await c.env.DB.prepare('DELETE FROM reseller_users WHERE reseller_id = ? AND user_id = ?').bind(id, c.req.param('userId')).run()
  if (r.meta.changes === 0) throw notFound()
  await resellerAudit(c, 'reseller.user_removed', id).run()
  return c.json({ ok: true })
})

/** Only in TEST and LOCAL, where every person is invented. Production has no simulated mailbox. */
platform.get('/mailbox', async (c) => {
  if (c.env.APP_ENV === 'production') throw notFound()
  return c.json({ emails: await readMailbox(c.env) })
})

platform.post('/sending', async (c) => {
  const { paused } = await readBody(c, z.object({ paused: z.boolean() }))
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE platform_state SET sending_paused = ?, updated_at = ? WHERE id = 1').bind(paused ? 1 : 0, new Date().toISOString()),
    auditStatement(c.env.DB, { tenantId: null, actorId: c.get('user').id, actorType: 'platform_admin', action: paused ? 'platform.sending_stopped' : 'platform.sending_resumed' }),
  ])
  return c.json({ ok: true })
})

platform.post('/tenants/:id/status', async (c) => {
  const { status } = await readBody(c, z.object({ status: z.enum(['active', 'suspended']) }))
  const id = c.req.param('id')
  if (!(await loadTenant(c.env, id))) throw notFound()
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE tenants SET status = ?, updated_at = ? WHERE id = ?').bind(status, new Date().toISOString(), id),
    auditStatement(c.env.DB, { tenantId: id, actorId: c.get('user').id, actorType: 'platform_admin', action: `business.${status}` }),
  ])
  return c.json({ ok: true })
})

platform.get('/tenants/:id/modules', async (c) => {
  const id = c.req.param('id')
  if (!(await loadTenant(c.env, id))) throw notFound()
  const [enabled, { plan }] = await Promise.all([loadModules(c.env, id), loadSubscription(c.env, id)])
  return c.json({ modules: Object.entries(enabled).map(([key, on]) => ({ key, ...moduleInfo(key as ModuleKey, c.env.APP_ENV === 'production'), enabled: on, inPlan: plan.modules.includes(key as ModuleKey) })) })
})

platform.post('/tenants/:id/modules', async (c) => {
  const b = await readBody(c, z.object({ key: z.string().max(40), enabled: z.boolean() }))
  const id = c.req.param('id')
  if (!(await loadTenant(c.env, id))) throw notFound()
  if (!Object.hasOwn(MODULES, b.key)) throw notFound()
  const def = moduleDef(b.key as ModuleKey)
  if (!isBuilt(b.key as ModuleKey)) throw new ApiError(409, 'module_not_built')
  if (def.core) throw new ApiError(409, 'module_is_core')
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO feature_flags (tenant_id, module_key, enabled, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
    ).bind(id, b.key, b.enabled ? 1 : 0, new Date().toISOString()),
    auditStatement(c.env.DB, { tenantId: id, actorId: c.get('user').id, actorType: 'platform_admin', action: 'module.changed', metadata: { module: b.key, enabled: b.enabled } }),
  ])
  return c.json({ ok: true })
})
