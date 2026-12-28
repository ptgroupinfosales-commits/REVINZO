import { Hono } from 'hono'
import { careRuleSchema } from '../../shared/schemas'
import { CARE_PURPOSE } from '../../shared/constants'
import type { AppContext, Env } from '../env'
import { auditStatement } from '../lib/audit'
import { allow, requireModule } from '../lib/auth'
import { newId } from '../lib/crypto'
import { ApiError, notFound } from '../lib/errors'
import { readBody } from '../lib/util'
import { dueForRebook, type CareRuleRow } from '../services/care'
import { assertInTenant } from '../services/customers'
import { loadSnapshots } from '../services/snapshots'

export const care = new Hono<AppContext>()
care.use(requireModule('care'))

const getRule = async (env: Env, tenantId: string, id: string): Promise<CareRuleRow> => {
  const row = await env.DB.prepare('SELECT * FROM care_rules WHERE tenant_id = ? AND id = ?').bind(tenantId, id).first<CareRuleRow>()
  if (!row) throw notFound()
  return row
}

/** Disabling or changing a rule withdraws what it had queued. */
const cancelQueued = (env: Env, tenantId: string, ruleId: string) =>
  env.DB.prepare(
    `UPDATE messages SET status = 'cancelled', reason = 'rule_disabled', updated_at = ? WHERE tenant_id = ? AND care_rule_id = ? AND status IN ('queued','leased')`,
  ).bind(new Date().toISOString(), tenantId, ruleId)

care.get('/rules', allow('care.read'), async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM care_rules WHERE tenant_id = ? ORDER BY created_at, kind').bind(c.get('tenant').id).all<CareRuleRow>()
  return c.json({
    rules: results.map((r) => ({
      id: r.id,
      kind: r.kind,
      purpose: CARE_PURPOSE[r.kind],
      serviceId: r.service_id,
      channel: r.channel,
      offsetHours: r.offset_hours,
      content: JSON.parse(r.content) as unknown,
      enabled: r.enabled === 1,
    })),
  })
})

care.post('/rules', allow('care.write'), async (c) => {
  const b = await readBody(c, careRuleSchema)
  const t = c.get('tenant').id
  await assertInTenant(c.env, t, 'services', b.serviceId)
  const id = newId()
  const at = new Date().toISOString()
  await c.env.DB.prepare('INSERT INTO care_rules (id, tenant_id, kind, service_id, channel, offset_hours, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, t, b.kind, b.serviceId, b.channel, b.offsetHours, JSON.stringify(b.content), at, at)
    .run()
  return c.json({ id }, 201)
})

/** Any change switches the rule off: approval covers the exact text that was approved. */
care.put('/rules/:id', allow('care.write'), async (c) => {
  const b = await readBody(c, careRuleSchema)
  const t = c.get('tenant').id
  const rule = await getRule(c.env, t, c.req.param('id'))
  await assertInTenant(c.env, t, 'services', b.serviceId)
  await c.env.DB.batch([
    c.env.DB.prepare(
      'UPDATE care_rules SET kind = ?, service_id = ?, channel = ?, offset_hours = ?, content = ?, enabled = 0, enabled_at = NULL, enabled_by = NULL, updated_at = ? WHERE tenant_id = ? AND id = ?',
    ).bind(b.kind, b.serviceId, b.channel, b.offsetHours, JSON.stringify(b.content), new Date().toISOString(), t, rule.id),
    cancelQueued(c.env, t, rule.id),
    auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'care_rule.updated', targetType: 'care_rule', targetId: rule.id }),
  ])
  return c.json({ ok: true })
})

/** Shown before enabling a rebooking reminder, the one rule that can match many people at once. */
care.get('/rules/:id/preview', allow('care.read'), async (c) => {
  const rule = await getRule(c.env, c.get('tenant').id, c.req.param('id'))
  if (rule.kind !== 'rebook_reminder') return c.json({ matchingNow: null })
  return c.json({ matchingNow: dueForRebook(await loadSnapshots(c.env, c.get('tenant'), new Date()), rule.service_id).length })
})

care.post('/rules/:id/enable', allow('care.approve'), async (c) => {
  const t = c.get('tenant').id
  const rule = await getRule(c.env, t, c.req.param('id'))
  const at = new Date().toISOString()
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE care_rules SET enabled = 1, enabled_at = ?, enabled_by = ?, updated_at = ? WHERE tenant_id = ? AND id = ? AND enabled = 0').bind(at, c.get('user').id, at, t, rule.id),
    auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'care_rule.enabled', targetType: 'care_rule', targetId: rule.id, metadata: { kind: rule.kind } }),
  ])
  return c.json({ ok: true })
})

care.post('/rules/:id/disable', allow('care.write'), async (c) => {
  const t = c.get('tenant').id
  const rule = await getRule(c.env, t, c.req.param('id'))
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE care_rules SET enabled = 0, enabled_at = NULL, enabled_by = NULL, updated_at = ? WHERE tenant_id = ? AND id = ?').bind(new Date().toISOString(), t, rule.id),
    cancelQueued(c.env, t, rule.id),
    auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'care_rule.disabled', targetType: 'care_rule', targetId: rule.id, metadata: { kind: rule.kind } }),
  ])
  return c.json({ ok: true })
})

/** A rule that has messaged people stays as part of their history; it can only be switched off. */
care.delete('/rules/:id', allow('care.write'), async (c) => {
  const t = c.get('tenant').id
  const rule = await getRule(c.env, t, c.req.param('id'))
  const r = await c.env.DB.prepare(
    `DELETE FROM care_rules WHERE tenant_id = ?1 AND id = ?2 AND NOT EXISTS (SELECT 1 FROM messages WHERE tenant_id = ?1 AND care_rule_id = ?2)`,
  )
    .bind(t, rule.id)
    .run()
  if (r.meta.changes === 0) throw new ApiError(409, 'rule_in_use')
  return c.json({ ok: true })
})

// --- Private feedback ---

care.get('/feedback', requireModule('feedback'), allow('feedback.manage'), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT f.id, f.rating, f.comment, f.handled_at AS handledAt, f.created_at AS createdAt, f.customer_id AS customerId, trim(c.first_name || ' ' || c.last_name) AS customerName
     FROM feedback f JOIN customers c ON c.tenant_id = f.tenant_id AND c.id = f.customer_id WHERE f.tenant_id = ? ORDER BY f.handled_at IS NOT NULL, f.rating, f.created_at DESC LIMIT 100`,
  )
    .bind(c.get('tenant').id)
    .all()
  return c.json({ feedback: results })
})

care.post('/feedback/:id/handled', allow('feedback.manage'), async (c) => {
  const r = await c.env.DB.prepare('UPDATE feedback SET handled_at = COALESCE(handled_at, ?) WHERE tenant_id = ? AND id = ?').bind(new Date().toISOString(), c.get('tenant').id, c.req.param('id')).run()
  if (r.meta.changes === 0) throw notFound()
  return c.json({ ok: true })
})
