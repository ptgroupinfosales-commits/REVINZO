import type { Channel, Language, MessageKind, Purpose } from '../../shared/constants'
import { DAY_MS, HOUR_MS, LOCALES } from '../../shared/constants'
import type { ModuleKey } from '../../shared/modules'
import { isActionable, quietUntil, RETRY_LIMIT, retryDelayMs } from '../../shared/domain/schedule'
import { needsFreshData, segmentRulesSchema } from '../../shared/domain/segments'
import { contentSchema, pickLanguage, render, usesVariable, type MessageContent, type TemplateVariable } from '../../shared/domain/templates'
import { UNSUBSCRIBE_LINE } from '../../shared/presets'
import type { Env, Tenant } from '../env'
import { randomToken, signToken } from '../lib/crypto'
import { log } from '../lib/log'
import type { MessageProvider } from '../providers/message-provider'
import { requestUrl, takesRequests } from './booking-requests'
import { addressFor, addressHash, addressMark, contactBlock, loadConsentState, type ConsentState } from './consent'
import { birthdaysToday, RETURN_STATUS } from './care'
import { cardUrl } from './loyalty'
import { countMonthStatement, messagesLeftThisMonth } from './plans'
import { loadFreshness, loadSnapshots } from './snapshots'

const LEASE_MS = 2 * 60_000
/** An approved campaign that could not go out within this time is no longer what the owner approved. */
export const CAMPAIGN_TTL_MS = 7 * DAY_MS

interface MessageRow {
  id: string
  customer_id: string
  campaign_id: string | null
  care_rule_id: string | null
  appointment_id: string | null
  kind: MessageKind
  channel: Channel
  purpose: Purpose
  idempotency_key: string
  attempts: number
  expires_at: string | null
  subject: string | null
  body: string | null
}

export interface RunSummary {
  /** Messages looked at. Equal to the limit means that more may be waiting. */
  claimed: number
  sent: number
  skipped: number
  deferred: number
  failed: number
  retrying: number
  paused: boolean
  /** The messages of this month are used up. The rest waits. */
  planLimit?: boolean
}

export interface RenderedMessage {
  language: Language
  subject: string
  body: string
  unsubscribeUrl: string | null
}

export async function renderMessage(
  env: Env,
  tenant: Tenant,
  content: MessageContent,
  customer: { id: string; firstName: string; language: Language | null; phone?: string | null },
  channel: Channel,
  purpose: Purpose,
  extra: { qrCode: string | null; takesRequests?: boolean; serviceName?: string; startAt?: string; appointmentId?: string; cardVersion?: number },
): Promise<RenderedMessage> {
  const language = pickLanguage(content, customer.language, tenant.defaultLanguage)
  const text = content[language]!
  const mark = channel !== 'email' && customer.phone ? [await addressMark(env, tenant.id, customer.phone)] : []
  const unsubscribeUrl = `${env.PUBLIC_ORIGIN}/u/${await signToken(env.APP_SECRET, 'preferences', [tenant.id, customer.id, channel, ...mark])}`
  const vars: Partial<Record<TemplateVariable, string>> = {
    first_name: customer.firstName,
    business_name: tenant.name,
    service_name: extra.serviceName ?? '',
    booking_link: extra.takesRequests && usesVariable(text.subject + text.body, 'booking_link') ? await requestUrl(env, tenant.id, customer.id, extra.cardVersion) : tenant.settings.contact.bookingUrl || (extra.qrCode ? `${env.PUBLIC_ORIGIN}/q/${extra.qrCode}` : ''),
    unsubscribe_link: unsubscribeUrl,
    appointment_time: extra.startAt
      ? new Intl.DateTimeFormat(LOCALES[language], { dateStyle: 'medium', timeStyle: 'short', timeZone: tenant.timezone }).format(
          new Date(extra.startAt),
        )
      : '',
    card_link: usesVariable(text.body, 'card_link') ? await cardUrl(env, tenant, customer.id, extra.cardVersion) : '',
    review_link: tenant.settings.contact.reviewUrl,
    feedback_link: extra.appointmentId
      ? `${env.PUBLIC_ORIGIN}/f/${await signToken(env.APP_SECRET, 'feedback', [tenant.id, extra.appointmentId])}`
      : '',
  }
  let body = text.body
  if (purpose === 'marketing' && !usesVariable(body, 'unsubscribe_link')) body += `\n\n${UNSUBSCRIBE_LINE[language]}`
  return {
    language,
    subject: render(text.subject, vars),
    body: render(body, vars),
    unsubscribeUrl: purpose === 'marketing' ? unsubscribeUrl : null,
  }
}

