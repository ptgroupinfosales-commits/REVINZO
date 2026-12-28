import { Hono } from 'hono'
import { syncModeSchema } from '../../shared/schemas'
import type { AppContext } from '../env'
import { auditStatement } from '../lib/audit'
import { allow, requireModule } from '../lib/auth'
import { ApiError, notFound } from '../lib/errors'
import { readBody } from '../lib/util'
import { MockAbookBeautyAdapter } from '../providers/mock-abookbeauty-adapter'
import { loadFreshness } from '../services/snapshots'
import { runSync } from '../services/sync'

export const sync = new Hono<AppContext>()
sync.use(requireModule('sync'))

sync.get('/', allow('sync.read'), async (c) => {
  const t = c.get('tenant')
  const { results } = await c.env.DB.prepare(
    'SELECT id, source, status, counts, error_code AS errorCode, started_at AS startedAt, finished_at AS finishedAt FROM sync_runs WHERE tenant_id = ? ORDER BY started_at DESC LIMIT 30',
  )
    .bind(t.id)
    .all<{ counts: string }>()
  return c.json({
    mode: t.syncMode,
    freshness: await loadFreshness(c.env, t, new Date()),
    runs: results.map((r) => ({ ...r, counts: JSON.parse(r.counts) as unknown })),
  })
})

sync.put('/mode', allow('settings.write'), async (c) => {
  const { mode } = await readBody(c, syncModeSchema)
  const t = c.get('tenant').id
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE tenants SET sync_mode = ?, updated_at = ? WHERE id = ?').bind(mode, new Date().toISOString(), t),
    auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'sync.mode_changed', metadata: { mode } }),
  ])
  return c.json({ ok: true })
})

sync.post('/run', allow('sync.run'), async (c) => {
  const t = c.get('tenant')
  if (t.syncMode !== 'abookbeauty_mock') throw new ApiError(409, 'sync_not_available')
  const { results } = await c.env.DB.prepare('SELECT name FROM services WHERE tenant_id = ? AND active = 1 ORDER BY created_at, name').bind(t.id).all<{ name: string }>()
  const now = new Date()
  const id = await runSync(c.env, t, new MockAbookBeautyAdapter(now, results.map((r) => r.name)), now, c.get('user').id)
  return c.json({ id })
})

sync.get('/runs/:id/errors', allow('sync.read'), async (c) => {
  const t = c.get('tenant').id
  const id = c.req.param('id')
  if (!(await c.env.DB.prepare('SELECT 1 FROM sync_runs WHERE tenant_id = ? AND id = ?').bind(t, id).first())) throw notFound()
  const { results } = await c.env.DB.prepare('SELECT record_type AS type, external_id AS externalId, code FROM sync_errors WHERE tenant_id = ? AND run_id = ? LIMIT 200').bind(t, id).all()
  return c.json({ errors: results })
})
