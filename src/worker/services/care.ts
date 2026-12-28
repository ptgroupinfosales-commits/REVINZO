import type { CareKind, Channel } from '../../shared/constants'
import { CARE_PURPOSE, HOUR_MS } from '../../shared/constants'
import { isActionable } from '../../shared/domain/schedule'
import type { CustomerSnapshot } from '../../shared/domain/segments'
import type { Env, Tenant } from '../env'
import { loadFreshness, loadSnapshots } from './snapshots'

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

/** Visits completed longer ago than this never trigger care, e.g. after a late sync. */
const CATCH_UP_MS = 48 * HOUR_MS

export const dueForRebook = (snapshots: CustomerSnapshot[], serviceId: string | null): CustomerSnapshot[] =>
  snapshots.filter((s) => s.retention.status === 'due' && (!serviceId || s.retention.interval?.serviceId === serviceId))

/** Planning reminders to return looks at every customer, so it is done in pages. */
export interface RebookPage {
  /** Id of the last customer already done; '' at the start. */
  after: string
  size: number
}

/**
 * Adds outbox rows for enabled rules. Repeating it is harmless: one key per rule and event.
 * Returns where the next page of reminders to return starts, or null when there is none.
 */
export async function planCare(env: Env, tenant: Tenant, now: Date, page: RebookPage | null): Promise<string | null> {
  const { results: rules } = await env.DB.prepare('SELECT * FROM care_rules WHERE tenant_id = ? AND enabled = 1')
    .bind(tenant.id)
    .all<CareRuleRow>()
  if (rules.length === 0) return null
  const iso = now.toISOString()
  const statements: D1PreparedStatement[] = []

  for (const rule of rules.filter((r) => r.kind !== 'rebook_reminder')) {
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

  const rebook = rules.filter((r) => r.kind === 'rebook_reminder')
  let next: string | null = null
  if (page && rebook.length > 0 && isActionable(await loadFreshness(env, tenant, now))) {
    const { results: ids } = await env.DB.prepare('SELECT id FROM customers WHERE tenant_id = ? AND id > ? ORDER BY id LIMIT ?').bind(tenant.id, page.after, page.size).all<{ id: string }>()
    if (ids.length === page.size) next = ids.at(-1)!.id
    const snapshots = ids.length ? await loadSnapshots(env, tenant, now, ids.map((r) => r.id)) : []
    for (const rule of rebook) {
      const due = dueForRebook(snapshots, rule.service_id).map((s) => ({ id: s.id, last: s.retention.lastVisitAt }))
      if (due.length === 0) continue
      statements.push(
        env.DB.prepare(
          `INSERT INTO messages (id, tenant_id, customer_id, care_rule_id, kind, channel, purpose, idempotency_key, next_attempt_at, expires_at, created_at, updated_at)
           SELECT lower(hex(randomblob(16))), ?1, value ->> 'id', ?2, 'rebook_reminder', ?3, 'marketing',
             'care:' || ?2 || ':' || (value ->> 'id') || ':' || (value ->> 'last'), ?4, ?5, ?4, ?4
           FROM json_each(?6) WHERE true
           ON CONFLICT DO NOTHING`,
        ).bind(tenant.id, rule.id, rule.channel, iso, new Date(now.getTime() + 7 * 24 * HOUR_MS).toISOString(), JSON.stringify(due)),
      )
    }
  }
  if (statements.length) await env.DB.batch(statements)
  return next
}
