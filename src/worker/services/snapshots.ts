import { DAY_MS, type Language } from '../../shared/constants'
import type { RetentionResult, RetentionStatus } from '../../shared/domain/retention'
import { evaluateFreshness, type Freshness } from '../../shared/domain/schedule'
import type { CustomerSnapshot } from '../../shared/domain/segments'
import type { Env, Tenant } from '../env'

/** Unresolved bookings older than this are ignored; otherwise one forgotten record would mute a customer forever. */
const UNRESOLVED_WINDOW_DAYS = 14
const MAX_GAPS = 6

/**
 * Computes the rows of customer_stats again that changed or whose time has come. Triggers mark them (migration 0010).
 * The plus signs make SQLite look up visits by customer; by status it would read all of them for each customer.
 * The rhythm is the median of the latest gaps between visits for the same service as last time. Two records on one day are one visit.
 */
export function refreshStats(env: Env, tenantId: string, now: Date, ids?: string[]): D1PreparedStatement {
  const ms = (column: string) => `CAST(ROUND(unixepoch(${column}, 'subsec') * 1000) AS INTEGER)`
  return env.DB.prepare(
    `WITH todo AS MATERIALIZED (SELECT customer_id AS id FROM customer_stats WHERE tenant_id = ?1 AND stale_at <= ?2 ${ids ? 'AND customer_id IN (SELECT value FROM json_each(?3))' : ''}),
     seen AS MATERIALIZED (
       SELECT a.customer_id, a.service_id, a.start_at, ROW_NUMBER() OVER w AS back, FIRST_VALUE(a.service_id) OVER w AS last_service
       FROM todo CROSS JOIN appointments a ON a.tenant_id = ?1 AND a.customer_id = todo.id WHERE +a.status = 'completed' AND a.start_at <= ?2
       WINDOW w AS (PARTITION BY a.customer_id ORDER BY a.start_at DESC, a.id DESC)),
     gaps AS (SELECT customer_id, start_at, ${ms('start_at')} - LAG(${ms('start_at')}) OVER (PARTITION BY customer_id ORDER BY back DESC) AS gap FROM seen WHERE service_id IS last_service),
     latest AS (SELECT customer_id, gap, COUNT(*) OVER (PARTITION BY customer_id) AS n, ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY start_at DESC) AS back FROM gaps WHERE gap >= ${DAY_MS}),
     ranked AS (SELECT customer_id, gap, n, MIN(n, ${MAX_GAPS}) AS used, ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY gap) AS place FROM latest WHERE back <= ${MAX_GAPS}),
     rhythm AS (SELECT customer_id, n, MAX(1, CAST(ROUND(AVG(gap) FILTER (WHERE place IN ((used + 1) / 2, (used + 2) / 2)) / ${DAY_MS}.0) AS INTEGER)) AS days FROM ranked GROUP BY customer_id),
     visits AS (SELECT customer_id, COUNT(*) AS n, MIN(start_at) AS first_at, MAX(start_at) AS last_at, last_service FROM seen GROUP BY customer_id),
     ahead AS (SELECT a.customer_id, MIN(a.start_at) FILTER (WHERE a.status = 'booked' AND a.start_at > ?2) AS next_at,
         MAX(a.start_at) FILTER (WHERE a.status = 'booked' AND a.start_at <= ?2) AS open_at, MIN(a.start_at) FILTER (WHERE a.start_at > ?2) AS change_at
       FROM todo CROSS JOIN appointments a ON a.tenant_id = ?1 AND a.customer_id = todo.id WHERE +a.status IN ('booked','completed') GROUP BY a.customer_id)
     UPDATE customer_stats SET visit_count = f.n, first_visit_at = f.first_at, last_visit_at = f.last_at, last_service_id = f.last_service, gap_count = f.gaps, gap_days = f.days,
       next_booking_at = f.next_at, open_booking_at = f.open_at, stale_at = COALESCE(f.change_at, '9999')
     FROM (SELECT todo.id, COALESCE(v.n, 0) AS n, v.first_at, v.last_at, v.last_service, COALESCE(r.n, 0) AS gaps, r.days, h.next_at, h.open_at, h.change_at
           FROM todo LEFT JOIN visits v ON v.customer_id = todo.id LEFT JOIN rhythm r ON r.customer_id = todo.id LEFT JOIN ahead h ON h.customer_id = todo.id) f
     WHERE customer_stats.tenant_id = ?1 AND customer_stats.customer_id = f.id`,
  ).bind(tenantId, now.toISOString(), ...(ids ? [JSON.stringify(ids)] : []))
}

/**
 * Every customer with their return status, as a table to select from. Transparent rules, not a prediction:
 *  1. the customer's own median gap for this service, once enough gaps exist;
 *  2. otherwise the interval configured on the service;
 *  3. otherwise the business default.
 * Needs ?1 = tenant and ?2 = `statusConfig`; run `refreshStats` before it in the same batch.
 */
