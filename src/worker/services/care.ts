import type { CareKind, Channel } from '../../shared/constants'
import { CARE_PURPOSE, HOUR_MS, isPerCustomer } from '../../shared/constants'
import { isActionable } from '../../shared/domain/schedule'
import type { Env, Tenant } from '../env'
import { CUSTOMERS, loadFreshness, refreshStats, statusConfig } from './snapshots'

export interface CareRuleRow {
  id: string
  kind: CareKind
  service_id: string | null
  channel: Channel
  offset_hours: number
  content: string
  enabled: number
  enabled_at: string | null
}

/** Kinds that came later are stored next to the original one, see migration 0008. */
export const CARE_COLUMNS = 'id, COALESCE(variant, kind) AS kind, service_id, channel, offset_hours, content, enabled, enabled_at'
export const storedKind = (kind: CareKind): { kind: CareKind; variant: CareKind | null } =>
  kind === 'win_back' ? { kind: 'rebook_reminder', variant: kind } : kind === 'birthday' ? { kind: 'thank_you', variant: kind } : { kind, variant: null }

/** Visits completed longer ago than this never trigger care, e.g. after a late sync. */
const CATCH_UP_MS = 48 * HOUR_MS

/** Who a reminder to return is for: people whose time has come, or those who have been away for long. */
export const RETURN_STATUS = { rebook_reminder: 'due', win_back: 'inactive' } as const
/** Selects from CUSTOMERS. ?3 = status, ?4 = service or NULL. */
export const RETURNING = `FROM ${CUSTOMERS} x WHERE x.status = ?3 AND (?4 IS NULL OR x.last_service_id = ?4)`

/** Birthdays to congratulate today, where the business is. Those of 29 February come a day early in other years. */
export function birthdaysToday(now: Date, timeZone: string): { year: string; days: string[] } {
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now).split('-') as [string, string, string]
  const today = `${month}-${day}`
  const leap = new Date(Date.UTC(Number(year), 1, 29)).getUTCDate() === 29
  return { year, days: today === '02-28' && !leap ? [today, '02-29'] : [today] }
}

/**
 * Adds outbox rows for enabled rules. Repeating it is harmless: one key per rule and event.
 * Reminders to return look at every customer, so the schedule asks for them less often.
 */
export async function planCare(env: Env, tenant: Tenant, now: Date, reminders: boolean): Promise<void> {
  const { results: rules } = await env.DB.prepare(`SELECT ${CARE_COLUMNS} FROM care_rules WHERE tenant_id = ? AND enabled = 1`)
    .bind(tenant.id)
    .all<CareRuleRow>()
  if (rules.length === 0) return
  const iso = now.toISOString()
  const statements: D1PreparedStatement[] = []

  for (const rule of rules.filter((r) => !isPerCustomer(r.kind))) {
    const offset = rule.offset_hours * HOUR_MS
    const before = rule.kind === 'pre_service'
    // pre_service: starts within the next `offset`. Others: `offset` has passed since the visit, and the rule was
    // already enabled then, so switching a rule on never messages the past.
    const earliest = before ? now.getTime() : Math.max(now.getTime() - CATCH_UP_MS, Date.parse(rule.enabled_at!)) - offset
    const latest = before ? now.getTime() + offset : now.getTime() - offset
    statements.push(
      env.DB.prepare(
        `INSERT INTO messages (id, tenant_id, customer_id, care_rule_id, appointment_id, kind, channel, purpose, idempotency_key, next_attempt_at, expires_at, created_at, updated_at)
         SELECT lower(hex(randomblob(16))), a.tenant_id, a.customer_id, ?1, a.id, ?2, ?3, ?4, 'care:' || ?1 || ':' || a.id, ?5,
           CASE WHEN ?2 = 'pre_service' THEN a.start_at ELSE ?6 END, ?5, ?5
         FROM appointments a
         WHERE a.tenant_id = ?7 AND a.customer_id IS NOT NULL AND a.status = ?8 AND a.start_at > ?9 AND a.start_at <= ?10
           AND (?11 IS NULL OR a.service_id = ?11)
         ON CONFLICT DO NOTHING`,
      ).bind(
        rule.id,
        rule.kind,
        rule.channel,
        CARE_PURPOSE[rule.kind],
        iso,
        new Date(now.getTime() + CATCH_UP_MS).toISOString(),
        tenant.id,
        before ? 'booked' : 'completed',
        new Date(earliest).toISOString(),
        new Date(latest).toISOString(),
        rule.service_id,
      ),
    )
  }

  for (const rule of rules.filter((r) => r.kind === 'birthday')) {
    const { year, days } = birthdaysToday(now, tenant.timezone)
    statements.push(
      env.DB.prepare(
        `INSERT INTO messages (id, tenant_id, customer_id, care_rule_id, kind, channel, purpose, idempotency_key, next_attempt_at, expires_at, created_at, updated_at)
         SELECT lower(hex(randomblob(16))), tenant_id, id, ?2, 'birthday', ?3, 'marketing', 'care:' || ?2 || ':' || id || ':' || ?4, ?5, ?6, ?5, ?5
         FROM customers WHERE tenant_id = ?1 AND birthday IN (SELECT value FROM json_each(?7))
         ON CONFLICT DO NOTHING`,
      ).bind(tenant.id, rule.id, rule.channel, year, iso, new Date(now.getTime() + 24 * HOUR_MS).toISOString(), JSON.stringify(days)),
    )
  }

  const rebook = rules.filter((r) => r.kind === 'rebook_reminder' || r.kind === 'win_back')
  if (reminders && rebook.length > 0 && isActionable(await loadFreshness(env, tenant, now))) {
    statements.push(refreshStats(env, tenant.id, now))
    for (const rule of rebook) {
      statements.push(
        env.DB.prepare(
          `INSERT INTO messages (id, tenant_id, customer_id, care_rule_id, kind, channel, purpose, idempotency_key, next_attempt_at, expires_at, created_at, updated_at)
           SELECT lower(hex(randomblob(16))), ?1, x.id, ?5, ?6, ?7, 'marketing', 'care:' || ?5 || ':' || x.id || ':' || x.last_visit_at, x.now, ?8, x.now, x.now ${RETURNING}
           ON CONFLICT DO NOTHING`,
        ).bind(tenant.id, statusConfig(tenant, now), RETURN_STATUS[rule.kind as keyof typeof RETURN_STATUS], rule.service_id, rule.id, rule.kind, rule.channel, new Date(now.getTime() + 7 * 24 * HOUR_MS).toISOString()),
      )
    }
  }
  if (statements.length) await env.DB.batch(statements)
}
