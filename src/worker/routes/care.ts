import { Hono } from 'hono'
import { careRuleSchema, feedbackAnswerSchema, feedbackFollowUpSchema } from '../../shared/schemas'
import { contentSchema, render } from '../../shared/domain/templates'
import { CARE_PURPOSE, CHANNELS, DAY_MS, type Channel } from '../../shared/constants'
import { FEEDBACK_ANSWER } from '../../shared/presets'
import type { AppContext, Env, Tenant } from '../env'
import { auditStatement } from '../lib/audit'
import { allow, requireModule } from '../lib/auth'
import { newId } from '../lib/crypto'
import { ApiError, notFound } from '../lib/errors'
import { readBody } from '../lib/util'
import { birthdaysToday, CARE_COLUMNS, RETURN_STATUS, RETURNING, storedKind, type CareRuleRow } from '../services/care'
import { contactBlock, loadConsentState } from '../services/consent'
import { assertInTenant, getCustomer, type CustomerRow } from '../services/customers'
import { assertLinksWork } from '../services/links'
import { queryCustomers } from '../services/snapshots'

export const care = new Hono<AppContext>()
care.use(requireModule('care'))

const getRule = async (env: Env, tenantId: string, id: string): Promise<CareRuleRow> => {
  const row = await env.DB.prepare(`SELECT ${CARE_COLUMNS} FROM care_rules WHERE tenant_id = ? AND id = ?`).bind(tenantId, id).first<CareRuleRow>()
  if (!row) throw notFound()
  return row
}

/** Disabling or changing a rule withdraws what it had queued. */
const cancelQueued = (env: Env, tenantId: string, ruleId: string) =>
  env.DB.prepare(
    `UPDATE messages SET status = 'cancelled', reason = 'rule_disabled', updated_at = ? WHERE tenant_id = ? AND care_rule_id = ? AND status IN ('queued','leased')`,
  ).bind(new Date().toISOString(), tenantId, ruleId)

care.get('/rules', allow('care.read'), async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT ${CARE_COLUMNS} FROM care_rules WHERE tenant_id = ? ORDER BY created_at, kind`).bind(c.get('tenant').id).all<CareRuleRow>()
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
  const stored = storedKind(b.kind)
  const at = new Date().toISOString()
  await c.env.DB.prepare('INSERT INTO care_rules (id, tenant_id, kind, variant, service_id, channel, offset_hours, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, t, stored.kind, stored.variant, b.serviceId, b.channel, b.offsetHours, JSON.stringify(b.content), at, at)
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
      'UPDATE care_rules SET kind = ?, variant = ?, service_id = ?, channel = ?, offset_hours = ?, content = ?, enabled = 0, enabled_at = NULL, enabled_by = NULL, updated_at = ? WHERE tenant_id = ? AND id = ?',
    ).bind(storedKind(b.kind).kind, storedKind(b.kind).variant, b.serviceId, b.channel, b.offsetHours, JSON.stringify(b.content), new Date().toISOString(), t, rule.id),
    cancelQueued(c.env, t, rule.id),
    auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'care_rule.updated', targetType: 'care_rule', targetId: rule.id }),
  ])
  return c.json({ ok: true })
})

/** Shown before enabling a rule that can match many people at once. */
care.get('/rules/:id/preview', allow('care.read'), async (c) => {
  const rule = await getRule(c.env, c.get('tenant').id, c.req.param('id'))
  const t = c.get('tenant')
  if (rule.kind === 'birthday') {
    const n = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM customers WHERE tenant_id = ? AND birthday IN (SELECT value FROM json_each(?))').bind(t.id, JSON.stringify(birthdaysToday(new Date(), t.timezone).days)).first<number>('n')
    return c.json({ matchingNow: n })
  }
  if (rule.kind !== 'rebook_reminder' && rule.kind !== 'win_back') return c.json({ matchingNow: null })
  const [rows] = await queryCustomers(c.env, t, new Date(), [[`SELECT COUNT(*) AS n ${RETURNING}`, RETURN_STATUS[rule.kind], rule.service_id]])
  return c.json({ matchingNow: rows![0]!.n })
})

care.post('/rules/:id/enable', allow('care.approve'), async (c) => {
  const t = c.get('tenant').id
  const rule = await getRule(c.env, t, c.req.param('id'))
  await assertLinksWork(c.env, c.get('tenant'), c.get('modules'), contentSchema.parse(JSON.parse(rule.content)))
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

/** The people who can follow up, the open cases first, and how the last 90 days were rated. */
care.get('/feedback', requireModule('feedback'), allow('feedback.manage'), async (c) => {
  const t = c.get('tenant').id
  const [list, ratings, team] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT f.id, f.rating, f.comment, f.note, f.handled_at AS handledAt, f.created_at AS createdAt, f.customer_id AS customerId, trim(c.first_name || ' ' || c.last_name) AS customerName, m.user_id AS assignedTo,
         (SELECT json_object('status', x.status, 'reason', x.reason, 'body', x.body, 'channel', x.channel, 'createdAt', x.created_at) FROM messages x
          WHERE x.tenant_id = f.tenant_id AND x.customer_id = f.customer_id AND x.kind = 'feedback_answer' AND x.appointment_id = f.appointment_id ORDER BY x.created_at DESC LIMIT 1) AS answer
       FROM feedback f JOIN customers c ON c.tenant_id = f.tenant_id AND c.id = f.customer_id LEFT JOIN memberships m ON m.tenant_id = f.tenant_id AND m.user_id = f.assigned_to AND m.role <> 'staff'
       WHERE f.tenant_id = ? ORDER BY f.handled_at IS NOT NULL, f.rating, f.created_at DESC LIMIT 100`,
    ).bind(t),
    c.env.DB.prepare('SELECT rating, COUNT(*) AS n FROM feedback WHERE tenant_id = ? AND created_at > ? GROUP BY rating').bind(t, new Date(Date.now() - 90 * DAY_MS).toISOString()),
    c.env.DB.prepare(`SELECT u.id, u.name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ? AND m.role <> 'staff' ORDER BY u.name`).bind(t),
  ])
  const feedback = (list!.results as { answer: string | null }[]).map((f) => ({ ...f, answer: f.answer ? (JSON.parse(f.answer) as unknown) : null }))
  return c.json({ feedback, ratings: ratings!.results, team: team!.results, days: 90 })
})

