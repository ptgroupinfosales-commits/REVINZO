import type { Language } from '../../shared/constants'
import { evaluateRetention, type RetentionInput } from '../../shared/domain/retention'
import { evaluateFreshness, type Freshness } from '../../shared/domain/schedule'
import type { CustomerSnapshot } from '../../shared/domain/segments'
import type { Env, Tenant } from '../env'

/**
 * Evaluates the retention rules for all customers (or just `ids`). Computed on read, so results can never
 * lag behind a new booking. See KNOWN_ISSUES for the size at which this should be materialized.
 */
export async function loadSnapshots(env: Env, tenant: Tenant, now: Date, ids?: string[]): Promise<CustomerSnapshot[]> {
  const filter = (column: string) => (ids ? `AND ${column} IN (SELECT value FROM json_each(?2))` : '')
  const bind = (sql: string) =>
    ids ? env.DB.prepare(sql).bind(tenant.id, JSON.stringify(ids)) : env.DB.prepare(sql).bind(tenant.id)

  const [customers, tags, appointments, services] = (await env.DB.batch([
    bind(
      `SELECT id, first_name, last_name, email, phone, language, preferred_staff_id, created_at
       FROM customers WHERE tenant_id = ?1 ${filter('id')} ORDER BY first_name, last_name, id`,
    ),
    bind(`SELECT customer_id, tag FROM customer_tags WHERE tenant_id = ?1 ${filter('customer_id')}`),
    bind(
      `SELECT customer_id, service_id, start_at, status FROM appointments
       WHERE tenant_id = ?1 AND customer_id IS NOT NULL AND status IN ('completed','booked') ${filter('customer_id')}`,
    ),
    env.DB.prepare('SELECT id, return_interval_days FROM services WHERE tenant_id = ?').bind(tenant.id),
  ])) as [
    D1Result<{
      id: string
      first_name: string
      last_name: string
      email: string | null
      phone: string | null
      language: Language | null
      preferred_staff_id: string | null
      created_at: string
    }>,
    D1Result<{ customer_id: string; tag: string }>,
    D1Result<{ customer_id: string; service_id: string | null; start_at: string; status: string }>,
    D1Result<{ id: string; return_interval_days: number | null }>,
  ]

  const intervals = new Map(services.results.map((s) => [s.id, s.return_interval_days]))
  const tagsBy = Map.groupBy(tags.results, (t) => t.customer_id)
  const appointmentsBy = Map.groupBy(appointments.results, (a) => a.customer_id)

  return customers.results.map((c) => {
    const history: RetentionInput = { visits: [], bookings: [] }
    for (const a of appointmentsBy.get(c.id) ?? []) {
      if (a.status === 'completed') history.visits.push({ startAt: a.start_at, serviceId: a.service_id })
      else history.bookings.push({ startAt: a.start_at })
    }
    return {
      id: c.id,
      firstName: c.first_name,
      lastName: c.last_name,
      email: c.email,
      phone: c.phone,
      language: c.language,
      preferredStaffId: c.preferred_staff_id,
      createdAt: c.created_at,
      tags: (tagsBy.get(c.id) ?? []).map((t) => t.tag),
      serviceIds: [...new Set(history.visits.map((v) => v.serviceId).filter((v) => v !== null))],
      retention: evaluateRetention(history, intervals, tenant.settings.retention, now),
    }
  })
}

export async function loadFreshness(env: Env, tenant: Tenant, now: Date): Promise<Freshness> {
  let last: string | null = null
  if (tenant.syncMode === 'csv') {
    last = await env.DB.prepare(
      `SELECT MAX(committed_at) AS at FROM imports WHERE tenant_id = ? AND kind = 'appointments' AND status = 'committed'`,
    )
      .bind(tenant.id)
      .first<string>('at')
  } else if (tenant.syncMode !== 'standalone') {
    last = await env.DB.prepare(
      `SELECT MAX(started_at) AS at FROM sync_runs WHERE tenant_id = ? AND source = ? AND status = 'succeeded'`,
    )
      .bind(tenant.id, tenant.syncMode)
      .first<string>('at')
  }
  return evaluateFreshness(tenant.syncMode, last, tenant.settings.sync.maxDataAgeHours, now)
}
