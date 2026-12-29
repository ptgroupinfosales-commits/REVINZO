import { Hono } from 'hono'
import { DAY_MS, type Channel } from '../../shared/constants'
import { compareGroups } from '../../shared/domain/experiment'
import { isActionable } from '../../shared/domain/schedule'
import { needsFreshData, segmentRulesSchema } from '../../shared/domain/segments'
import { contentSchema } from '../../shared/domain/templates'
import { campaignSchema, templateSchema } from '../../shared/schemas'
import type { AppContext, Env } from '../env'
import { auditStatement } from '../lib/audit'
import { allow, requireModule } from '../lib/auth'
import { newId } from '../lib/crypto'
import { ApiError, notFound } from '../lib/errors'
import { countMessages, limitsOf, messagesLeftToday } from '../lib/limits'
import { readBody } from '../lib/util'
import { MockMessageProvider } from '../providers/mock-message-provider'
import { buildAudience } from '../services/audience'
import { planCare } from '../services/care'
import { processTenant, renderMessage } from '../services/delivery'
import { assertLinksWork } from '../services/links'
import { loadFreshness } from '../services/snapshots'

export const campaigns = new Hono<AppContext>()
campaigns.use(requireModule('growth'))

/** Observation window for completed visits after a message. */
const RESULT_DAYS = 30

interface CampaignRow {
  id: string
  name: string
  channel: Channel
  rules: string
  content: string
  scheduled_at: string | null
  control_percent: number
  status: string
  submitted_at: string | null
  approved_at: string | null
  started_at: string | null
  created_at: string
}

/** Fisher–Yates with secure random numbers. */
function shuffle<T>(items: T[]): T[] {
  const list = [...items]
  const random = crypto.getRandomValues(new Uint32Array(list.length))
  for (let i = list.length - 1; i > 0; i--) {
    const j = random[i]! % (i + 1)
    ;[list[i], list[j]] = [list[j]!, list[i]!]
  }
  return list
}

async function getCampaign(env: Env, tenantId: string, id: string): Promise<CampaignRow> {
  const row = await env.DB.prepare('SELECT * FROM campaigns WHERE tenant_id = ? AND id = ?').bind(tenantId, id).first<CampaignRow>()
  if (!row) throw notFound()
  return row
}

const view = (r: CampaignRow) => ({
  id: r.id,
  name: r.name,
  channel: r.channel,
  rules: segmentRulesSchema.parse(JSON.parse(r.rules)),
  content: contentSchema.parse(JSON.parse(r.content)),
  scheduledAt: r.scheduled_at,
  controlPercent: r.control_percent,
  status: r.status,
  submittedAt: r.submitted_at,
  approvedAt: r.approved_at,
  createdAt: r.created_at,
})

