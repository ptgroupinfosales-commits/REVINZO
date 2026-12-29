import { Hono } from 'hono'
import { DAY_MS } from '../../shared/constants'
import type { AppContext } from '../env'
import { allow, requireModule } from '../lib/auth'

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
  // Each visit with the next one of the same person.
  const visits = `WITH v AS (
    SELECT customer_id, service_id, staff_id, start_at, strftime('%Y-%m', start_at, ?2) AS month,
      ROW_NUMBER() OVER w AS nr, julianday(LEAD(start_at) OVER w) - julianday(start_at) AS gap
    FROM appointments WHERE tenant_id = ?1 AND status = 'completed' AND customer_id IS NOT NULL
    WINDOW w AS (PARTITION BY customer_id ORDER BY start_at, id))`
  const group = (column: 'service_id' | 'staff_id', table: 'services' | 'staff_members') =>
    c.env.DB.prepare(
      `${visits} SELECT x.name, COUNT(*) AS visits, COUNT(DISTINCT v.customer_id) AS customers, COALESCE(SUM(v.start_at <= ?3), 0) AS counted, COALESCE(SUM(v.start_at <= ?3 AND v.gap <= ${RETURN_DAYS}), 0) AS returned
       FROM v JOIN ${table} x ON x.tenant_id = ?1 AND x.id = v.${column} WHERE v.start_at > ?4 GROUP BY x.id ORDER BY visits DESC, x.name LIMIT 30`,
    ).bind(t.id, shift, mature, yearAgo)
  const [byMonth, services, staff, messages] = await c.env.DB.batch([
    c.env.DB.prepare(
      `${visits} SELECT month, COUNT(*) AS visits, COUNT(DISTINCT customer_id) AS customers, SUM(nr = 1) AS newCustomers,
         SUM(nr = 1 AND start_at <= ?3) AS counted, SUM(nr = 1 AND start_at <= ?3 AND gap <= ${RETURN_DAYS}) AS returned
       FROM v WHERE month >= ?4 GROUP BY month`,
    ).bind(t.id, shift, mature, months[0]),
    group('service_id', 'services'),
    group('staff_id', 'staff_members'),
    c.env.DB.prepare(
      `SELECT m.kind, COUNT(*) AS sent, SUM(EXISTS (SELECT 1 FROM appointments a WHERE a.tenant_id = m.tenant_id AND a.customer_id = m.customer_id AND a.status = 'completed'
           AND a.start_at > m.dispatched_at AND julianday(a.start_at) <= julianday(m.dispatched_at) + 30)) AS visited
       FROM messages m WHERE m.tenant_id = ? AND m.status = 'sent' AND m.dispatched_at > ? GROUP BY m.kind ORDER BY sent DESC`,
    ).bind(t.id, mature),
  ])
  const found = new Map((byMonth!.results as { month: string; visits: number; customers: number; newCustomers: number; counted: number; returned: number }[]).map((m) => [m.month, m]))
  const list = months.map((month) => found.get(month) ?? { month, visits: 0, customers: 0, newCustomers: 0, counted: 0, returned: 0 })
  return c.json({
    returnDays: RETURN_DAYS,
    messageDays: 30,
    months: list,
    firstVisits: { counted: list.reduce((n, m) => n + m.counted, 0), returned: list.reduce((n, m) => n + m.returned, 0) },
    services: services!.results,
    staff: staff!.results,
    messages: messages!.results,
  })
})
