import { Hono } from 'hono'
import { z } from 'zod'
import { MODULES, moduleDef, type ModuleKey } from '../../shared/modules'
import { readMailbox } from '../email/mock-transport'
import { emailTransport } from '../email/system-email'
import type { AppContext } from '../env'
import { auditStatement } from '../lib/audit'
import { loadModules, loadTenant, requirePlatformAdmin } from '../lib/auth'
import { ApiError, notFound } from '../lib/errors'
import { readBody } from '../lib/util'

/** Operates the platform. Deliberately has no route to customer records or message content. */
export const platform = new Hono<AppContext>()
platform.use(requirePlatformAdmin)

platform.get('/', async (c) => {
  const [state, tenants] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT sending_paused FROM platform_state WHERE id = 1'),
    c.env.DB.prepare(
      `SELECT t.id, t.name, t.business_type AS businessType, t.status, t.sending_paused AS sendingPaused, t.created_at AS createdAt,
         (SELECT COUNT(*) FROM customers c WHERE c.tenant_id = t.id) AS customers, (SELECT COUNT(*) FROM memberships m WHERE m.tenant_id = t.id) AS members
       FROM tenants t ORDER BY t.created_at DESC LIMIT 200`,
    ),
  ])
  return c.json({
    email: emailTransport(c.env)?.mode ?? 'off',
    sendingPaused: (state!.results[0] as { sending_paused: number }).sending_paused === 1,
    tenants: (tenants!.results as { sendingPaused: number }[]).map((t) => ({ ...t, sendingPaused: t.sendingPaused === 1 })),
  })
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
  const enabled = await loadModules(c.env, id)
  return c.json({ modules: Object.entries(enabled).map(([key, on]) => ({ key, ...moduleDef(key as ModuleKey), enabled: on })) })
})

platform.post('/tenants/:id/modules', async (c) => {
  const b = await readBody(c, z.object({ key: z.string().max(40), enabled: z.boolean() }))
  const id = c.req.param('id')
  if (!(await loadTenant(c.env, id))) throw notFound()
  if (!Object.hasOwn(MODULES, b.key)) throw notFound()
  const def = moduleDef(b.key as ModuleKey)
  if (def.status === 'planned') throw new ApiError(409, 'module_not_built')
  if (def.core) throw new ApiError(409, 'module_is_core')
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO feature_flags (tenant_id, module_key, enabled, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
    ).bind(id, b.key, b.enabled ? 1 : 0, new Date().toISOString()),
    auditStatement(c.env.DB, { tenantId: id, actorId: c.get('user').id, actorType: 'platform_admin', action: 'module.changed', metadata: { module: b.key, enabled: b.enabled } }),
  ])
  return c.json({ ok: true })
})