campaigns.get('/', allow('campaigns.read'), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.name, c.channel, c.status, c.scheduled_at AS scheduledAt, c.created_at AS createdAt,
       (SELECT COUNT(*) FROM campaign_recipients r WHERE r.campaign_id = c.id AND r.tenant_id = c.tenant_id AND r.control = 0) AS recipients,
       (SELECT COUNT(*) FROM messages m WHERE m.tenant_id = c.tenant_id AND m.campaign_id = c.id AND m.status = 'sent') AS sent
     FROM campaigns c WHERE c.tenant_id = ? ORDER BY c.created_at DESC LIMIT 100`,
  )
    .bind(c.get('tenant').id)
    .all()
  return c.json({ campaigns: results })
})

campaigns.post('/', allow('campaigns.write'), async (c) => {
  const b = await readBody(c, campaignSchema)
  const t = c.get('tenant').id
  const id = newId()
  const at = new Date().toISOString()
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO campaigns (id, tenant_id, name, channel, rules, content, scheduled_at, control_percent, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
    ).bind(id, t, b.name, b.channel, JSON.stringify(b.rules), JSON.stringify(b.content), b.scheduledAt, b.controlPercent, c.get('user').id, at, at),
    auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'campaign.created', targetType: 'campaign', targetId: id }),
  ])
  return c.json({ id }, 201)
})

/** Audience and message for unsaved input, so the editor can show the effect of every change. */
campaigns.post('/preview', allow('campaigns.write'), async (c) => {
  const b = await readBody(c, campaignSchema.partial({ name: true }))
  const t = c.get('tenant')
  const now = new Date()
  const audience = await buildAudience(c.env, t, b.rules, b.channel, now)
  const freshness = await loadFreshness(c.env, t, now)
  const qrCode = await c.env.DB.prepare('SELECT code FROM qr_pages WHERE tenant_id = ?').bind(t.id).first<string>('code')
  const sample = audience.eligible[0] ?? { id: 'preview', firstName: 'Anna', language: t.defaultLanguage }
  const message = await renderMessage(c.env, t, b.content, sample, b.channel, 'marketing', { qrCode })
  return c.json({
    matched: audience.matched,
    eligible: audience.eligible.length,
    excluded: audience.excluded,
    recipients: audience.eligible.slice(0, 25).map((s) => ({ id: s.id, name: `${s.firstName} ${s.lastName}`.trim(), status: s.retention.status })),
    // The working unsubscribe link of a real customer must not leak into a preview.
    message: { language: message.language, subject: message.subject, body: message.body.replace(/\/([up])\/\S+/g, '/$1/…') },
    stale: needsFreshData(b.rules) && !isActionable(freshness),
    freshness,
  })
})

campaigns.get('/:id{[0-9a-f-]{36}}', allow('campaigns.read'), async (c) => {
  const t = c.get('tenant').id
  const row = await getCampaign(c.env, t, c.req.param('id'))
  const [recipients, statuses, visits, groups] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT c.id, trim(c.first_name || ' ' || c.last_name) AS name, m.status, m.reason, m.attempts, m.dispatched_at AS dispatchedAt FROM campaign_recipients r
       JOIN customers c ON c.tenant_id = r.tenant_id AND c.id = r.customer_id
       LEFT JOIN messages m ON m.tenant_id = r.tenant_id AND m.campaign_id = r.campaign_id AND m.customer_id = r.customer_id
       WHERE r.tenant_id = ? AND r.campaign_id = ? AND r.control = 0 ORDER BY c.first_name LIMIT 200`,
    ).bind(t, row.id),
    c.env.DB.prepare('SELECT status, reason, COUNT(*) AS count FROM messages WHERE tenant_id = ? AND campaign_id = ? GROUP BY status, reason').bind(t, row.id),
    c.env.DB.prepare(
      `SELECT COUNT(DISTINCT m.customer_id) AS n FROM messages m JOIN appointments a ON a.tenant_id = m.tenant_id AND a.customer_id = m.customer_id
         AND a.status = 'completed' AND a.start_at > m.dispatched_at AND julianday(a.start_at) <= julianday(m.dispatched_at) + ${RESULT_DAYS}
       WHERE m.tenant_id = ? AND m.campaign_id = ? AND m.status = 'sent'`,
    ).bind(t, row.id),
    // Both groups by the same clock and by who was chosen, not by who was reached: only then can they be compared.
    c.env.DB.prepare(
      `SELECT r.control, COUNT(*) AS customers, SUM(EXISTS (SELECT 1 FROM appointments a WHERE a.tenant_id = r.tenant_id AND a.customer_id = r.customer_id AND a.status = 'completed'
           AND a.start_at > k.started_at AND julianday(a.start_at) <= julianday(k.started_at) + ${RESULT_DAYS})) AS visited
       FROM campaign_recipients r JOIN campaigns k ON k.tenant_id = r.tenant_id AND k.id = r.campaign_id WHERE r.tenant_id = ? AND r.campaign_id = ? AND k.started_at IS NOT NULL GROUP BY r.control`,
    ).bind(t, row.id),
  ])
  const total = await c.env.DB.prepare('SELECT COALESCE(SUM(control = 0), 0) AS n, COALESCE(SUM(control), 0) AS control FROM campaign_recipients WHERE tenant_id = ? AND campaign_id = ?').bind(t, row.id).first<{ n: number; control: number }>()
  const group = (control: number) => (groups!.results as { control: number; customers: number; visited: number }[]).find((g) => g.control === control)
  const messaged = group(0)
  const compared = group(1)
  return c.json({
    campaign: view(row),
    recipientCount: total?.n ?? 0,
    controlCount: total?.control ?? 0,
    recipients: recipients!.results,
    statuses: statuses!.results,
    /** Observed after the message, not proven to be caused by it. */
    results: { customersWithVisit: (visits!.results[0] as { n: number }).n, windowDays: RESULT_DAYS },
    comparison:
      messaged && compared
        ? {
            messaged: { customers: messaged.customers, visited: messaged.visited },
            control: { customers: compared.customers, visited: compared.visited },
            ...compareGroups(messaged, compared),
            /** Until then the numbers can still change. */
            finalAt: new Date(Date.parse(row.started_at!) + RESULT_DAYS * DAY_MS).toISOString(),
          }
        : null,
  })
})

campaigns.put('/:id{[0-9a-f-]{36}}', allow('campaigns.write'), async (c) => {
  const b = await readBody(c, campaignSchema)
  const t = c.get('tenant').id
  await getCampaign(c.env, t, c.req.param('id'))
  const r = await c.env.DB.prepare(
    `UPDATE campaigns SET name = ?, channel = ?, rules = ?, content = ?, scheduled_at = ?, control_percent = ?, updated_at = ? WHERE tenant_id = ? AND id = ? AND status = 'draft'`,
  )
    .bind(b.name, b.channel, JSON.stringify(b.rules), JSON.stringify(b.content), b.scheduledAt, b.controlPercent, new Date().toISOString(), t, c.req.param('id'))
    .run()
  if (r.meta.changes === 0) throw new ApiError(409, 'campaign_not_editable')
  return c.json({ ok: true })
})