care.put('/feedback/:id', requireModule('feedback'), allow('feedback.manage'), async (c) => {
  const b = await readBody(c, feedbackFollowUpSchema)
  const t = c.get('tenant').id
  if (b.assignedTo && !(await c.env.DB.prepare(`SELECT 1 FROM memberships WHERE tenant_id = ? AND user_id = ? AND role <> 'staff'`).bind(t, b.assignedTo).first())) {
    throw new ApiError(422, 'validation_failed', [{ path: 'assignedTo', code: 'not_found' }])
  }
  const r = await c.env.DB.prepare('UPDATE feedback SET assigned_to = ?, note = ?, handled_at = CASE WHEN ? = 1 THEN COALESCE(handled_at, ?) END WHERE tenant_id = ? AND id = ?')
    .bind(b.assignedTo, b.note, b.handled ? 1 : 0, new Date().toISOString(), t, c.req.param('id'))
    .run()
  if (r.meta.changes === 0) throw notFound()
  return c.json({ ok: true })
})

interface FeedbackRow {
  id: string
  customer_id: string
  rating: number
}
const getFeedback = async (env: Env, tenantId: string, id: string): Promise<FeedbackRow> => {
  const row = await env.DB.prepare('SELECT id, customer_id, rating FROM feedback WHERE tenant_id = ? AND id = ?').bind(tenantId, id).first<FeedbackRow>()
  if (!row) throw notFound()
  return row
}
/** Someone who told us something gets an answer to exactly that, so it counts as service and not as advertising. */
const blockFor = async (env: Env, tenant: Tenant, customer: CustomerRow, channel: Channel) =>
  contactBlock(env, tenant.id, customer, channel, 'transactional', await loadConsentState(env, tenant.id, channel, [customer.id]), tenant.settings.messaging.transactionalRequiresConsent)

/** How this customer can be reached, and a text to start from in their language. */
care.get('/feedback/:id/answer', requireModule('feedback'), allow('feedback.manage'), async (c) => {
  const t = c.get('tenant')
  const f = await getFeedback(c.env, t.id, c.req.param('id'))
  const customer = await getCustomer(c.env, t.id, f.customer_id)
  const language = customer.language ?? t.defaultLanguage
  const channels = await Promise.all(CHANNELS.map(async (channel) => ({ channel, block: await blockFor(c.env, t, customer, channel) })))
  const draft = render(FEEDBACK_ANSWER[language][f.rating <= 3 ? 'low' : 'high'], { first_name: customer.first_name, business_name: t.name })
  return c.json({ language, channels, draft })
})

/** One answer per feedback. A new one is possible only when the earlier one did not go out. */
care.post('/feedback/:id/answer', requireModule('feedback'), allow('feedback.manage'), async (c) => {
  const b = await readBody(c, feedbackAnswerSchema)
  const t = c.get('tenant')
  const f = await getFeedback(c.env, t.id, c.req.param('id'))
  const customer = await getCustomer(c.env, t.id, f.customer_id)
  if (await blockFor(c.env, t, customer, b.channel)) throw new ApiError(409, 'cannot_contact')
  const now = Date.now()
  const at = new Date(now).toISOString()
  const earlier = `FROM messages x WHERE x.tenant_id = f.tenant_id AND x.customer_id = f.customer_id AND x.kind = 'feedback_answer' AND x.appointment_id = f.appointment_id`
  const r = await c.env.DB.prepare(
    `INSERT INTO messages (id, tenant_id, customer_id, appointment_id, kind, channel, purpose, idempotency_key, subject, body, next_attempt_at, expires_at, created_at, updated_at)
     SELECT ?1, f.tenant_id, f.customer_id, f.appointment_id, 'feedback_answer', ?2, 'transactional', 'feedback:' || f.id || ':' || (SELECT COUNT(*) ${earlier}), ?3, ?4, ?5, ?6, ?5, ?5
     FROM feedback f WHERE f.tenant_id = ?7 AND f.id = ?8 AND NOT EXISTS (SELECT 1 ${earlier} AND x.status NOT IN ('failed','skipped','cancelled'))
     ON CONFLICT DO NOTHING`,
  )
    .bind(newId(), b.channel, render(FEEDBACK_ANSWER[customer.language ?? t.defaultLanguage].subject, { business_name: t.name }), b.text, at, new Date(now + 7 * DAY_MS).toISOString(), t.id, f.id)
    .run()
  if (r.meta.changes === 0) throw new ApiError(409, 'feedback_answered')
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE feedback SET handled_at = COALESCE(handled_at, ?) WHERE tenant_id = ? AND id = ?').bind(at, t.id, f.id),
    auditStatement(c.env.DB, { tenantId: t.id, actorId: c.get('user').id, action: 'feedback.answered', targetType: 'customer', targetId: f.customer_id, metadata: { channel: b.channel } }),
  ])
  return c.json({ ok: true }, 201)
})
