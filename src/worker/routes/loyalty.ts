import { Hono } from 'hono'
import { loyaltyAdjustSchema, loyaltyProgramSchema, redeemSchema, rewardSchema } from '../../shared/schemas'
import type { AppContext } from '../env'
import { auditStatement } from '../lib/audit'
import { allow, requireModule } from '../lib/auth'
import { newId } from '../lib/crypto'
import { ApiError, notFound } from '../lib/errors'
import { readBody } from '../lib/util'
import { getCustomer } from '../services/customers'
import { balanceOf, cardUrl, expiryOf, loadProgram, referralUrl, settleStatements } from '../services/loyalty'

export const loyalty = new Hono<AppContext>()
loyalty.use(requireModule('loyalty'))

const REWARDS = 'SELECT id, name, points, active FROM loyalty_rewards WHERE tenant_id = ? ORDER BY active DESC, points, name'
const rewardView = (rows: unknown[]) => (rows as { id: string; name: string; points: number; active: number }[]).map((r) => ({ ...r, active: r.active === 1 }))

loyalty.get('/', allow('loyalty.read'), async (c) => {
  const t = c.get('tenant').id
  const results = await c.env.DB.batch([
    ...settleStatements(c.env, t, null),
    c.env.DB.prepare(REWARDS).bind(t),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(points) FILTER (WHERE points > 0 AND kind IN ('visit','referral')), 0) AS earned, COALESCE(-SUM(points) FILTER (WHERE kind = 'redeemed'), 0) AS redeemed,
         COUNT(*) FILTER (WHERE kind = 'redeemed') AS rewards, COUNT(DISTINCT customer_id) AS members, COALESCE(SUM(points), 0) AS open FROM loyalty_entries WHERE tenant_id = ?`,
    ).bind(t),
    c.env.DB.prepare(
      `SELECT c.id, trim(c.first_name || ' ' || c.last_name) AS name, SUM(e.points) AS points FROM loyalty_entries e JOIN customers c ON c.tenant_id = e.tenant_id AND c.id = e.customer_id
       WHERE e.tenant_id = ? GROUP BY c.id HAVING SUM(e.points) > 0 ORDER BY points DESC, name LIMIT 20`,
    ).bind(t),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS invited, COUNT(DISTINCT referrer_id) AS referrers, COALESCE(SUM(EXISTS (SELECT 1 FROM appointments a WHERE a.tenant_id = r.tenant_id AND a.customer_id = r.customer_id AND a.status = 'completed')), 0) AS visited
       FROM referrals r WHERE r.tenant_id = ?`,
    ).bind(t),
  ])
  const [rewards, totals, top, referrals] = results.slice(-4)
  return c.json({ program: await loadProgram(c.env, t), rewards: rewardView(rewards!.results), totals: totals!.results[0], top: top!.results, referrals: referrals!.results[0] })
})

/** Switching on starts now: earlier visits earn nothing, and neither do visits while it was off. */
loyalty.put('/program', allow('settings.write'), async (c) => {
  const b = await readBody(c, loyaltyProgramSchema)
  const t = c.get('tenant').id
  const at = new Date().toISOString()
  await c.env.DB.batch([
    // Visits until now still count with the old number of points.
    ...settleStatements(c.env, t, null),
    c.env.DB.prepare(
      `INSERT INTO loyalty_programs (tenant_id, active, points_per_visit, referral_points, started_at, updated_at, expire_months, expire_since) VALUES (?1, ?2, ?3, ?4, CASE WHEN ?2 = 1 THEN ?5 END, ?5, ?6, ?5)
       ON CONFLICT (tenant_id) DO UPDATE SET points_per_visit = ?3, referral_points = ?4, updated_at = ?5, active = ?2, expire_months = ?6,
         expire_since = CASE WHEN loyalty_programs.expire_months IS NOT ?6 THEN ?5 ELSE loyalty_programs.expire_since END,
         started_at = CASE WHEN loyalty_programs.active = 0 AND ?2 = 1 THEN ?5 ELSE loyalty_programs.started_at END`,
    ).bind(t, b.active ? 1 : 0, b.pointsPerVisit, b.referralPoints, at, b.expireMonths || null),
    auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'loyalty.updated', metadata: { active: b.active } }),
  ])
  return c.json({ ok: true })
})