type Decision =
  | { action: 'send'; to: string; message: RenderedMessage; unlessBooked: boolean }
  | { action: 'skip'; reason: string }
  | { action: 'cancel'; reason: string }
  | { action: 'defer'; reason: string; until: Date }

type CampaignSource = { id: string; status: string; rules: string; content: string; submitted_at: string }
type RuleSource = { id: string; enabled: number; content: string }
type AppointmentSource = { id: string; status: string; start_at: string; customer_id: string | null; service_name: string | null }

/** Everything needed to decide about one batch, read at once: per message this would be ten queries. */
async function loadBatch(env: Env, tenant: Tenant, batch: MessageRow[], modules: Record<ModuleKey, boolean>, now: Date) {
  const list = (key: 'customer_id' | 'campaign_id' | 'care_rule_id' | 'appointment_id') => JSON.stringify([...new Set(batch.map((m) => m[key]).filter((v) => v !== null))])
  const customerIds = [...new Set(batch.map((m) => m.customer_id))]
  const [campaigns, rules, appointments, services, qr, frequency, people] = (await env.DB.batch([
    env.DB.prepare('SELECT id, status, rules, content, submitted_at FROM campaigns WHERE tenant_id = ? AND id IN (SELECT value FROM json_each(?))').bind(tenant.id, list('campaign_id')),
    env.DB.prepare('SELECT id, enabled, content FROM care_rules WHERE tenant_id = ? AND id IN (SELECT value FROM json_each(?))').bind(tenant.id, list('care_rule_id')),
    env.DB.prepare(
      `SELECT a.id, a.status, a.start_at, a.customer_id, s.name AS service_name FROM appointments a
       LEFT JOIN services s ON s.tenant_id = a.tenant_id AND s.id = a.service_id WHERE a.tenant_id = ? AND a.id IN (SELECT value FROM json_each(?))`,
    ).bind(tenant.id, list('appointment_id')),
    env.DB.prepare('SELECT id, name FROM services WHERE tenant_id = ?').bind(tenant.id),
    env.DB.prepare('SELECT code FROM qr_pages WHERE tenant_id = ?').bind(tenant.id),
    env.DB.prepare(
      `SELECT customer_id, COUNT(*) AS n FROM messages WHERE tenant_id = ? AND customer_id IN (SELECT value FROM json_each(?)) AND purpose = 'marketing'
         AND status IN ('sent','dispatching') AND dispatched_at > ? GROUP BY customer_id`,
    ).bind(tenant.id, list('customer_id'), new Date(now.getTime() - tenant.settings.messaging.marketingPeriodDays * DAY_MS).toISOString()),
    env.DB.prepare(`SELECT id, card_version AS cardVersion, COALESCE(birthday IN (SELECT value FROM json_each(?)), 0) AS birthdayToday, EXISTS (SELECT 1 FROM booking_requests q WHERE q.tenant_id = customers.tenant_id AND q.customer_id = customers.id AND q.status = 'open') AS asked FROM customers WHERE tenant_id = ? AND id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(birthdaysToday(now, tenant.timezone).days), tenant.id, list('customer_id')),
  ])) as [
    D1Result<CampaignSource>,
    D1Result<RuleSource>,
    D1Result<AppointmentSource>,
    D1Result<{ id: string; name: string }>,
    D1Result<{ code: string }>,
    D1Result<{ customer_id: string; n: number }>,
    D1Result<{ id: string; cardVersion: number; birthdayToday: number; asked: number }>,
  ]
  const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]))
  const consent = new Map<Channel, ConsentState>()
  for (const channel of new Set(batch.map((m) => m.channel))) consent.set(channel, await loadConsentState(env, tenant.id, channel, customerIds))
  return {
    campaigns: byId(campaigns.results),
    rules: byId(rules.results),
    appointments: byId(appointments.results),
    services: byId(services.results),
    qrCode: qr.results[0]?.code ?? null,
    takesRequests: takesRequests(tenant, modules),
    customers: byId(await loadSnapshots(env, tenant, now, customerIds)),
    consent,
    freshness: await loadFreshness(env, tenant, now),
    people: byId(people.results),
    /** Marketing messages in the current period; also raised for each one sent in this batch. */
    marketing: new Map(frequency.results.map((r) => [r.customer_id, r.n])),
  }
}
type Batch = Awaited<ReturnType<typeof loadBatch>>

/** Runs seconds before sending and gives the reason for not sending. `passGate` repeats what may change in between. */
async function finalCheck(env: Env, tenant: Tenant, m: MessageRow, data: Batch, now: Date): Promise<Decision> {
  const skip = (reason: string): Decision => ({ action: 'skip', reason })
  if (m.expires_at && m.expires_at <= now.toISOString()) return skip('expired')

  const c = data.campaigns.get(m.campaign_id ?? '')
  const r = data.rules.get(m.care_rule_id ?? '')
  const a = data.appointments.get(m.appointment_id ?? '')

  if (m.campaign_id && c?.status !== 'sending') return { action: 'cancel', reason: 'campaign_cancelled' }
  if (m.care_rule_id && r?.enabled !== 1) return { action: 'cancel', reason: 'rule_disabled' }
  const written = m.kind === 'feedback_answer' && m.body ? { subject: m.subject ?? '', body: m.body } : null
  const source = c?.content ?? r?.content
  if (!source && !written) return skip('no_content')

  if (m.appointment_id) {
    const expected = m.kind === 'pre_service' ? 'booked' : 'completed'
    if (a?.status !== expected || a.customer_id !== m.customer_id) return skip('appointment_changed')
    if (m.kind === 'pre_service' && a.start_at <= now.toISOString()) return skip('expired')
  }

  const customer = data.customers.get(m.customer_id)
  if (!customer) return skip('customer_not_found')

  const block = await contactBlock(env, tenant.id, customer, m.channel, m.purpose, data.consent.get(m.channel)!, tenant.settings.messaging.transactionalRequiresConsent)
  if (block) return skip(block)

  const rules = c ? segmentRulesSchema.parse(JSON.parse(c.rules)) : null
  const returnStatus = m.kind === 'rebook_reminder' || m.kind === 'win_back' ? RETURN_STATUS[m.kind] : null
  const dependsOnVisits = rules ? needsFreshData(rules) : m.kind === 'pre_service' || returnStatus !== null
  if (dependsOnVisits && !isActionable(data.freshness)) {
    return { action: 'defer', reason: 'data_stale', until: new Date(now.getTime() + 6 * HOUR_MS) }
  }
  const { status, lastVisitAt } = customer.retention
  if ((rules?.excludeBooked || returnStatus) && (status === 'booked' || status === 'unresolved')) {
    return skip('already_booked')
  }
  // Asking someone to book who has just asked for a day would look careless.
  if ((rules?.excludeBooked || returnStatus) && data.people.get(m.customer_id)?.asked) return skip('visit_requested')
  // Someone who came back after the audience was approved is no longer "due" or "inactive".
  const audienceIsLapsed = rules && (rules.retention.length > 0 || rules.lastVisitBeforeDays !== null || rules.maxVisits !== null)
  if (audienceIsLapsed && c && lastVisitAt && lastVisitAt > c.submitted_at) return skip('visited_since')
  if (returnStatus && status !== returnStatus) return skip('no_longer_due')
  // Late congratulations, or a date that was corrected meanwhile.
  if (m.kind === 'birthday' && !data.people.get(m.customer_id)?.birthdayToday) return skip('expired')

  const until = quietUntil(now, tenant.timezone, tenant.settings.messaging)
  if (until) return { action: 'defer', reason: 'quiet_hours', until }
  if (m.purpose === 'marketing' && (data.marketing.get(m.customer_id) ?? 0) >= tenant.settings.messaging.marketingMax) return skip('frequency_limit')

  // Written by hand for this person: goes out as it is, nothing is filled in.
  if (written || !source) {
    return { action: 'send', to: addressFor(m.channel, customer)!, message: { language: customer.language ?? tenant.defaultLanguage, ...written!, unsubscribeUrl: null }, unlessBooked: false }
  }

  const serviceName = returnStatus ? data.services.get(customer.retention.interval?.serviceId ?? '')?.name : (a?.service_name ?? undefined)
  const message = await renderMessage(env, tenant, contentSchema.parse(JSON.parse(source)), customer, m.channel, m.purpose, {
    qrCode: data.qrCode,
    takesRequests: data.takesRequests,
    serviceName,
    startAt: a?.start_at,
    appointmentId: m.appointment_id ?? undefined,
    cardVersion: data.people.get(m.customer_id)?.cardVersion,
  })
  return { action: 'send', to: addressFor(m.channel, customer)!, message, unlessBooked: rules?.excludeBooked === true || returnStatus !== null }
}

type Ready = { m: MessageRow; decision: Extract<Decision, { action: 'send' }> }

/**
 * Last gate, atomic in SQL: emergency stop, cancellation, address, booking, consent, suppression and frequency are
 * evaluated in the same statement that marks the messages as dispatching. A change made after `finalCheck` still wins.
 * The plus signs make SQLite find each message by its id instead of reading the whole queue.
 * The messages must belong to different customers, because one statement does not see its own changes. Returns who may go.
 */
async function passGate(env: Env, tenant: Tenant, group: Ready[], lease: string, provider: MessageProvider, now: Date): Promise<Set<string>> {
  const { marketingMax, marketingPeriodDays } = tenant.settings.messaging
  const items = await Promise.all(
    group.map(async ({ m, decision }) => ({ id: m.id, to: decision.to, hash: await addressHash(env, tenant.id, decision.to), subject: decision.message.subject, body: decision.message.body, unlessBooked: decision.unlessBooked ? 1 : 0 })),
  )
  const { results } = await env.DB.prepare(
    `UPDATE messages SET status = 'dispatching', attempts = attempts + 1, dispatched_at = ?1, updated_at = ?1,
       lease_until = ?2, subject = g.subject, body = g.body, provider = ?3, reason = NULL
     FROM (SELECT value ->> 'id' AS id, value ->> 'to' AS address, value ->> 'hash' AS address_hash, value ->> 'subject' AS subject, value ->> 'body' AS body, value ->> 'unlessBooked' AS unless_booked FROM json_each(?4)) g
     WHERE messages.id = g.id AND +messages.tenant_id = ?5 AND +messages.status = 'leased' AND messages.lease_token = ?6
       AND EXISTS (SELECT 1 FROM platform_state WHERE id = 1 AND sending_paused = 0)
       AND EXISTS (SELECT 1 FROM tenants t WHERE t.id = ?5 AND t.sending_paused = 0 AND t.status = 'active')
       AND (messages.campaign_id IS NULL OR EXISTS (SELECT 1 FROM campaigns c WHERE c.id = messages.campaign_id AND c.tenant_id = ?5 AND c.status = 'sending'))
       AND (messages.care_rule_id IS NULL OR EXISTS (SELECT 1 FROM care_rules r WHERE r.id = messages.care_rule_id AND r.tenant_id = ?5 AND r.enabled = 1))
       AND EXISTS (SELECT 1 FROM customers u WHERE u.tenant_id = ?5 AND u.id = messages.customer_id
             AND CASE messages.channel WHEN 'email' THEN u.email ELSE u.phone END = g.address)
       AND (messages.appointment_id IS NULL OR EXISTS (SELECT 1 FROM appointments a WHERE a.tenant_id = ?5 AND a.id = messages.appointment_id
             AND a.customer_id = messages.customer_id AND a.status = CASE messages.kind WHEN 'pre_service' THEN 'booked' ELSE 'completed' END))
       AND (g.unless_booked = 0 OR NOT EXISTS (SELECT 1 FROM appointments a WHERE a.tenant_id = ?5 AND a.customer_id = messages.customer_id
             AND a.status = 'booked' AND a.start_at > ?1))
       AND (g.unless_booked = 0 OR NOT EXISTS (SELECT 1 FROM booking_requests q WHERE q.tenant_id = ?5 AND q.customer_id = messages.customer_id AND q.status = 'open'))
       AND NOT EXISTS (SELECT 1 FROM consents k WHERE k.tenant_id = ?5 AND k.customer_id = messages.customer_id
             AND k.channel = messages.channel AND k.purpose = messages.purpose AND k.status = 'withdrawn')
       AND NOT EXISTS (SELECT 1 FROM suppressions s WHERE s.tenant_id = ?5 AND s.channel = messages.channel AND s.address_hash = g.address_hash
             AND (messages.purpose = 'marketing' OR s.reason = 'manual'))
       AND (messages.purpose <> 'marketing' OR (
             EXISTS (SELECT 1 FROM consents k WHERE k.tenant_id = ?5 AND k.customer_id = messages.customer_id
               AND k.channel = messages.channel AND k.purpose = 'marketing' AND k.status = 'granted')
             AND (SELECT COUNT(*) FROM messages o WHERE o.tenant_id = ?5 AND o.customer_id = messages.customer_id AND o.id <> messages.id
               AND o.purpose = 'marketing' AND o.status IN ('sent','dispatching') AND o.dispatched_at > ?7) < ?8))
     RETURNING messages.id`,
  )
    .bind(
      now.toISOString(),
      // From this moment, not from the start of the run: earlier messages of the batch may have been slow.
      new Date(Math.max(now.getTime(), Date.now()) + LEASE_MS).toISOString(),
      provider.key,
      JSON.stringify(items),
      tenant.id,
      lease,
      new Date(now.getTime() - marketingPeriodDays * DAY_MS).toISOString(),
      marketingMax,
    )
    .all<{ id: string }>()
  return new Set(results.map((r) => r.id))
}

export async function isSendingPaused(env: Env, tenantId: string): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT (SELECT sending_paused FROM platform_state WHERE id = 1) AS platform, sending_paused, status FROM tenants WHERE id = ?`,
  )
    .bind(tenantId)
    .first<{ platform: number; sending_paused: number; status: string }>()
  // Fail closed when the state cannot be read.
  return !row || row.platform !== 0 || row.sending_paused === 1 || row.status !== 'active'
}

/** Turns due, approved campaigns into outbox rows. Safe to repeat: the idempotency key is unique. */
async function enqueueDueCampaigns(env: Env, tenantId: string, now: Date): Promise<void> {
  const iso = now.toISOString()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO messages (id, tenant_id, customer_id, campaign_id, kind, channel, purpose, idempotency_key, next_attempt_at, expires_at, created_at, updated_at)
       SELECT lower(hex(randomblob(16))), c.tenant_id, r.customer_id, c.id, 'campaign', c.channel, 'marketing',
         'campaign:' || c.id || ':' || r.customer_id, ?1, ?2, ?1, ?1
       FROM campaigns c JOIN campaign_recipients r ON r.campaign_id = c.id AND r.tenant_id = c.tenant_id
       WHERE c.tenant_id = ?3 AND c.status = 'scheduled' AND c.scheduled_at <= ?1 AND r.control = 0
       ON CONFLICT DO NOTHING`,
    ).bind(iso, new Date(now.getTime() + CAMPAIGN_TTL_MS).toISOString(), tenantId),
    env.DB.prepare(
      `UPDATE campaigns SET status = 'sending', started_at = ?1, updated_at = ?1
       WHERE tenant_id = ?2 AND status = 'scheduled' AND scheduled_at <= ?1`,
    ).bind(iso, tenantId),
  ])
}

export async function processTenant(
  env: Env,
  tenant: Tenant,
  modules: Record<ModuleKey, boolean>,
  provider: MessageProvider,
  now: Date,
  limit = 50,
): Promise<RunSummary> {
  const summary: RunSummary = { claimed: 0, sent: 0, skipped: 0, deferred: 0, failed: 0, retrying: 0, paused: false }
  if (await isSendingPaused(env, tenant.id)) return { ...summary, paused: true }
  if (modules.growth) await enqueueDueCampaigns(env, tenant.id, now)
  const left = await messagesLeftThisMonth(env, tenant.id, now)
  if (left <= 0) return { ...summary, planLimit: true }
  limit = Math.min(limit, left)

  const iso = now.toISOString()
  // Crashed after handing over to the provider. Retry only when the provider can recognise the repeat.
  await env.DB.prepare(
    `UPDATE messages SET status = 'failed', reason = 'unknown_outcome', updated_at = ?1
     WHERE tenant_id = ?2 AND status = 'dispatching' AND lease_until < ?1 AND (?3 = 0 OR attempts >= ?4)`,
  )
    .bind(iso, tenant.id, provider.supportsIdempotency ? 1 : 0, RETRY_LIMIT)
    .run()

  const lease = randomToken(12)
  const { results: claimed } = await env.DB.prepare(
    `UPDATE messages SET status = 'leased', lease_token = ?1, lease_until = ?2, updated_at = ?3
     WHERE id IN (SELECT id FROM (
       SELECT * FROM (SELECT id, next_attempt_at FROM messages WHERE tenant_id = ?4 AND status = 'queued' AND next_attempt_at <= ?3
         AND (campaign_id IS NULL OR ?5 = 1) AND (care_rule_id IS NULL OR ?6 = 1) ORDER BY next_attempt_at LIMIT ?7)
       UNION ALL
       SELECT id, next_attempt_at FROM messages WHERE tenant_id = ?4 AND status IN ('leased','dispatching') AND next_attempt_at <= ?3 AND lease_until < ?3
         AND (campaign_id IS NULL OR ?5 = 1) AND (care_rule_id IS NULL OR ?6 = 1))
       ORDER BY next_attempt_at LIMIT ?7)
     RETURNING *`,
  )
    .bind(lease, new Date(now.getTime() + LEASE_MS).toISOString(), iso, tenant.id, modules.growth ? 1 : 0, modules.care ? 1 : 0, limit)
    .all<MessageRow>()

  /** What happened to the messages of one group, written in one statement. */
  let outcomes: { id: string; status: string; reason: string | null; next?: string; provider?: string }[] = []
  const settle = (id: string, status: string, reason: string | null, next?: Date, providerId?: string) => outcomes.push({ id, status, reason, next: next?.toISOString(), provider: providerId })
  const record = async () => {
    if (outcomes.length === 0) return
    const list = JSON.stringify(outcomes)
    outcomes = []
    await env.DB.prepare(
      `UPDATE messages SET status = o.status, reason = o.reason, next_attempt_at = COALESCE(o.next, next_attempt_at),
         provider_message_id = COALESCE(o.provider, provider_message_id), lease_token = NULL, lease_until = NULL, updated_at = ?1
       FROM (SELECT value ->> 'id' AS id, value ->> 'status' AS status, value ->> 'reason' AS reason, value ->> 'next' AS next, value ->> 'provider' AS provider FROM json_each(?2)) o
       WHERE messages.id = o.id AND +messages.tenant_id = ?3 AND messages.lease_token = ?4 AND +messages.status IN ('leased','dispatching')`,
    ).bind(new Date().toISOString(), list, tenant.id, lease).run()
  }

  const deliver = async ({ m, decision }: Ready) => {
    const attempt = m.attempts + 1
    const result = await provider.send({
      idempotencyKey: m.idempotency_key,
      messageId: m.id,
      tenantId: tenant.id,
      channel: m.channel,
      to: decision.to,
      subject: decision.message.subject,
      body: decision.message.body,
      unsubscribeUrl: decision.message.unsubscribeUrl,
      attempt,
    })
    if (result.ok) {
      settle(m.id, 'sent', null, undefined, result.providerMessageId)
      summary.sent++
    } else if (result.permanent || attempt >= RETRY_LIMIT) {
      settle(m.id, 'failed', result.code)
      summary.failed++
    } else {
      settle(m.id, 'queued', result.code, new Date(now.getTime() + retryDelayMs(attempt)))
      summary.retrying++
    }
  }
  // Whatever fails here leaves its lease to expire; the message is then retried or marked unknown_outcome.
  const failed = (list: MessageRow[], error: unknown) => list.forEach((m) => log('error', 'message_processing_failed', { messageId: m.id, error: String(error) }))

  summary.claimed = claimed.length
  const data = claimed.length ? await loadBatch(env, tenant, claimed, modules, now) : null
  let group: Ready[] = []
  const send = async () => {
    const list = group
    group = []
    try {
      if (list.length) {
        const passed = await passGate(env, tenant, list, lease, provider, now)
        const stopped = list.filter(({ m }) => !passed.has(m.id))
        // Something changed in the last moment. Put it back; the next run gives the precise reason.
        for (const { m } of stopped) settle(m.id, 'queued', 'rechecking')
        summary.deferred += stopped.length
        if (stopped.length && (await isSendingPaused(env, tenant.id))) summary.paused = true
        await Promise.all(
          list.filter(({ m }) => passed.has(m.id)).map(async (r) => {
            if (r.m.purpose === 'marketing') data!.marketing.set(r.m.customer_id, (data!.marketing.get(r.m.customer_id) ?? 0) + 1)
            await deliver(r).catch((error: unknown) => failed([r.m], error))
          }),
        )
      }
      await record()
    } catch (error) {
      failed(list.map((r) => r.m), error)
    }
  }
  for (const m of claimed) {
    if (group.length >= (provider.parallel ?? 1) || group.some((r) => r.m.customer_id === m.customer_id)) await send()
    try {
      const decision = await finalCheck(env, tenant, m, data!, now)
      if (decision.action === 'send') group.push({ m, decision })
      else if (decision.action === 'defer') {
        settle(m.id, 'queued', decision.reason, decision.until)
        summary.deferred++
      } else {
        settle(m.id, decision.action === 'skip' ? 'skipped' : 'cancelled', decision.reason)
        if (decision.action === 'skip') summary.skipped++
      }
    } catch (error) {
      failed([m], error)
    }
  }
  await send()

  if (summary.sent) await countMonthStatement(env, tenant.id, now, summary.sent).run()
  await env.DB.prepare(
    `UPDATE campaigns SET status = 'completed', completed_at = ?1, updated_at = ?1,
       final_recipients = (SELECT COUNT(*) FROM campaign_recipients r WHERE r.campaign_id = campaigns.id AND r.tenant_id = ?2 AND r.control = 0),
       final_sent = (SELECT COUNT(*) FROM messages m WHERE m.tenant_id = ?2 AND m.campaign_id = campaigns.id AND m.status = 'sent')
     WHERE tenant_id = ?2 AND status = 'sending' AND NOT EXISTS (
       SELECT 1 FROM messages m WHERE m.tenant_id = ?2 AND m.campaign_id = campaigns.id AND m.status IN ('queued','leased','dispatching'))`,
  )
    .bind(iso, tenant.id)
    .run()
  return summary
}
