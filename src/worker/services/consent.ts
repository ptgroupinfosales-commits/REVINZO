import type { Channel, Purpose } from '../../shared/constants'
import type { Env } from '../env'
import { hmac, hmacAll, newId } from '../lib/crypto'

export type ConsentSource = 'staff' | 'qr_checkin' | 'import' | 'unsubscribe' | 'preferences_page'
export type BlockReason = 'no_address' | 'no_consent' | 'opted_out' | 'suppressed'

export interface Contact {
  email: string | null
  phone: string | null
}
export const addressFor = (channel: Channel, c: Contact): string | null => (channel === 'email' ? c.email : c.phone)

/** Tenant-scoped: the same address at two businesses gives unrelated hashes. */
export const addressHash = (env: Env, tenantId: string, address: string): Promise<string> =>
  hmac(env.APP_SECRET, 'suppression', `${tenantId}:${address}`)

/** Short form for links: shows which address a message was delivered to without containing it. */
export const addressMark = async (env: Env, tenantId: string, address: string): Promise<string> => (await addressHash(env, tenantId, address)).slice(0, 16)

export interface ConsentChange {
  tenantId: string
  customerId: string
  contact: Contact
  channel: Channel
  purpose: Purpose
  action: 'granted' | 'withdrawn'
  source: ConsentSource
  evidence: string
  actorId?: string | null
  /** When the customer proved from the address itself that they want this. Only this ends an earlier opt-out. */
  confirmedAt?: string
  /** Hash of the confirmation link. Nothing happens when the request is gone: an opt-out or a new address removes it. */
  requestHash?: string
}

/**
 * Evidence, current state, suppression list and queued messages change together in one transaction.
 * An unconfirmed "yes" to marketing does nothing when the person opted out before. That is checked in SQL, so an opt-out
 * that arrives at the same moment wins.
 */