/** Freezes content and recipients. The owner approves exactly this; changing anything means a new submission. */
campaigns.post('/:id/submit', allow('campaigns.write'), async (c) => {
  const t = c.get('tenant')
  const row = await getCampaign(c.env, t.id, c.req.param('id'))
  if (row.status !== 'draft') throw new ApiError(409, 'campaign_not_editable')
  const now = new Date()
  const { rules, content } = view(row)
  await assertLinksWork(c.env, t, c.get('modules'), content)
  if (needsFreshData(rules) && !isActionable(await loadFreshness(c.env, t, now))) throw new ApiError(409, 'data_stale')
  const audience = await buildAudience(c.env, t, rules, row.channel, now)
  if (audience.eligible.length === 0) throw new ApiError(409, 'no_recipients')
  // Drawn at random when the audience is frozen, so nobody can choose who is left out.
  const control = new Set(shuffle(audience.eligible.map((s) => s.id)).slice(0, Math.floor((audience.eligible.length * row.control_percent) / 100)))
  const recipients = audience.eligible.length - control.size
  const at = now.toISOString()
  const mine = `EXISTS (SELECT 1 FROM campaigns WHERE id = ?2 AND tenant_id = ?1 AND status = 'pending_approval' AND submitted_at = ?3)`
  const result = await c.env.DB.batch([
    // Also guards against an edit between reading and submitting.
    c.env.DB.prepare(
      `UPDATE campaigns SET status = 'pending_approval', submitted_by = ?, submitted_at = ?, updated_at = ? WHERE tenant_id = ? AND id = ? AND status = 'draft' AND rules = ? AND channel = ? AND content = ? AND control_percent = ?`,
    ).bind(c.get('user').id, at, at, t.id, row.id, row.rules, row.channel, row.content, row.control_percent),
    c.env.DB.prepare(`DELETE FROM campaign_recipients WHERE tenant_id = ?1 AND campaign_id = ?2 AND ${mine}`).bind(t.id, row.id, at),
    c.env.DB.prepare(
      `INSERT INTO campaign_recipients (tenant_id, campaign_id, customer_id, control) SELECT ?1, ?2, value ->> 'id', value ->> 'control' FROM json_each(?4) WHERE ${mine}`,
    ).bind(t.id, row.id, at, JSON.stringify(audience.eligible.map((s) => ({ id: s.id, control: control.has(s.id) ? 1 : 0 })))),
    auditStatement(c.env.DB, {
      tenantId: t.id,
      actorId: c.get('user').id,
      action: 'campaign.submitted',
      targetType: 'campaign',
      targetId: row.id,
      metadata: { recipients, control: control.size },
    }),
  ])
  if (result[0]!.meta.changes === 0) throw new ApiError(409, 'campaign_not_editable')
  return c.json({ recipients, control: control.size })
})

campaigns.post('/:id/approve', allow('campaigns.approve'), async (c) => {
  const t = c.get('tenant').id
  const id = c.req.param('id')
  await getCampaign(c.env, t, id)
  const at = new Date().toISOString()
  // No time, or a time that passed while waiting for approval, means "now".
  const r = await c.env.DB.prepare(
    `UPDATE campaigns SET status = 'scheduled', approved_by = ?1, approved_at = ?2, scheduled_at = MAX(COALESCE(scheduled_at, ?2), ?2), updated_at = ?2
     WHERE tenant_id = ?3 AND id = ?4 AND status = 'pending_approval'`,
  )
    .bind(c.get('user').id, at, t, id)
    .run()
  if (r.meta.changes === 0) throw new ApiError(409, 'campaign_not_pending')
  await auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'campaign.approved', targetType: 'campaign', targetId: id }).run()
  return c.json({ ok: true })
})

