import { DAY_MS } from '../shared/constants'
import type { Env } from './env'
import { loadModules, loadTenant } from './lib/auth'
import { log } from './lib/log'
import type { MessageProvider } from './providers/message-provider'
import { planCare } from './services/care'
import { eraseCustomer, expiredCustomerSql, retentionCutoff } from './services/customers'
import { processTenant } from './services/delivery'

const IMPORT_ROW_DAYS = 30
const CHECKIN_DAYS = 90
const ERASE_PER_RUN = 25

/** Runs every five minutes. Each step can be repeated safely and one tenant's failure does not stop the others. */
export async function runScheduledJobs(env: Env, provider: MessageProvider, now: Date): Promise<void> {
  const topOfHour = now.getUTCMinutes() < 5
  const { results } = await env.DB.prepare(`SELECT id FROM tenants WHERE status = 'active'`).all<{ id: string }>()
  for (const { id } of results) {
    try {
      const tenant = await loadTenant(env, id)
      if (!tenant) continue
      const modules = await loadModules(env, id)
      if (modules.care && !tenant.sendingPaused) await planCare(env, tenant, now, topOfHour)
      await processTenant(env, tenant, modules, provider, now)
      const months = tenant.settings.privacy.customerRetentionMonths
      if (topOfHour && months > 0) {
        const expired = await env.DB.prepare(`${expiredCustomerSql} LIMIT ${ERASE_PER_RUN}`)
          .bind(id, retentionCutoff(months, now))
          .all<{ id: string }>()
        for (const c of expired.results) await eraseCustomer(env, tenant, c.id, { id: null, type: 'system', reason: 'retention' })
      }
    } catch (error) {
      log('error', 'tenant_job_failed', { tenantId: id, error: String(error) })
    }
  }
  if (topOfHour) await cleanUp(env, now)
}

export async function cleanUp(env: Env, now: Date): Promise<void> {
  const ago = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString()
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now.toISOString()),
    env.DB.prepare('DELETE FROM rate_limits WHERE resets_at < ?').bind(Math.floor(now.getTime() / 1000)),
    // Raw import data is personal data; after 30 days neither it nor the rollback is available.
    env.DB.prepare(
      `UPDATE import_rows SET data = NULL, before_data = NULL WHERE data IS NOT NULL AND import_id IN (SELECT id FROM imports WHERE created_at < ?)`,
    ).bind(ago(IMPORT_ROW_DAYS)),
    env.DB.prepare(`DELETE FROM checkins WHERE status <> 'confirmed' AND created_at < ?`).bind(ago(CHECKIN_DAYS)),
    env.DB.prepare('DELETE FROM invitations WHERE expires_at < ?').bind(ago(IMPORT_ROW_DAYS)),
  ])
}
