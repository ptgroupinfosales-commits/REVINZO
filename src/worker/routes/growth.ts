import { Hono } from 'hono'
import { CHANNELS, DAY_MS } from '../../shared/constants'
import { isActionable } from '../../shared/domain/schedule'
import { segmentSchema } from '../../shared/schemas'
import type { AppContext } from '../env'
import { allow, requireModule } from '../lib/auth'
import { newId } from '../lib/crypto'
import { notFound } from '../lib/errors'
import { readBody } from '../lib/util'
import { takesRequests } from '../services/booking-requests'
import { remembered } from '../services/answers'
import { matches, segmentValues, settleFor } from '../services/audience'
import { CUSTOMERS, loadFreshness, queryCustomers, toSnapshot, type SnapshotRow } from '../services/snapshots'

export const growth = new Hono<AppContext>()
growth.use(requireModule('growth'), allow('growth.read'))

const PERIOD_DAYS = 30
const WEEKS = 12
const SHOWN = 200
/** How old a count of a large business may be after a change. */
const LATE_MS = 5 * 60_000

growth.get('/overview', async (c) => {
  const t = c.get('tenant')
  const now = new Date()
  const ago = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString()
  const { value: counted, at } = await remembered(c.env, t, 'overview', now, { lateMs: LATE_MS }, async () => {
    // Includes visits of erased customers: they really took place.
    const [statuses, periods, weeks, totals] = (await queryCustomers(c.env, t, now, [
      [`SELECT status, COUNT(*) AS n FROM ${CUSTOMERS} x GROUP BY status`],
      [
        `SELECT COALESCE(SUM(p.current > 0 AND k.first_visit_at > ?3), 0) AS newCustomers, COALESCE(SUM(p.current > 0 AND k.first_visit_at <= ?3), 0) AS returningCustomers,
           COALESCE(SUM(p.previous > 0 AND k.first_visit_at > ?4), 0) AS newCustomersPrevious, COALESCE(SUM(p.previous > 0 AND k.first_visit_at <= ?4), 0) AS returningCustomersPrevious
         FROM (SELECT customer_id, SUM(start_at > ?3) AS current, SUM(start_at <= ?3) AS previous FROM appointments
               WHERE tenant_id = ?1 AND customer_id IS NOT NULL AND status = 'completed' AND start_at <= ?2 ->> '$.now' AND start_at > ?4 GROUP BY customer_id) p
         JOIN customer_stats k ON k.tenant_id = ?1 AND k.customer_id = p.customer_id`,
        ago(PERIOD_DAYS),
        ago(PERIOD_DAYS * 2),
      ],
      [
        `SELECT CAST((julianday(?2 ->> '$.now') - julianday(start_at)) / 7 AS INTEGER) AS weeksAgo, COUNT(*) AS visits
         FROM appointments WHERE tenant_id = ?1 AND status = 'completed' AND start_at <= ?2 ->> '$.now' AND start_at > ?3 GROUP BY weeksAgo`,
        ago(WEEKS * 7),
      ],
      [
        `SELECT COALESCE(SUM(start_at > ?3), 0) AS current, COALESCE(SUM(start_at <= ?3), 0) AS previous FROM appointments
         WHERE tenant_id = ?1 AND status = 'completed' AND start_at <= ?2 ->> '$.now' AND start_at > ?4`,
        ago(PERIOD_DAYS),
        ago(PERIOD_DAYS * 2),
      ],
    ])) as [{ status: string; n: number }[], Record<string, number>[], { weeksAgo: number; visits: number }[], { current: number; previous: number }[]]
    const by = (status: string) => statuses.find((s) => s.status === status)?.n ?? 0
    const byWeek = new Map(weeks.map((w) => [w.weeksAgo, w.visits]))
    return {
      totalCustomers: statuses.reduce((sum, s) => sum + s.n, 0),
      ...periods[0],
      completedVisits: totals[0]!.current,
      completedVisitsPrevious: totals[0]!.previous,
      due: by('due'),
      inactive: by('inactive'),
      booked: by('booked'),
      active: by('active'),
      unresolved: by('unresolved'),
      noVisits: by('no_visits'),
      weeks: Array.from({ length: WEEKS }, (_, i) => {
        const weeksAgo = WEEKS - 1 - i
        return { from: ago((weeksAgo + 1) * 7), to: ago(weeksAgo * 7), visits: byWeek.get(weeksAgo) ?? 0 }
      }),
    }
  })
  // What people act on right now is always counted anew. These read a few rows only.
  const [checkins, unresolved, feedback, requests, setup] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM checkins WHERE tenant_id = ? AND status = 'pending'`).bind(t.id),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM appointments WHERE tenant_id = ? AND status = 'booked' AND start_at < ? AND start_at > ?`).bind(t.id, now.toISOString(), ago(14)),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM feedback WHERE tenant_id = ? AND rating <= 3 AND handled_at IS NULL`).bind(t.id),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM booking_requests WHERE tenant_id = ? AND status = 'open'`).bind(t.id),
    c.env.DB.prepare(
      `SELECT EXISTS (SELECT 1 FROM appointments WHERE tenant_id = ?1 AND status = 'completed') AS visits,
         EXISTS (SELECT 1 FROM consents WHERE tenant_id = ?1 AND purpose = 'marketing' AND status = 'granted') AS consent,
         EXISTS (SELECT 1 FROM care_rules WHERE tenant_id = ?1 AND enabled = 1) AS care,
         EXISTS (SELECT 1 FROM campaigns WHERE tenant_id = ?1 AND approved_at IS NOT NULL) AS campaign,
         EXISTS (SELECT 1 FROM loyalty_programs WHERE tenant_id = ?1 AND active = 1) AS loyalty`,
    ).bind(t.id),
  ])
  const n = (r: D1Result | undefined) => (r!.results[0] as { n: number }).n

  return c.json({
    generatedAt: at,
    periodDays: PERIOD_DAYS,
    freshness: await loadFreshness(c.env, t, now),
    ...counted,
    /** What a new business still has to set up, so the first page can lead the way. */
    setup: { ...Object.fromEntries(Object.entries(setup!.results[0] as Record<string, number>).map(([k, v]) => [k, v === 1])), booking: t.settings.contact.bookingUrl !== '' || takesRequests(t, c.get('modules')), security: c.get('user').twoStep },
    todo: { pendingCheckins: n(checkins), unresolvedBookings: n(unresolved), openComplaints: n(feedback), bookingRequests: n(requests) },
  })
})