export const CUSTOMERS = `(
  SELECT y.*, CASE
      WHEN next_booking_at IS NOT NULL THEN 'booked'
      WHEN open_booking_at >= open_since AND (last_visit_at IS NULL OR open_booking_at > last_visit_at) THEN 'unresolved'
      WHEN last_visit_at IS NULL THEN 'no_visits'
      WHEN now >= inactive_at THEN 'inactive'
      WHEN now >= strftime('%Y-%m-%dT%H:%M:%fZ', last_visit_at, (interval_days - lead_days) || ' days') THEN 'due'
      ELSE 'active' END AS status
  FROM (SELECT x.*, strftime('%Y-%m-%dT%H:%M:%fZ', last_visit_at, interval_days || ' days') AS due_at,
      strftime('%Y-%m-%dT%H:%M:%fZ', last_visit_at, MAX(inactive_days, CAST(ROUND(interval_days * inactive_times) AS INTEGER)) || ' days') AS inactive_at
    FROM (SELECT c.id, c.first_name, c.last_name, c.email, c.phone, c.language, c.preferred_staff_id, c.created_at,
        k.visit_count, k.first_visit_at, k.last_visit_at, k.last_service_id, k.gap_count, k.next_booking_at, k.open_booking_at, k.points, k.email_key, k.phone_key, cfg.*,
        s.return_interval_days AS service_days,
        CASE WHEN k.last_visit_at IS NULL THEN NULL WHEN k.gap_count >= cfg.min_gaps THEN k.gap_days ELSE COALESCE(s.return_interval_days, cfg.default_days) END AS interval_days
      FROM (SELECT ?2 ->> '$.now' AS now, ?2 ->> '$.openSince' AS open_since, ?2 ->> '$.minGaps' AS min_gaps, ?2 ->> '$.defaultDays' AS default_days,
          ?2 ->> '$.leadDays' AS lead_days, ?2 ->> '$.inactiveDays' AS inactive_days, ?2 ->> '$.inactiveTimes' AS inactive_times LIMIT 1) cfg
      CROSS JOIN customers c JOIN customer_stats k ON k.tenant_id = c.tenant_id AND k.customer_id = c.id
      LEFT JOIN services s ON s.tenant_id = c.tenant_id AND s.id = k.last_service_id
      WHERE c.tenant_id = ?1) x) y)`

export function statusConfig(tenant: Tenant, now: Date): string {
  const r = tenant.settings.retention
  return JSON.stringify({
    now: now.toISOString(),
    openSince: new Date(now.getTime() - UNRESOLVED_WINDOW_DAYS * DAY_MS).toISOString(),
    minGaps: r.personalMinGaps,
    defaultDays: r.defaultIntervalDays,
    leadDays: r.leadDays,
    inactiveDays: r.inactiveAfterDays,
    inactiveTimes: r.inactiveMultiplier,
  })
}

export interface SnapshotRow {
  id: string
  first_name: string
  last_name: string
  email: string | null
  phone: string | null
  language: Language | null
  preferred_staff_id: string | null
  created_at: string
  visit_count: number
  first_visit_at: string | null
  last_visit_at: string | null
  last_service_id: string | null
  gap_count: number
  next_booking_at: string | null
  now: string
  min_gaps: number
  service_days: number | null
  interval_days: number | null
  due_at: string | null
  inactive_at: string | null
  status: RetentionStatus
  tags?: string
}
/** Add to the select list of a query over `x` where the tags are shown. */
export const TAGS = `(SELECT json_group_array(tag) FROM (SELECT g.tag FROM customer_tags g WHERE g.tenant_id = ?1 AND g.customer_id = x.id ORDER BY g.tag)) AS tags`

const retentionOf = (r: SnapshotRow): RetentionResult => {
  const personal = r.gap_count >= r.min_gaps
  return {
    status: r.status,
    visitCount: r.visit_count,
    firstVisitAt: r.first_visit_at,
    lastVisitAt: r.last_visit_at,
    nextBookingAt: r.next_booking_at,
    dueAt: r.due_at,
    inactiveAt: r.inactive_at,
    daysSinceLastVisit: r.last_visit_at ? Math.floor((Date.parse(r.now) - Date.parse(r.last_visit_at)) / DAY_MS) : null,
    interval: r.last_visit_at
      ? { days: r.interval_days!, basis: personal ? 'personal' : r.service_days ? 'service' : 'default', samples: personal ? Math.min(r.gap_count, MAX_GAPS) : r.gap_count, serviceId: r.last_service_id }
      : null,
  }
}

export const toSnapshot = (r: SnapshotRow): CustomerSnapshot => ({
  id: r.id,
  firstName: r.first_name,
  lastName: r.last_name,
  email: r.email,
  phone: r.phone,
  language: r.language,
  preferredStaffId: r.preferred_staff_id,
  createdAt: r.created_at,
  tags: r.tags ? (JSON.parse(r.tags) as string[]) : [],
  retention: retentionOf(r),
})

/** Runs queries over CUSTOMERS on fresh numbers. Each query gets ?1 and ?2; its own values start at ?3. */
export async function queryCustomers(env: Env, tenant: Tenant, now: Date, queries: [sql: string, ...values: unknown[]][], ids?: string[]): Promise<Record<string, unknown>[][]> {
  const config = statusConfig(tenant, now)
  const results = await env.DB.batch<Record<string, unknown>>([
    refreshStats(env, tenant.id, now, ids),
    ...queries.map(([sql, ...values]) => env.DB.prepare(sql).bind(tenant.id, config, ...values)),
  ])
  return results.slice(1).map((r) => r.results)
}

/** These customers, or everyone, sorted by name. */
export async function loadSnapshots(env: Env, tenant: Tenant, now: Date, ids?: string[]): Promise<CustomerSnapshot[]> {
  const [rows] = await queryCustomers(
    env,
    tenant,
    now,
    [[`SELECT x.*, ${TAGS} FROM ${CUSTOMERS} x ${ids ? 'WHERE x.id IN (SELECT value FROM json_each(?3))' : ''} ORDER BY x.first_name COLLATE NOCASE, x.last_name COLLATE NOCASE, x.id`, ...(ids ? [JSON.stringify(ids)] : [])]],
    ids,
  )
  return (rows as unknown as SnapshotRow[]).map(toSnapshot)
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