loyalty.post('/rewards', allow('settings.write'), async (c) => {
  const b = await readBody(c, rewardSchema)
  const id = newId()
  await c.env.DB.prepare('INSERT INTO loyalty_rewards (id, tenant_id, name, points, active, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, c.get('tenant').id, b.name, b.points, b.active ? 1 : 0, new Date().toISOString()).run()
  return c.json({ id }, 201)
})

loyalty.put('/rewards/:id', allow('settings.write'), async (c) => {
  const b = await readBody(c, rewardSchema)
  const r = await c.env.DB.prepare('UPDATE loyalty_rewards SET name = ?, points = ?, active = ? WHERE tenant_id = ? AND id = ?').bind(b.name, b.points, b.active ? 1 : 0, c.get('tenant').id, c.req.param('id')).run()
  if (r.meta.changes === 0) throw notFound()
  return c.json({ ok: true })
})

/** What the desk needs: the balance, what it is good for, and the links for the customer. */
loyalty.get('/customers/:id', allow('customers.read'), async (c) => {
  const t = c.get('tenant')
  const { id } = await getCustomer(c.env, t.id, c.req.param('id'))
  const program = await loadProgram(c.env, t.id)
  const balance = await balanceOf(c.env, t.id, id)
  const [entries, rewards, invited] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT id, COALESCE(variant, kind) AS kind, points, note, created_at AS createdAt FROM loyalty_entries WHERE tenant_id = ? AND customer_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 30').bind(t.id, id),
    c.env.DB.prepare(REWARDS).bind(t.id),
    c.env.DB.prepare('SELECT COUNT(*) AS n FROM referrals WHERE tenant_id = ? AND referrer_id = ?').bind(t.id, id),
  ])
  return c.json({
    active: program.active,
    balance,
    expiresAt: await expiryOf(c.env, t.id, id),
    entries: entries!.results,
    rewards: rewardView(rewards!.results).filter((r) => r.active),
    invited: (invited!.results[0] as { n: number }).n,
    cardUrl: program.active ? await cardUrl(c.env, t, id) : null,
    referralUrl: program.active && program.referralPoints > 0 && c.get('modules').referral ? await referralUrl(c.env, t.id, id) : null,
  })
})

/** For a link that reached the wrong person. Every link given out before stops working. */
loyalty.post('/customers/:id/card/replace', allow('loyalty.adjust'), async (c) => {
  const t = c.get('tenant')
  const { id } = await getCustomer(c.env, t.id, c.req.param('id'))
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE customers SET card_version = card_version + 1 WHERE tenant_id = ? AND id = ?').bind(t.id, id),
    c.env.DB.prepare('UPDATE customer_aliases SET card_version = card_version + 1 WHERE tenant_id = ? AND customer_id = ?').bind(t.id, id),
    auditStatement(c.env.DB, { tenantId: t.id, actorId: c.get('user').id, action: 'loyalty.card_replaced', targetType: 'customer', targetId: id }),
  ])
  return c.json({ cardUrl: await cardUrl(c.env, t, id) })
})

/** The balance is checked in the statement that spends it, so two desks cannot give away the same points. */
loyalty.post('/customers/:id/redeem', allow('loyalty.redeem'), async (c) => {
  const b = await readBody(c, redeemSchema)
  const t = c.get('tenant').id
  const { id } = await getCustomer(c.env, t, c.req.param('id'))
  await balanceOf(c.env, t, id)
  const r = await c.env.DB.prepare(
    `INSERT INTO loyalty_entries (id, tenant_id, customer_id, kind, points, note, actor_user_id, request_id, created_at)
     SELECT ?1, w.tenant_id, ?2, 'redeemed', -w.points, w.name, ?3, ?4, ?5 FROM loyalty_rewards w JOIN loyalty_programs p ON p.tenant_id = w.tenant_id AND p.active = 1
     WHERE w.tenant_id = ?6 AND w.id = ?7 AND w.active = 1 AND (SELECT COALESCE(SUM(points), 0) FROM loyalty_entries WHERE tenant_id = ?6 AND customer_id = ?2) >= w.points
     ON CONFLICT (tenant_id, request_id) DO NOTHING`,
  )
    .bind(newId(), id, c.get('user').id, b.requestId, new Date().toISOString(), t, b.rewardId)
    .run()
  if (r.meta.changes === 0) {
    const before = await c.env.DB.prepare('SELECT 1 FROM loyalty_entries WHERE tenant_id = ? AND request_id = ? AND customer_id = ?').bind(t, b.requestId, id).first()
    if (!before) throw new ApiError(409, 'not_enough_points')
  } else {
    await auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'loyalty.redeemed', targetType: 'customer', targetId: id }).run()
  }
  return c.json({ ok: true })
})

loyalty.post('/customers/:id/adjust', allow('loyalty.adjust'), async (c) => {
  const b = await readBody(c, loyaltyAdjustSchema)
  const t = c.get('tenant').id
  const { id } = await getCustomer(c.env, t, c.req.param('id'))
  if (!(await loadProgram(c.env, t)).active) throw new ApiError(409, 'loyalty_off')
  if ((await balanceOf(c.env, t, id)) + b.points < 0) throw new ApiError(409, 'not_enough_points')
  const r = await c.env.DB.prepare(
    `INSERT INTO loyalty_entries (id, tenant_id, customer_id, kind, points, note, actor_user_id, request_id, created_at) VALUES (?, ?, ?, 'adjusted', ?, ?, ?, ?, ?) ON CONFLICT (tenant_id, request_id) DO NOTHING`,
  )
    .bind(newId(), t, id, b.points, b.note, c.get('user').id, b.requestId, new Date().toISOString())
    .run()
  if (r.meta.changes) await auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'loyalty.adjusted', targetType: 'customer', targetId: id, metadata: { points: b.points } }).run()
  return c.json({ ok: true })
})
