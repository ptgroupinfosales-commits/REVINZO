import { DAY_MS } from '../shared/constants'
import type { ModuleKey } from '../shared/modules'
import type { Env, Tenant } from './env'
import { loadModules, loadTenant } from './lib/auth'
import { countMessages, limitsOf, messagesLeftToday } from './lib/limits'
import { log } from './lib/log'
import type { MessageProvider } from './providers/message-provider'
import { cleanEmailStatements } from './email/delivery'
import { planCare } from './services/care'
import { eraseCustomer, expiredCustomerSql, retentionCutoff } from './services/customers'
import { processTenant } from './services/delivery'

const IMPORT_ROW_DAYS = 30
const CHECKIN_DAYS = 90
/** Longer than the 90 days a customer can ask ahead. */
const BOOKING_REQUEST_DAYS = 180
function countQueries(env: Env): { env: Env; used: () => number } {
  let n = 0
  const DB = new Proxy(env.DB, {
    get(db, key) {
      if (key === 'prepare') n++
      const value: unknown = Reflect.get(db, key, db)
      return typeof value === 'function' ? (value.bind(db) as unknown) : value
    },
  })
  return { env: { ...env, DB }, used: () => n }
}

/**
 * Runs every minute, only for businesses that have something to do. Those that waited longest go first, and each gets
 * one batch per round. Every step can be repeated safely, and one business's failure does not stop the others.
 */
export async function runScheduledJobs(rawEnv: Env, provider: MessageProvider | null, now: Date): Promise<void> {
  const { env, used } = countQueries(rawEnv)
  const limits = limitsOf(env)
  const room = () => used() < limits.queries
  // First, so that a run that is cut short later has still cleaned up.
  if (now.getUTCMinutes() === 0) await cleanUp(env, now)
  const iso = now.toISOString()
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()
  const { results } = await env.DB.prepare(
    `SELECT id, sends, planned, hourly FROM (
       SELECT t.id, t.jobs_ran_at,
         t.sending_paused = 0 AND (
           EXISTS (SELECT 1 FROM messages m WHERE m.tenant_id = t.id AND m.status = 'queued' AND m.next_attempt_at <= ?1)
           OR EXISTS (SELECT 1 FROM messages m WHERE m.tenant_id = t.id AND m.status IN ('leased','dispatching') AND m.lease_until < ?1)
           OR t.id IN (SELECT tenant_id FROM campaigns WHERE status = 'scheduled' AND scheduled_at <= ?1)
           OR t.id IN (SELECT c.tenant_id FROM campaigns c WHERE c.status = 'sending' AND NOT EXISTS (
                SELECT 1 FROM messages m WHERE m.tenant_id = c.tenant_id AND m.campaign_id = c.id AND m.status IN ('queued','leased','dispatching')))
         ) AS sends,
         (t.planned_at IS NULL OR t.planned_at <= ?2) AND (
           (t.sending_paused = 0 AND EXISTS (SELECT 1 FROM care_rules r WHERE r.tenant_id = t.id AND r.enabled = 1))
           OR COALESCE(t.settings ->> '$.privacy.customerRetentionMonths', 0) > 0) AS planned,
         (t.hourly_ran_at IS NULL OR t.hourly_ran_at <= ?3) AS hourly
       FROM tenants t WHERE t.status = 'active')
     WHERE sends OR planned ORDER BY jobs_ran_at IS NOT NULL, jobs_ran_at LIMIT ?4`,
  )
    .bind(iso, ago(limits.careEveryMs), ago(limits.rebookEveryMs), limits.businesses)
    .all<{ id: string; sends: number; planned: number; hourly: number }>()
  if (results.length === 0) return

  // Without a provider everything else still runs, and messages wait.
  let left = provider ? Math.min(limits.messages, await messagesLeftToday(env, now)) : 0
  if (provider && left <= 0 && results.some((r) => r.sends)) log('warn', 'daily_message_limit_reached')

  let round: { tenant: Tenant; modules: Record<ModuleKey, boolean> }[] = []
  const failed = (id: string, error: unknown) => log('error', 'tenant_job_failed', { tenantId: id, error: String(error) })
  const send = async (list: typeof round) => {
    const more: typeof round = []
    for (const [i, item] of list.entries()) {
      if (!provider || !room() || left <= 0) return [...more, ...list.slice(i)]
      try {
        const size = Math.min(limits.batch, left)
        const { claimed } = await processTenant(env, item.tenant, item.modules, provider, now, size)
        left -= claimed
        if (claimed) await countMessages(env, now, claimed)
        if (claimed === size) more.push(item)
      } catch (error) {
        failed(item.tenant.id, error)
      }
    }
    return more
  }

  for (const { id, sends, planned, hourly } of results) {
    if (!room()) break
    if (left <= 0 && !planned) continue
    try {
      // First, so a business that keeps failing moves to the back of the line.
      await env.DB.prepare(
        `UPDATE tenants SET jobs_ran_at = ?1, planned_at = CASE WHEN ?2 = 1 THEN ?1 ELSE planned_at END,
           hourly_ran_at = CASE WHEN ?3 = 1 THEN ?1 ELSE hourly_ran_at END WHERE id = ?4`,
      )
        .bind(iso, planned ? 1 : 0, planned && hourly ? 1 : 0, id)
        .run()
      const tenant = await loadTenant(env, id)
      if (!tenant) continue
      const modules = await loadModules(env, id)
      // What is planned here goes out in the next minute.
      if (planned) {
        if (modules.care && !tenant.sendingPaused) await planCare(env, tenant, now, hourly === 1)
      }
      if (sends) round.push(...(await send([{ tenant, modules }])))
      const months = tenant.settings.privacy.customerRetentionMonths
      if (planned && hourly && months > 0) {
        const expired = await env.DB.prepare(`${expiredCustomerSql} LIMIT ${limits.erase}`)
          .bind(id, retentionCutoff(months, now))
          .all<{ id: string }>()
        for (const c of expired.results) if (room()) await eraseCustomer(env, tenant, c.id, { id: null, type: 'system', reason: 'retention' })
      }
    } catch (error) {
      failed(id, error)
    }
  }
  while (round.length && room() && left > 0) round = await send(round)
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
    ...['pending_signups', 'auth_tokens', 'consent_requests', 'admin_invites'].map((table) => env.DB.prepare(`DELETE FROM ${table} WHERE expires_at < ?`).bind(now.toISOString())),
    // Nobody needs a wish for a day long gone.
    env.DB.prepare('DELETE FROM booking_requests WHERE created_at < ?').bind(ago(BOOKING_REQUEST_DAYS)),
    env.DB.prepare('DELETE FROM mock_emails WHERE created_at < ?').bind(ago(1)),
    ...cleanEmailStatements(env, now),
    env.DB.prepare('DELETE FROM invitations WHERE expires_at < ?').bind(ago(IMPORT_ROW_DAYS)),
  ])
}