export async function consentStatements(env: Env, change: ConsentChange): Promise<D1PreparedStatement[]> {
  const at = new Date().toISOString()
  const { tenantId, customerId, channel, purpose, action, confirmedAt = null } = change
  const address = addressFor(channel, change.contact)
  const hash = purpose === 'marketing' && address ? await addressHash(env, tenantId, address) : null
  const guarded = purpose === 'marketing' && action === 'granted' && !confirmedAt
  const allowed = guarded
    ? `NOT EXISTS (SELECT 1 FROM consents k WHERE k.tenant_id = ?1 AND k.customer_id = ?2 AND k.channel = ?3 AND k.purpose = ?4 AND k.status = 'withdrawn')
       AND NOT EXISTS (SELECT 1 FROM suppressions s WHERE s.tenant_id = ?1 AND s.channel = ?3 AND s.address_hash = ?7)`
    : change.requestHash
      ? '(?7 IS NULL OR 1) AND EXISTS (SELECT 1 FROM consent_requests r WHERE r.tenant_id = ?1 AND r.customer_id = ?2 AND r.token_hash = ?8)'
      : '(?7 IS NULL OR 1)'
  const request = change.requestHash ?? null
  const statements = [
    env.DB.prepare(
      `INSERT INTO consent_events (id, tenant_id, customer_id, channel, purpose, action, source, evidence, actor_user_id, created_at, confirmed_at)
       SELECT ?9, ?1, ?2, ?3, ?4, ?5, ?10, ?11, ?12, ?6, ?13 WHERE (?8 IS NULL OR 1) AND ${allowed}`,
    ).bind(tenantId, customerId, channel, purpose, action, at, hash, request, newId(), change.source, change.evidence, change.actorId ?? null, confirmedAt),
    env.DB.prepare(
      `INSERT INTO consents (tenant_id, customer_id, channel, purpose, status, updated_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE (?8 IS NULL OR 1) AND ${allowed}
       ON CONFLICT (tenant_id, customer_id, channel, purpose) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
    ).bind(tenantId, customerId, channel, purpose, action, at, hash, request),
  ]
  if (hash) {
    if (action === 'withdrawn') {
      statements.push(suppressStatement(env, tenantId, channel, hash, 'unsubscribe'))
      if (channel === 'email') statements.push(env.DB.prepare('DELETE FROM consent_requests WHERE tenant_id = ? AND customer_id = ?').bind(tenantId, customerId))
    } else if (confirmedAt) {
      // A block set by the business stays.
      statements.push(env.DB.prepare(`DELETE FROM suppressions WHERE tenant_id = ?1 AND channel = ?2 AND address_hash = ?3 AND reason <> 'manual'
          AND (?4 IS NULL OR EXISTS (SELECT 1 FROM consent_requests WHERE tenant_id = ?1 AND token_hash = ?4))`).bind(tenantId, channel, hash, request))
    }
  }
  if (action === 'withdrawn') {
    statements.push(
      env.DB.prepare(
        `UPDATE messages SET status = 'cancelled', reason = 'opted_out', updated_at = ?
         WHERE tenant_id = ? AND customer_id = ? AND channel = ? AND purpose = ? AND status IN ('queued','leased')`,
      ).bind(at, tenantId, customerId, channel, purpose),
    )
  }
  return statements
}

export const suppressStatement = (
  env: Env,
  tenantId: string,
  channel: Channel,
  hash: string,
  reason: 'unsubscribe' | 'deletion' | 'manual',
): D1PreparedStatement =>
  env.DB.prepare(
    `INSERT INTO suppressions (tenant_id, channel, address_hash, reason, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET reason = CASE WHEN reason = 'manual' THEN reason ELSE excluded.reason END`,
  ).bind(tenantId, channel, hash, reason, new Date().toISOString())

/** Consent was given for a specific address, so it does not carry over to a new one. */
export async function contactChangeStatements(
  env: Env,
  tenantId: string,
  customerId: string,
  before: Contact,
  after: Contact,
  actorId: string | null,
  source: ConsentSource = 'staff',
): Promise<D1PreparedStatement[]> {
  const channels: Channel[] = []
  if (before.email !== after.email) channels.push('email')
  if (before.phone !== after.phone) channels.push('sms', 'whatsapp')
  const at = new Date().toISOString()
  // A link sent to the old address must not count for the new one.
  const requests = channels.includes('email') ? [env.DB.prepare('DELETE FROM consent_requests WHERE tenant_id = ? AND customer_id = ?').bind(tenantId, customerId)] : []
  return requests.concat(channels.flatMap((channel) => [
    env.DB.prepare(
      `INSERT INTO consent_events (id, tenant_id, customer_id, channel, purpose, action, source, evidence, actor_user_id, created_at)
       SELECT ?, tenant_id, customer_id, channel, purpose, 'withdrawn', ?, 'contact_detail_changed', ?, ?
       FROM consents WHERE tenant_id = ? AND customer_id = ? AND channel = ? AND purpose = 'marketing' AND status = 'granted'`,
    ).bind(newId(), source, actorId, at, tenantId, customerId, channel),
    env.DB.prepare(
      `DELETE FROM consents WHERE tenant_id = ? AND customer_id = ? AND channel = ? AND purpose = 'marketing' AND status = 'granted'`,
    ).bind(tenantId, customerId, channel),
  ]))
}

export interface ConsentState {
  /** `${customerId}:${purpose}` → status, for one channel. */
  status: Map<string, 'granted' | 'withdrawn'>
  /** address hash → reason, for one channel. */
  suppressed: Map<string, string>
}

export async function loadConsentState(env: Env, tenantId: string, channel: Channel, ids?: string[]): Promise<ConsentState> {
  const [consents, suppressions] = (await env.DB.batch([
    env.DB.prepare(
      `SELECT customer_id, purpose, status FROM consents WHERE tenant_id = ?1 AND channel = ?2
       ${ids ? 'AND customer_id IN (SELECT value FROM json_each(?3))' : ''}`,
    ).bind(...(ids ? [tenantId, channel, JSON.stringify(ids)] : [tenantId, channel])),
    env.DB.prepare('SELECT address_hash, reason FROM suppressions WHERE tenant_id = ? AND channel = ?').bind(tenantId, channel),
  ])) as [
    D1Result<{ customer_id: string; purpose: string; status: 'granted' | 'withdrawn' }>,
    D1Result<{ address_hash: string; reason: string }>,
  ]
  return {
    status: new Map(consents.results.map((r) => [`${r.customer_id}:${r.purpose}`, r.status])),
    suppressed: new Map(suppressions.results.map((r) => [r.address_hash, r.reason])),
  }
}

/**
 * Fills in the hashes that are compared with the list of blocked addresses. Only customers who are new or have a new address
 * lack them, and without blocked addresses nobody needs them. An address that changed meanwhile is left for the next time.
 */
export async function addressKeys(env: Env, tenantId: string, channel: Channel): Promise<void> {
  const [address, key] = channel === 'email' ? ['email', 'email_key'] : ['phone', 'phone_key']
  for (;;) {
    const { results } = await env.DB.prepare(
      `SELECT c.id, c.${address} AS address FROM customer_stats k JOIN customers c ON c.tenant_id = k.tenant_id AND c.id = k.customer_id
       WHERE k.tenant_id = ?1 AND k.${key} IS NULL AND c.${address} <> '' AND EXISTS (SELECT 1 FROM suppressions WHERE tenant_id = ?1 AND channel = ?2) LIMIT ${KEYS_AT_ONCE}`,
    )
      .bind(tenantId, channel)
      .all<{ id: string; address: string }>()
    if (results.length === 0) return
    const hashes = await hmacAll(env.APP_SECRET, 'suppression', results.map((r) => `${tenantId}:${r.address}`))
    await env.DB.prepare(
      `WITH v AS MATERIALIZED (SELECT value ->> 'id' AS id, value ->> 'address' AS address, value ->> 'key' AS key FROM json_each(?2))
       UPDATE customer_stats SET ${key} = (SELECT v.key FROM v WHERE v.id = customer_id)
       WHERE tenant_id = ?1 AND customer_id IN (SELECT c.id FROM v CROSS JOIN customers c ON c.tenant_id = ?1 AND c.id = v.id AND c.${address} = v.address)`,
    )
      .bind(tenantId, JSON.stringify(results.map((r, i) => ({ ...r, key: hashes[i] }))))
      .run()
    if (results.length < KEYS_AT_ONCE) return
  }
}
const KEYS_AT_ONCE = 1000

/** The one place that decides whether a customer may be contacted. Used by previews and by final delivery. */
export async function contactBlock(
  env: Env,
  tenantId: string,
  customer: Contact & { id: string },
  channel: Channel,
  purpose: Purpose,
  state: ConsentState,
  transactionalRequiresConsent: boolean,
): Promise<BlockReason | null> {
  const address = addressFor(channel, customer)
  if (!address) return 'no_address'
  const suppression = state.suppressed.size ? state.suppressed.get(await addressHash(env, tenantId, address)) : undefined
  // Opt-outs and erasures stop marketing; a manual block stops everything.
  if (suppression && (purpose === 'marketing' || suppression === 'manual')) return 'suppressed'
  const status = state.status.get(`${customer.id}:${purpose}`)
  if (status === 'withdrawn') return 'opted_out'
  if (status !== 'granted' && (purpose === 'marketing' || transactionalRequiresConsent)) return 'no_consent'
  return null
}
