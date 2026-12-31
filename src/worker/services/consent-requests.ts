import type { Channel, Language } from '../../shared/constants'
import { DAY_MS } from '../../shared/constants'
import { sendSystemEmail } from '../email/system-email'
import type { Env, Tenant } from '../env'
import { newId, randomToken, sha256 } from '../lib/crypto'
import { ApiError } from '../lib/errors'
import { hit } from '../lib/rate-limit'
import { addressFor, addressHash, consentStatements, type Contact } from './consent'

const LIFE_DAYS = 7
const PER_ADDRESS = 3
const PER_BUSINESS_AND_DAY = 40

interface Asked {
  tenant: Tenant
  customer: Contact & { id: string; language: Language | null }
  channels: Channel[]
  source: 'staff' | 'qr_checkin' | 'preferences_page'
  evidence: string
  actorId?: string | null
  /** The person used a link that was delivered to this address, so it is theirs. */
  proven?: Channel[]
}
export interface Answer {
  granted: Channel[]
  /** Counts once the customer opens the link in the email. */
  pending: Channel[]
  /** Opted out earlier, or blocked by the business. Only the customer can change that, from a message sent to that address. */
  blocked: Channel[]
}

/**
 * The one way in which marketing consent starts, apart from an import. Email is confirmed from the mailbox. After an
 * opt-out that is always required; a first consent on paper can count at once when the business chose that.
 * Run `statements` in the transaction of the caller, then `notify`.
 */
export async function askConsent(env: Env, a: Asked): Promise<Answer & { statements: D1PreparedStatement[]; notify: () => Promise<unknown> }> {
  const { tenant, customer } = a
  const answer: Answer = { granted: [], pending: [], blocked: [] }
  const statements: D1PreparedStatement[] = []
  let notify: () => Promise<unknown> = () => Promise.resolve()
  const { results: before } = await env.DB.prepare(`SELECT channel, status FROM consents WHERE tenant_id = ? AND customer_id = ? AND purpose = 'marketing'`)
    .bind(tenant.id, customer.id)
    .all<{ channel: Channel; status: string }>()

  for (const channel of new Set(a.channels)) {
    const address = addressFor(channel, customer)
    if (!address) continue
    const hash = await addressHash(env, tenant.id, address)
    const status = before.find((r) => r.channel === channel)?.status
    const reason = await env.DB.prepare('SELECT reason FROM suppressions WHERE tenant_id = ? AND channel = ? AND address_hash = ?').bind(tenant.id, channel, hash).first<string>('reason')
    if (status === 'granted' && !reason) {
      answer.granted.push(channel)
      continue
    }
    const optedOut = status === 'withdrawn' || reason !== null
    const proven = a.proven?.includes(channel) ?? false
    if (reason === 'manual' || (optedOut && channel !== 'email' && !proven)) {
      answer.blocked.push(channel)
    } else if (proven || (!optedOut && !(channel === 'email' && tenant.settings.privacy.doubleOptIn))) {
      answer.granted.push(channel)
      statements.push(
        ...(await consentStatements(env, {
          tenantId: tenant.id, customerId: customer.id, contact: customer, channel, purpose: 'marketing', action: 'granted', source: a.source, evidence: a.evidence, actorId: a.actorId,
          ...(proven ? { confirmedAt: new Date().toISOString() } : {}),
        })),
      )
    } else {
      answer.pending.push(channel)
      // Nobody can be flooded with requests, whoever asks. The customer is not told, because it says something about the address.
      const allowed =
        (await hit(env, 'consent-address', `${tenant.id}:${hash}`, LIFE_DAYS * 86_400)).count <= PER_ADDRESS && (await hit(env, 'consent-business', tenant.id, 86_400)).count <= PER_BUSINESS_AND_DAY
      if (!allowed) {
        if (a.source === 'staff') throw new ApiError(429, 'confirmation_limit')
        continue
      }
      const token = randomToken()
      const now = Date.now()
      statements.push(
        env.DB.prepare(
          `INSERT INTO consent_requests (id, tenant_id, customer_id, source, evidence, actor_user_id, address_hash, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (tenant_id, customer_id) DO UPDATE SET source = excluded.source, evidence = excluded.evidence, actor_user_id = excluded.actor_user_id,
             address_hash = excluded.address_hash, token_hash = excluded.token_hash, created_at = excluded.created_at, expires_at = excluded.expires_at`,
        ).bind(newId(), tenant.id, customer.id, a.source, a.evidence, a.actorId ?? null, hash, await sha256(token), new Date(now).toISOString(), new Date(now + LIFE_DAYS * DAY_MS).toISOString()),
      )
      notify = () =>
        sendSystemEmail(env, {
          kind: 'consent_confirm',
          to: address,
          language: customer.language ?? tenant.defaultLanguage,
          vars: { business: tenant.name, link: `${env.PUBLIC_ORIGIN}/c/${token}` },
        })
    }
  }
  return { ...answer, statements, notify }
}

interface RequestRow {
  tenant_id: string
  customer_id: string
  source: 'staff' | 'qr_checkin' | 'preferences_page'
  evidence: string
  actor_user_id: string | null
  address_hash: string
  token_hash: string
}
export const findRequest = async (env: Env, token: string): Promise<RequestRow | null> =>
  env.DB.prepare(
    `SELECT r.* FROM consent_requests r JOIN tenants t ON t.id = r.tenant_id WHERE r.token_hash = ? AND r.expires_at > ? AND t.status = 'active'`,
  )
    .bind(await sha256(token), new Date().toISOString())
    .first<RequestRow>()

/** The link was delivered to the mailbox and used by its reader: this is the evidence that counts. */
export async function confirmRequest(env: Env, r: RequestRow, customer: Contact): Promise<void> {
  if (!customer.email || (await addressHash(env, r.tenant_id, customer.email)) !== r.address_hash) throw new ApiError(404, 'link_invalid')
  const results = await env.DB.batch([
    ...(await consentStatements(env, {
      tenantId: r.tenant_id, customerId: r.customer_id, contact: customer, channel: 'email', purpose: 'marketing', action: 'granted', source: r.source, evidence: r.evidence, actorId: r.actor_user_id,
      confirmedAt: new Date().toISOString(),
      requestHash: r.token_hash,
    })),
    env.DB.prepare('DELETE FROM consent_requests WHERE token_hash = ?').bind(r.token_hash),
  ])
  if (results.at(-1)!.meta.changes === 0) throw new ApiError(404, 'link_invalid')
}
