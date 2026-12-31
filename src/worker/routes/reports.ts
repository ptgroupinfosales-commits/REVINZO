import { Hono } from 'hono'
import { DAY_MS } from '../../shared/constants'
import type { AppContext } from '../env'
import { allow, requireModule } from '../lib/auth'
import { remembered } from '../services/answers'
import { refreshStats } from '../services/snapshots'

export const reports = new Hono<AppContext>()
reports.use(requireModule('analytics'), allow('growth.read'))

/** Long enough for a nail or hair rhythm, short enough to see the effect of a change this season. */
const RETURN_DAYS = 90
const MONTHS = 12

/** Minutes between UTC and the clock of the business right now. A change of the clock moves a month border by an hour, which no visit notices. */
function offsetMinutes(now: Date, timeZone: string): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(now).map((p) => [p.type, p.value]))
  return Math.round((Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`) - now.getTime()) / 60_000)
}

/** Counted from recorded visits only. Shares leave out visits that are too recent to have a next one. */
reports.get('/', async (c) => {
  const t = c.get('tenant')
  const now = new Date()
  const shift = `${offsetMinutes(now, t.timezone)} minutes`
  const local = new Date(now.getTime() + offsetMinutes(now, t.timezone) * 60_000)
  const months = Array.from({ length: MONTHS }, (_, i) => new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - (MONTHS - 1 - i), 1)).toISOString().slice(0, 7))
  const mature = new Date(now.getTime() - RETURN_DAYS * DAY_MS).toISOString()
  const yearAgo = new Date(now.getTime() - 365 * DAY_MS).toISOString()
  const { value, at } = await remembered(c.env, t, 'reports', now, { basis: months[0], lateMs: 30 * 60_000 }, async () => {
    // Each visit of the last year with the next one of the same person, read once for all three tables.
    const from = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - MONTHS, 1) - DAY_MS).toISOString()
    const group = (part: string, column: string) => `SELECT '${part}' AS part, ${column} AS key, COUNT(*) AS visits, COUNT(DISTINCT customer_id) AS customers, 0 AS newCustomers,
        SUM(start_at <= ?3) AS counted, SUM(start_at <= ?3 AND gap <= ${RETURN_DAYS}) AS returned FROM v WHERE start_at > ?4 AND ${column} IS NOT NULL GROUP BY ${column}`
    const [, visits, names, messages] = await c.env.DB.batch([
      refreshStats(c.env, t.id, now),
      c.env.DB.prepare(
        `WITH v AS MATERIALIZED (
           SELECT a.customer_id, a.service_id, a.staff_id, a.start_at, strftime('%Y-%m', a.start_at, ?2) AS month, a.start_at = k.first_visit_at AND ROW_NUMBER() OVER w = 1 AS first,
             julianday(LEAD(a.start_at) OVER w) - julianday(a.start_at) AS gap
           FROM appointments a JOIN customer_stats k ON k.tenant_id = a.tenant_id AND k.customer_id = a.customer_id
           WHERE a.tenant_id = ?1 AND a.status = 'completed' AND a.start_at > ?6 AND a.customer_id IS NOT NULL WINDOW w AS (PARTITION BY a.customer_id ORDER BY a.start_at, a.id))
         SELECT 'month' AS part, month AS key, COUNT(*) AS visits, COUNT(DISTINCT customer_id) AS customers, SUM(first) AS newCustomers,
           SUM(first AND start_at <= ?3) AS counted, SUM(first AND start_at <= ?3 AND gap <= ${RETURN_DAYS}) AS returned FROM v WHERE month >= ?5 GROUP BY month
         UNION ALL ${group('service', 'service_id')} UNION ALL ${group('staff', 'staff_id')}`,
      ).bind(t.id, shift, mature, yearAgo, months[0], from),
      c.env.DB.prepare('SELECT id, name FROM services WHERE tenant_id = ?1 UNION ALL SELECT id, name FROM staff_members WHERE tenant_id = ?1').bind(t.id),
      c.env.DB.prepare(
        `SELECT m.kind, COUNT(*) AS sent, SUM(EXISTS (SELECT 1 FROM appointments a WHERE a.tenant_id = m.tenant_id AND a.customer_id = m.customer_id AND a.status = 'completed'
             AND a.start_at > m.dispatched_at AND julianday(a.start_at) <= julianday(m.dispatched_at) + 30)) AS visited
         FROM messages m WHERE m.tenant_id = ? AND m.status = 'sent' AND m.dispatched_at > ? GROUP BY m.kind ORDER BY sent DESC`,
      ).bind(t.id, mature),
    ])
    interface Counted { month: string; visits: number; customers: number; newCustomers: number; counted: number; returned: number }
    const rows = visits!.results as (Counted & { part: string; key: string })[]
    const nameOf = new Map((names!.results as { id: string; name: string }[]).map((n) => [n.id, n.name]))
    const found = new Map(rows.filter((r) => r.part === 'month').map((r) => [r.key, { month: r.key, visits: r.visits, customers: r.customers, newCustomers: r.newCustomers, counted: r.counted, returned: r.returned }]))
    const table = (part: string) =>
      rows
        .filter((r) => r.part === part)
        .map((r) => ({ name: nameOf.get(r.key) ?? '', visits: r.visits, customers: r.customers, counted: r.counted, returned: r.returned }))
        .sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name))
        .slice(0, 30)
    const list = months.map((month) => found.get(month) ?? { month, visits: 0, customers: 0, newCustomers: 0, counted: 0, returned: 0 })
    return {
      returnDays: RETURN_DAYS,
      messageDays: 30,
      months: list,
      firstVisits: { counted: list.reduce((n, m) => n + m.counted, 0), returned: list.reduce((n, m) => n + m.returned, 0) },
      services: table('service'),
      staff: table('staff'),
      messages: messages!.results,
    }
  })
  return c.json({ ...value, countedAt: at })
})