/** Who to contact and why. `actionable` turns false when the underlying data is too old to rely on. */
growth.get('/recommendations', async (c) => {
  const t = c.get('tenant')
  const now = new Date()
  const freshness = await loadFreshness(c.env, t, now)
  const lapsed = `FROM ${CUSTOMERS} x WHERE x.status IN ('due','inactive')`
  // Due customers first, most overdue at the top.
  const order = 'ORDER BY x.status, x.due_at, x.id'
  const { value: found, at } = await remembered(c.env, t, 'recommendations', now, { lateMs: LATE_MS }, async () => {
    const [ids, total] = await queryCustomers(c.env, t, now, [
      [`SELECT x.id ${lapsed} ${order} LIMIT ${SHOWN}`],
      [`SELECT COUNT(*) AS n ${lapsed}`],
    ])
    return { ids: ids!.map((r) => r.id as string), total: total![0]!.n as number }
  })
  // Status, name and consent of the people shown are always read anew, so nobody who just booked or withdrew is listed.
  const [rows] = await queryCustomers(c.env, t, now, [
    [
      `SELECT x.*, (SELECT json_group_array(n.channel) FROM consents n WHERE n.tenant_id = ?1 AND n.customer_id = x.id AND n.purpose = 'marketing' AND n.status = 'granted') AS consented
       ${lapsed} AND x.id IN (SELECT value FROM json_each(?3)) ${order}`,
      JSON.stringify(found.ids),
    ],
  ], found.ids)
  const items = (rows as unknown as (SnapshotRow & { consented: string })[]).map((r) => {
    const s = toSnapshot(r)
    const consented = JSON.parse(r.consented) as string[]
    const channels = CHANNELS.filter((ch) => consented.includes(ch) && (ch === 'email' ? s.email : s.phone))
    return {
      customer: { id: s.id, firstName: s.firstName, lastName: s.lastName },
      retention: s.retention,
      channels,
      action: channels.length === 0 ? 'ask_consent' : s.retention.status === 'due' ? 'rebook' : 'win_back',
    }
  })
  return c.json({ freshness, actionable: isActionable(freshness), total: found.total, countedAt: at, items })
})

// --- Saved segments ---

growth.get('/segments', async (c) => {
  const t = c.get('tenant')
  const now = new Date()
  const { results } = await c.env.DB.prepare('SELECT id, name, rules FROM segments WHERE tenant_id = ? ORDER BY name').bind(t.id).all<{ id: string; name: string; rules: string }>()
  const segments = results.map((r) => ({ ...r, rules: segmentSchema.shape.rules.parse(JSON.parse(r.rules)) }))
  if (segments.length === 0) return c.json({ segments })
  const all = segments.map((s) => s.rules)
  await settleFor(c.env, t.id, all)
  // One pass over the customers, however many groups there are.
  const [counts] = await queryCustomers(c.env, t, now, [[`SELECT ${all.map((r, i) => `COUNT(*) FILTER (WHERE ${matches(r, i)}) AS n${i}`).join(', ')} FROM ${CUSTOMERS} x`, segmentValues(all, now)]])
  return c.json({ segments: segments.map((s, i) => ({ ...s, count: counts![0]![`n${i}`] })) })
})

growth.post('/segments', allow('campaigns.write'), async (c) => {
  const s = await readBody(c, segmentSchema)
  const id = newId()
  await c.env.DB.prepare('INSERT INTO segments (id, tenant_id, name, rules, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, c.get('tenant').id, s.name, JSON.stringify(s.rules), new Date().toISOString()).run()
  return c.json({ id }, 201)
})

growth.delete('/segments/:id', allow('campaigns.write'), async (c) => {
  const r = await c.env.DB.prepare('DELETE FROM segments WHERE tenant_id = ? AND id = ?').bind(c.get('tenant').id, c.req.param('id')).run()
  if (r.meta.changes === 0) throw notFound()
  return c.json({ ok: true })
})
