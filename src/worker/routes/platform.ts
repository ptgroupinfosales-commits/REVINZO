import { Hono } from 'hono'
import { z } from 'zod'
import { DAY_MS } from '../../shared/constants'
import { isBuilt, MODULES, moduleDef, moduleInfo, type ModuleKey } from '../../shared/modules'
import { currentPlan, PLAN_KEYS } from '../../shared/plans'
import { readMailbox } from '../email/mock-transport'
import { emailTransport } from '../email/system-email'
import type { AppContext } from '../env'
import { auditStatement } from '../lib/audit'
import { loadModules, loadTenant, requirePlatformAdmin } from '../lib/auth'
import { ApiError, notFound } from '../lib/errors'
import { readBody } from '../lib/util'
import { loadSubscription } from '../services/plans'

/** Operates the platform. Deliberately has no route to customer records or message content. */
export const platform = new Hono<AppContext>()
platform.use(requirePlatformAdmin)

const PAGE = 25

platform.get('/', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 100).toLowerCase()
  const requests = c.req.query('requests') === '1' ? 1 : 0
  const page = Math.min(10_000, Math.max(1, Math.trunc(Number(c.req.query('page'))) || 1))
  const now = new Date().toISOString()
  // Upper and lower case count as equal for a to z only; SQLite knows no others.
  const where = `(?1 = '' OR instr(lower(t.name), ?1) > 0) AND (?2 = 0 OR s.requested_plan IS NOT NULL)`
  const [state, totals, tenants] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT sending_paused FROM platform_state WHERE id = 1'),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS found, COALESCE(SUM(s.requested_plan IS NOT NULL), 0) AS requests FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id = t.id WHERE ${where}`,
    ).bind(q, requests),
    c.env.DB.prepare(
      `SELECT t.id, t.name, t.business_type AS businessType, t.status, t.sending_paused AS sendingPaused, t.created_at AS createdAt, s.plan, s.valid_until AS validUntil, s.requested_plan AS requestedPlan,
         (SELECT v.customers FROM data_versions v WHERE v.tenant_id = t.id) AS customers, (SELECT COUNT(*) FROM memberships m WHERE m.tenant_id = t.id) AS members,
         COALESCE((SELECT messages FROM usage_months u WHERE u.tenant_id = t.id AND u.month = ?3), 0) AS messages
       FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id = t.id WHERE ${where} ORDER BY s.requested_at IS NULL, s.requested_at, t.created_at DESC, t.id LIMIT ${PAGE} OFFSET ?4`,
    ).bind(q, requests, now.slice(0, 7), (page - 1) * PAGE),
  ])
  const { found, requests: open } = totals!.results[0] as { found: number; requests: number }
  type Row = { plan: string | null; validUntil: string | null; sendingPaused: number }
  return c.json({
    email: emailTransport(c.env)?.mode ?? 'off',
    sendingPaused: (state!.results[0] as { sending_paused: number }).sending_paused === 1,
    total: found,
    requests: open,
    page,
    pages: Math.max(1, Math.ceil(found / PAGE)),
    // `plan` is what counts today; `chosenPlan` differs when that one has ended.
    tenants: (tenants!.results as Row[]).map((t) => ({ ...t, sendingPaused: t.sendingPaused === 1, plan: currentPlan(t.plan, t.validUntil, now), chosenPlan: t.plan })),
  })
})

/** What administrators did, and businesses that were closed. Never what happened inside a business. */
platform.get('/audit', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.action, a.metadata, a.created_at AS createdAt, u.name AS actorName, t.name AS businessName FROM audit_logs a
     LEFT JOIN users u ON u.id = a.actor_user_id LEFT JOIN tenants t ON t.id = a.tenant_id
     WHERE (a.actor_type = 'platform_admin' OR a.action IN ('business.created', 'business.deleted', 'plan.requested', 'plan.request_cancelled')) AND a.created_at < ? ORDER BY a.created_at DESC LIMIT 50`,
  )
    .bind(c.req.query('before') ?? '9999')
    .all<{ metadata: string }>()
  return c.json({ entries: results.map((r) => ({ ...r, metadata: JSON.parse(r.metadata) as unknown })) })
})

/** Answers an open request as well. A smaller plan deletes nothing: what is too much stays, only more is refused. */
platform.post('/tenants/:id/plan', async (c) => {
  const b = await readBody(c, z.object({ plan: z.enum(PLAN_KEYS), validUntil: z.iso.date().nullable() }))
  const id = c.req.param('id')
  if (!(await loadTenant(c.env, id))) throw notFound()
  const at = new Date().toISOString()
  // The chosen day still counts.
  const until = b.validUntil && new Date(Date.parse(`${b.validUntil}T00:00:00Z`) + DAY_MS).toISOString()
  if (until && until <= at) throw new ApiError(422, 'validation_failed', [{ path: 'validUntil', code: 'in_past' }])
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO subscriptions (tenant_id, plan, valid_until, updated_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (tenant_id) DO UPDATE SET plan = ?2, valid_until = ?3, requested_plan = NULL, requested_at = NULL, updated_at = ?4`,
    ).bind(id, b.plan, until, at),
    auditStatement(c.env.DB, { tenantId: id, actorId: c.get('user').id, actorType: 'platform_admin', action: 'plan.changed', metadata: { plan: b.plan, validUntil: b.validUntil } }),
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
