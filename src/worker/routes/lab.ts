import { Hono } from 'hono'
import { labActionSchema } from '../../shared/domain/lab-schema'
import { labStart, labStep, type LabState } from '../../shared/domain/lab'
import type { AppContext, Env } from '../env'
import { allow } from '../lib/auth'
import { ApiError, notFound } from '../lib/errors'
import { readBody } from '../lib/util'

/** Simulations of modules that are not built. They read and write `lab_states` and nothing else. Not available in production. */
export const lab = new Hono<AppContext>()
lab.use(async (c, next) => {
  if (c.env.APP_ENV === 'production') throw notFound()
  await next()
})
lab.use(allow('growth.read'))

async function load(env: Env, tenantId: string): Promise<{ state: LabState; version: number }> {
  const row = await env.DB.prepare('SELECT state, version FROM lab_states WHERE tenant_id = ?').bind(tenantId).first<{ state: string; version: number }>()
  return row ? { state: JSON.parse(row.state) as LabState, version: row.version } : { state: labStart(), version: 0 }
}

lab.get('/', async (c) => c.json({ state: (await load(c.env, c.get('tenant').id)).state }))

lab.post('/', async (c) => {
  const action = await readBody(c, labActionSchema)
  const t = c.get('tenant').id
  const { state, version } = await load(c.env, t)
  const result = labStep(state, action)
  if (result.refused) return c.json(result)
  const r = await c.env.DB.prepare(
    `INSERT INTO lab_states (tenant_id, state, version, updated_at) VALUES (?1, ?2, ?3 + 1, ?4)
     ON CONFLICT (tenant_id) DO UPDATE SET state = ?2, version = ?3 + 1, updated_at = ?4 WHERE lab_states.version = ?3`,
  ).bind(t, JSON.stringify(result.state), version, new Date().toISOString()).run()
  if (r.meta.changes === 0) throw new ApiError(409, 'lab_changed')
  return c.json(result)
})