/** Back to draft, from review only. */
campaigns.post('/:id/reject', allow('campaigns.write'), async (c) => {
  const t = c.get('tenant').id
  const id = c.req.param('id')
  await getCampaign(c.env, t, id)
  const [r] = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE campaigns SET status = 'draft', submitted_at = NULL, submitted_by = NULL, updated_at = ? WHERE tenant_id = ? AND id = ? AND status = 'pending_approval'`).bind(new Date().toISOString(), t, id),
    c.env.DB.prepare(`DELETE FROM campaign_recipients WHERE tenant_id = ?1 AND campaign_id = ?2 AND EXISTS (SELECT 1 FROM campaigns WHERE id = ?2 AND tenant_id = ?1 AND status = 'draft')`).bind(t, id),
  ])
  if (r!.meta.changes === 0) throw new ApiError(409, 'campaign_not_pending')
  await auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'campaign.returned_to_draft', targetType: 'campaign', targetId: id }).run()
  return c.json({ ok: true })
})

/** Stopping is always easier than starting: managers may cancel what only an owner could approve. */
campaigns.post('/:id/cancel', allow('campaigns.write'), async (c) => {
  const t = c.get('tenant').id
  const id = c.req.param('id')
  await getCampaign(c.env, t, id)
  const at = new Date().toISOString()
  const [r] = await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE campaigns SET status = 'cancelled', cancelled_at = ?1, updated_at = ?1 WHERE tenant_id = ?2 AND id = ?3 AND status IN ('draft','pending_approval','scheduled','sending')`,
    ).bind(at, t, id),
    c.env.DB.prepare(
      `UPDATE messages SET status = 'cancelled', reason = 'campaign_cancelled', updated_at = ?1 WHERE tenant_id = ?2 AND campaign_id = ?3 AND status IN ('queued','leased')
         AND EXISTS (SELECT 1 FROM campaigns WHERE id = ?3 AND tenant_id = ?2 AND status = 'cancelled')`,
    ).bind(at, t, id),
  ])
  if (r!.meta.changes === 0) throw new ApiError(409, 'campaign_finished')
  await auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'campaign.cancelled', targetType: 'campaign', targetId: id }).run()
  return c.json({ ok: true })
})

/** Runs this business's queue now instead of waiting for the next minute. Sends nothing unapproved. */
campaigns.post('/process', allow('campaigns.write'), async (c) => {
  const t = c.get('tenant')
  const now = new Date()
  const limits = limitsOf(c.env)
  if (c.get('modules').care && !t.sendingPaused) await planCare(c.env, t, now, { after: '', size: limits.customers })
  const summary = await processTenant(c.env, t, c.get('modules'), new MockMessageProvider(c.env.DB), now, Math.min(limits.manual, await messagesLeftToday(c.env, now)))
  if (summary.claimed) await countMessages(c.env, now, summary.claimed)
  return c.json(summary)
})

// --- Outbox and templates ---

campaigns.get('/outbox', allow('campaigns.read'), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT m.id, m.kind, m.channel, m.status, m.reason, m.provider, m.subject, m.next_attempt_at AS nextAttemptAt, m.dispatched_at AS dispatchedAt, m.created_at AS createdAt,
       m.customer_id AS customerId, trim(c.first_name || ' ' || c.last_name) AS customerName
     FROM messages m JOIN customers c ON c.tenant_id = m.tenant_id AND c.id = m.customer_id
     WHERE m.tenant_id = ? AND m.created_at > ? ORDER BY m.updated_at DESC LIMIT 100`,
  )
    .bind(c.get('tenant').id, new Date(Date.now() - 30 * DAY_MS).toISOString())
    .all()
  return c.json({ messages: results })
})

campaigns.get('/templates', allow('campaigns.read'), async (c) => {
  const { results } = await c.env.DB.prepare('SELECT id, name, kind, content FROM templates WHERE tenant_id = ? ORDER BY name').bind(c.get('tenant').id).all<{ content: string }>()
  return c.json({ templates: results.map((r) => ({ ...r, content: JSON.parse(r.content) as unknown })) })
})

campaigns.post('/templates', allow('campaigns.write'), async (c) => {
  const b = await readBody(c, templateSchema)
  const id = newId()
  const at = new Date().toISOString()
  await c.env.DB.prepare('INSERT INTO templates (id, tenant_id, name, kind, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, c.get('tenant').id, b.name, b.kind, JSON.stringify(b.content), at, at)
    .run()
  return c.json({ id }, 201)
})

campaigns.put('/templates/:id', allow('campaigns.write'), async (c) => {
  const b = await readBody(c, templateSchema)
  const r = await c.env.DB.prepare('UPDATE templates SET name = ?, kind = ?, content = ?, updated_at = ? WHERE tenant_id = ? AND id = ?')
    .bind(b.name, b.kind, JSON.stringify(b.content), new Date().toISOString(), c.get('tenant').id, c.req.param('id'))
    .run()
  if (r.meta.changes === 0) throw notFound()
  return c.json({ ok: true })
})

campaigns.delete('/templates/:id', allow('campaigns.write'), async (c) => {
  const r = await c.env.DB.prepare('DELETE FROM templates WHERE tenant_id = ? AND id = ?').bind(c.get('tenant').id, c.req.param('id')).run()
  if (r.meta.changes === 0) throw notFound()
  return c.json({ ok: true })
})
