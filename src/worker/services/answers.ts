import type { Env, Tenant } from '../env'

/** Raise it when the shape of a stored answer changes, so a new version of the app never reads an old shape. */
const SHAPE = 1
/** Time passes even when nothing changes: somebody becomes due, a booking begins. */
const FRESH_MS = 15 * 60_000

/** From this many customers on, counting is expensive enough to accept an answer that is a few minutes old. The pages show the time. */
const LARGE = 5000

interface Stored { version: number; basis: string | null; made_at: string; value: string; stored: number; customers: number }

/**
 * Counts once and answers from the stored result until the data of the business changes. Triggers raise the version (migration 0013),
 * so a change is visible in the next request. Only a large business may see an answer for `lateMs` after a change.
 * Store counts and ids only: what is stored outlives the deletion of a customer until the next count.
 */
export async function remembered<T>(
  env: Env,
  tenant: Tenant,
  name: string,
  now: Date,
  options: { basis?: string; lateMs: number },
  count: () => Promise<T>,
): Promise<{ value: T; at: string }> {
  const basis = JSON.stringify([SHAPE, tenant.settings.retention, tenant.timezone, options.basis ?? ''])
  const row = await env.DB.prepare(
    `SELECT v.version, v.customers, a.version AS stored, a.basis, a.made_at, a.value FROM data_versions v LEFT JOIN cached_answers a ON a.tenant_id = v.tenant_id AND a.name = ?2 WHERE v.tenant_id = ?1`,
  ).bind(tenant.id, name).first<Stored>()
  if (row?.basis === basis) {
    const age = now.getTime() - Date.parse(row.made_at)
    if (age >= 0 && age < (row.stored === row.version ? FRESH_MS : row.customers > LARGE ? options.lateMs : 0)) return { value: JSON.parse(row.value) as T, at: row.made_at }
  }
  // Before counting: a change during the count then raises the version, and this result is not used again.
  const version = await env.DB.prepare('UPDATE data_versions SET seen = 1 WHERE tenant_id = ? RETURNING version').bind(tenant.id).first<number>('version')
  const value = await count()
  if (version !== null) {
    await env.DB.prepare('INSERT OR REPLACE INTO cached_answers (tenant_id, name, basis, version, made_at, value) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(tenant.id, name, basis, version, now.toISOString(), JSON.stringify(value)).run()
  }
  return { value, at: now.toISOString() }
}
