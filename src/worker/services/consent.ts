import type { Channel, Purpose } from '../../shared/constants'
import type { Env } from '../env'
import { hmac, newId } from '../lib/crypto'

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
}

/** Evidence, current state, suppression list and queued messages change together in one transaction. */
export async function consentStatements(env: Env, change: ConsentChange): Promise<D1PreparedStatement[]> {
  const at = new Date().toISOString()
  const { tenantId, customerId, channel, purpose, action } = change
  const statements = [
    env.DB.prepare(
      `INSERT INTO consent_events (id, tenant_id, customer_id, channel, purpose, action, source, evidence, actor_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(newId(), tenantId, customerId, channel, purpose, action, change.source, change.evidence, change.actorId ?? null, at),
    env.DB.prepare(
      `INSERT INTO consents (tenant_id, customer_id, channel, purpose, status, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (tenant_id, customer_id, channel, purpose) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
    ).bind(tenantId, customerId, channel, purpose, action, at),
  ]
  const address = addressFor(channel, change.contact)
  if (purpose === 'marketing' && address) {
    const hash = await addressHash(env, tenantId, address)
    if (action === 'withdrawn') statements.push(suppressStatement(env, tenantId, channel, hash, 'unsubscribe'))
    else if (change.source !== 'import') {
      // A new, evidenced opt-in ends an earlier opt-out. A bulk import never does, and a manual block stays.
      statements.push(
        env.DB.prepare(
          `DELETE FROM suppressions WHERE tenant_id = ? AND channel = ? AND address_hash = ? AND reason <> 'manual'`,
        ).bind(tenantId, channel, hash),
      )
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
  return channels.flatMap((channel) => [
    env.DB.prepare(
      `INSERT INTO consent_events (id, tenant_id, customer_id, channel, purpose, action, source, evidence, actor_user_id, created_at)
       SELECT ?, tenant_id, customer_id, channel, purpose, 'withdrawn', ?, 'contact_detail_changed', ?, ?
       FROM consents WHERE tenant_id = ? AND customer_id = ? AND channel = ? AND purpose = 'marketing' AND status = 'granted'`,
    ).bind(newId(), source, actorId, at, tenantId, customerId, channel),
    env.DB.prepare(
      `DELETE FROM consents WHERE tenant_id = ? AND customer_id = ? AND channel = ? AND purpose = 'marketing' AND status = 'granted'`,
    ).bind(tenantId, customerId, channel),
  ])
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
