import { Hono } from 'hono'
import { CHANNELS, DAY_MS } from '../../shared/constants'
import { isActionable } from '../../shared/domain/schedule'
import { matchesSegment } from '../../shared/domain/segments'
import { segmentSchema } from '../../shared/schemas'
import type { AppContext } from '../env'
import { allow, requireModule } from '../lib/auth'
import { newId } from '../lib/crypto'
import { notFound } from '../lib/errors'
import { readBody } from '../lib/util'
import { loadCustomersFor } from '../services/audience'
import { loadFreshness, loadSnapshots } from '../services/snapshots'

export const growth = new Hono<AppContext>()
growth.use(requireModule('growth'), allow('growth.read'))

const PERIOD_DAYS = 30
const WEEKS = 12

growth.get('/overview', async (c) => {
  const t = c.get('tenant')
  const now = new Date()
  const ago = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString()
  // Includes visits of erased customers: they really took place.
  const [weeks, totals, checkins, unresolved, feedback, setup] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT CAST((julianday(?2) - julianday(start_at)) / 7 AS INTEGER) AS weeksAgo, COUNT(*) AS visits
       FROM appointments WHERE tenant_id = ?1 AND status = 'completed' AND start_at <= ?2 AND start_at > ?3 GROUP BY weeksAgo`,
    ).bind(t.id, now.toISOString(), ago(WEEKS * 7)),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(start_at > ?2), 0) AS current, COALESCE(SUM(start_at <= ?2), 0) AS previous FROM appointments
       WHERE tenant_id = ?1 AND status = 'completed' AND start_at <= ?3 AND start_at > ?4`,
    ).bind(t.id, ago(PERIOD_DAYS), now.toISOString(), ago(PERIOD_DAYS * 2)),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM checkins WHERE tenant_id = ? AND status = 'pending'`).bind(t.id),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM appointments WHERE tenant_id = ? AND status = 'booked' AND start_at < ? AND start_at > ?`).bind(t.id, now.toISOString(), ago(14)),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM feedback WHERE tenant_id = ? AND rating <= 3 AND handled_at IS NULL`).bind(t.id),
    c.env.DB.prepare(
      `SELECT EXISTS (SELECT 1 FROM appointments WHERE tenant_id = ?1 AND status = 'completed') AS visits,
         EXISTS (SELECT 1 FROM consents WHERE tenant_id = ?1 AND purpose = 'marketing' AND status = 'granted') AS consent,
         EXISTS (SELECT 1 FROM care_rules WHERE tenant_id = ?1 AND enabled = 1) AS care,
         EXISTS (SELECT 1 FROM campaigns WHERE tenant_id = ?1 AND approved_at IS NOT NULL) AS campaign,
         EXISTS (SELECT 1 FROM loyalty_programs WHERE tenant_id = ?1 AND active = 1) AS loyalty`,
    ).bind(t.id),
  ])
  const n = (r: D1Result | undefined) => (r!.results[0] as { n: number }).n
  const visits = totals!.results[0] as { current: number; previous: number }
  const byWeek = new Map((weeks!.results as { weeksAgo: number; visits: number }[]).map((w) => [w.weeksAgo, w.visits]))

  const snapshots = await loadSnapshots(c.env, t, now)
  const { results: periodVisits } = await c.env.DB.prepare(
    `SELECT customer_id AS id, SUM(start_at > ?2) AS current, SUM(start_at <= ?2) AS previous FROM appointments
     WHERE tenant_id = ?1 AND customer_id IS NOT NULL AND status = 'completed' AND start_at <= ?3 AND start_at > ?4 GROUP BY customer_id`,
  )
    .bind(t.id, ago(PERIOD_DAYS), now.toISOString(), ago(PERIOD_DAYS * 2))
    .all<{ id: string; current: number; previous: number }>()
  const first = new Map(snapshots.map((s) => [s.id, s.retention.firstVisitAt]))
  const stats = { newCustomers: 0, newCustomersPrevious: 0, returningCustomers: 0, returningCustomersPrevious: 0 }
  for (const v of periodVisits) {
    const f = first.get(v.id)
    if (!f) continue
    if (v.current > 0) stats[f > ago(PERIOD_DAYS) ? 'newCustomers' : 'returningCustomers']++
    if (v.previous > 0) stats[f > ago(PERIOD_DAYS * 2) ? 'newCustomersPrevious' : 'returningCustomersPrevious']++
  }
  const by = (status: string) => snapshots.filter((s) => s.retention.status === status).length

  return c.json({
    generatedAt: now.toISOString(),
    periodDays: PERIOD_DAYS,
    freshness: await loadFreshness(c.env, t, now),
    totalCustomers: snapshots.length,
    ...stats,
    completedVisits: visits.current,
    completedVisitsPrevious: visits.previous,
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
    /** What a new business still has to set up, so the first page can lead the way. */
    setup: { ...Object.fromEntries(Object.entries(setup!.results[0] as Record<string, number>).map(([k, v]) => [k, v === 1])), booking: t.settings.contact.bookingUrl !== '' },
    todo: { pendingCheckins: n(checkins), unresolvedBookings: n(unresolved), openComplaints: n(feedback) },
  })
})

/** Who to contact and why. `actionable` turns false when the underlying data is too old to rely on. */
growth.get('/recommendations', async (c) => {
  const t = c.get('tenant')
  const now = new Date()
  const freshness = await loadFreshness(c.env, t, now)
  const snapshots = (await loadSnapshots(c.env, t, now)).filter((s) => s.retention.status === 'due' || s.retention.status === 'inactive')
  const { results: consents } = await c.env.DB.prepare(`SELECT customer_id, channel FROM consents WHERE tenant_id = ? AND purpose = 'marketing' AND status = 'granted'`)
    .bind(t.id)
    .all<{ customer_id: string; channel: string }>()
  const channelsBy = Map.groupBy(consents, (x) => x.customer_id)
  const items = snapshots
    .map((s) => {
      const channels = CHANNELS.filter((ch) => channelsBy.get(s.id)?.some((x) => x.channel === ch) && (ch === 'email' ? s.email : s.phone))
      return {
        customer: { id: s.id, firstName: s.firstName, lastName: s.lastName },
        retention: s.retention,
        channels,
        action: channels.length === 0 ? 'ask_consent' : s.retention.status === 'due' ? 'rebook' : 'win_back',
      }
    })
    // Due customers first, most overdue at the top.
    .sort((a, b) => a.retention.status.localeCompare(b.retention.status) || a.retention.dueAt!.localeCompare(b.retention.dueAt!))
  return c.json({ freshness, actionable: isActionable(freshness), total: items.length, items: items.slice(0, 200) })
})

// --- Saved segments ---

growth.get('/segments', async (c) => {
  const t = c.get('tenant')
  const now = new Date()
  const { results } = await c.env.DB.prepare('SELECT id, name, rules FROM segments WHERE tenant_id = ? ORDER BY name').bind(t.id).all<{ id: string; name: string; rules: string }>()
  const segments = results.map((r) => ({ ...r, rules: segmentSchema.shape.rules.parse(JSON.parse(r.rules)) }))
  const snapshots = results.length ? await loadCustomersFor(c.env, t, segments.map((s) => s.rules), now) : []
  return c.json({
    segments: segments.map(({ rules, ...r }) => {
      return { id: r.id, name: r.name, rules, count: snapshots.filter((s) => matchesSegment(s, rules, now)).length }
    }),
  })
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
