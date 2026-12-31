import type { Country, Language } from '../../shared/constants'
import { normalizeEmail, normalizePhone } from '../../shared/domain/phone'
import { emailHash, forgetEmailStatements } from '../email/delivery'
import type { Env, Tenant } from '../env'
import { auditStatement } from '../lib/audit'
import { hmac } from '../lib/crypto'

import { ApiError, notFound } from '../lib/errors'
import { addressHash, contactChangeStatements, suppressStatement, type Contact, type ConsentSource } from './consent'

export interface CustomerRow {
  id: string
  first_name: string
  last_name: string
  email: string | null
  phone: string | null
  language: Language | null
  preferred_staff_id: string | null
  birthday: string | null
  notes: string
  source: string
  external_source: string | null
  external_id: string | null
  created_at: string
  updated_at: string
}

export interface CustomerFields extends Contact {
  firstName: string
  lastName: string
  language: Language | null
  preferredStaffId: string | null
  /** Left out where the source does not know it. */
  birthday?: string | null
  notes: string
}

export function parseContact(input: { email: string; phone: string }, country: Country): Contact {
  const email = input.email ? normalizeEmail(input.email) : null
  if (input.email && !email) throw new ApiError(422, 'validation_failed', [{ path: 'email', code: 'invalid_email' }])
  const phone = input.phone ? normalizePhone(input.phone, country) : null
  if (input.phone && !phone) throw new ApiError(422, 'validation_failed', [{ path: 'phone', code: 'invalid_phone' }])
  return { email, phone }
}

export async function getCustomer(env: Env, tenantId: string, id: string): Promise<CustomerRow> {
  const row = await env.DB.prepare('SELECT * FROM customers WHERE tenant_id = ? AND id = ?').bind(tenantId, id).first<CustomerRow>()
  if (!row) throw notFound()
  return row
}

export async function findDuplicates(env: Env, tenantId: string, contact: Contact, exceptId = ''): Promise<{ id: string; name: string }[]> {
  if (!contact.email && !contact.phone) return []
  const { results } = await env.DB.prepare(
    `SELECT id, trim(first_name || ' ' || last_name) AS name FROM customers
     WHERE tenant_id = ?1 AND id <> ?2 AND ((?3 IS NOT NULL AND email = ?3) OR (?4 IS NOT NULL AND phone = ?4)) LIMIT 10`,
  )
    .bind(tenantId, exceptId, contact.email, contact.phone)
    .all<{ id: string; name: string }>()
  return results
}

/** A foreign or unknown staff id is refused here; the composite foreign key would refuse it as well. */
export async function assertInTenant(env: Env, tenantId: string, table: 'staff_members' | 'services', id: string | null): Promise<void> {
  if (!id) return
  const row = await env.DB.prepare(`SELECT 1 FROM ${table} WHERE tenant_id = ? AND id = ?`).bind(tenantId, id).first()
  if (!row) throw new ApiError(422, 'validation_failed', [{ path: table === 'services' ? 'serviceId' : 'staffId', code: 'not_found' }])
}

export function insertCustomerStatement(
  env: Env,
  tenantId: string,
  id: string,
  f: CustomerFields,
  source: 'manual' | 'csv' | 'qr' | 'abookbeauty_mock',
  external: { source: string; id: string } | null = null,
): D1PreparedStatement {
  const at = new Date().toISOString()
  return env.DB.prepare(
    `INSERT INTO customers (id, tenant_id, first_name, last_name, email, phone, language, preferred_staff_id, birthday, notes, source, external_source, external_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, tenantId, f.firstName, f.lastName, f.email, f.phone, f.language, f.preferredStaffId, f.birthday ?? null, f.notes, source, external?.source ?? null, external?.id ?? null, at, at)
}

export function tagStatements(env: Env, tenantId: string, customerId: string, tags: string[]): D1PreparedStatement[] {
  return [
    env.DB.prepare('DELETE FROM customer_tags WHERE tenant_id = ? AND customer_id = ?').bind(tenantId, customerId),
    env.DB.prepare(
      `INSERT INTO customer_tags (tenant_id, customer_id, tag) SELECT ?, ?, value FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`,
    ).bind(tenantId, customerId, JSON.stringify(tags)),
  ]
}

export async function updateCustomerStatements(
  env: Env,
  tenantId: string,
  before: CustomerRow,
  f: CustomerFields,
  actorId: string | null,
  source: ConsentSource = 'staff',
): Promise<D1PreparedStatement[]> {
  return [
    env.DB.prepare(
      `UPDATE customers SET first_name = ?, last_name = ?, email = ?, phone = ?, language = ?, preferred_staff_id = ?, birthday = ?, notes = ?, updated_at = ?
       WHERE tenant_id = ? AND id = ?`,
    ).bind(f.firstName, f.lastName, f.email, f.phone, f.language, f.preferredStaffId, f.birthday === undefined ? before.birthday : f.birthday, f.notes, new Date().toISOString(), tenantId, before.id),
    ...(await contactChangeStatements(env, tenantId, before.id, before, f, actorId, source)),
  ]
}

export const externalIdHash = (env: Env, tenantId: string, externalId: string): Promise<string> =>
  hmac(env.APP_SECRET, 'erased-ref', `${tenantId}:${externalId}`)

/**
 * Removes the person everywhere. What stays: visits without a customer (statistics), keyed hashes that keep
 * them opted out and stop a sync from recreating them, and an audit entry with the id only.
 */
export async function eraseCustomer(
  env: Env,
  tenant: Tenant,
  id: string,
  actor: { id: string | null; type: 'user' | 'system'; reason: string },
): Promise<void> {
  const c = await getCustomer(env, tenant.id, id)
  const statements: D1PreparedStatement[] = []
  if (c.email) statements.push(suppressStatement(env, tenant.id, 'email', await addressHash(env, tenant.id, c.email), 'deletion'))
  if (c.phone) {
    const hash = await addressHash(env, tenant.id, c.phone)
    statements.push(suppressStatement(env, tenant.id, 'sms', hash, 'deletion'), suppressStatement(env, tenant.id, 'whatsapp', hash, 'deletion'))
  }
  if (c.external_source && c.external_id) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO erased_external_refs (tenant_id, external_source, external_id_hash, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      ).bind(tenant.id, c.external_source, await externalIdHash(env, tenant.id, c.external_id), new Date().toISOString()),
    )
  }
  statements.push(
    // Copies held by the import history, including previews that were never committed.
    env.DB.prepare(
      `UPDATE import_rows SET data = NULL, before_data = NULL WHERE tenant_id = ?1 AND (
         entity_id = ?2 OR match_id = ?2
         OR entity_id IN (SELECT id FROM appointments WHERE tenant_id = ?1 AND customer_id = ?2)
         OR (?3 IS NOT NULL AND json_extract(data, '$.email') = ?3)
         OR (?4 IS NOT NULL AND json_extract(data, '$.phone') = ?4))`,
    ).bind(tenant.id, id, c.email, c.phone),
    env.DB.prepare(
      `DELETE FROM checkins WHERE tenant_id = ?1 AND (customer_id = ?2 OR (?3 IS NOT NULL AND email = ?3) OR (?4 IS NOT NULL AND phone = ?4))`,
    ).bind(tenant.id, id, c.email, c.phone),
    env.DB.prepare(
      `UPDATE appointments SET customer_id = NULL, external_source = NULL, external_id = NULL WHERE tenant_id = ? AND customer_id = ?`,
    ).bind(tenant.id, id),
    env.DB.prepare('DELETE FROM mock_emails WHERE recipient = ?').bind(c.email),
    ...(c.email ? forgetEmailStatements(env, await emailHash(env, c.email)) : []),
    // Tags, consents, consent requests, messages, deliveries, feedback, requests for a visit and campaign membership go with the row (ON DELETE CASCADE).
    env.DB.prepare('DELETE FROM customers WHERE tenant_id = ? AND id = ?').bind(tenant.id, id),
    auditStatement(env.DB, {
      tenantId: tenant.id,
      actorId: actor.id,
      actorType: actor.type,
      action: 'customer.erased',
      targetType: 'customer',
      targetId: id,
      metadata: { reason: actor.reason },
    }),
  )
  await env.DB.batch(statements)
}

/** Everything stored about one person, for an access request. */
export async function exportCustomer(env: Env, tenantId: string, id: string): Promise<Record<string, unknown>> {
  const customer = await getCustomer(env, tenantId, id)
  const q = (sql: string) => env.DB.prepare(sql).bind(tenantId, id)
  const [tags, appointments, consents, consentEvents, messages, feedback, checkins, campaigns, consentRequests, loyalty, bookingRequests, referrals] = await env.DB.batch([
    q('SELECT tag FROM customer_tags WHERE tenant_id = ? AND customer_id = ?'),
    q(`SELECT a.start_at, a.status, a.source, s.name AS service, m.name AS staff FROM appointments a
       LEFT JOIN services s ON s.tenant_id = a.tenant_id AND s.id = a.service_id
       LEFT JOIN staff_members m ON m.tenant_id = a.tenant_id AND m.id = a.staff_id
       WHERE a.tenant_id = ? AND a.customer_id = ? ORDER BY a.start_at`),
    q('SELECT channel, purpose, status, updated_at FROM consents WHERE tenant_id = ? AND customer_id = ?'),
    q('SELECT channel, purpose, action, source, evidence, created_at, confirmed_at FROM consent_events WHERE tenant_id = ? AND customer_id = ? ORDER BY created_at'),
    q('SELECT kind, channel, purpose, status, reason, subject, body, created_at, dispatched_at FROM messages WHERE tenant_id = ? AND customer_id = ? ORDER BY created_at'),
    q('SELECT rating, comment, note, created_at FROM feedback WHERE tenant_id = ? AND customer_id = ?'),
    q('SELECT first_name, last_name, email, phone, language, consents, consent_text, status, created_at FROM checkins WHERE tenant_id = ? AND customer_id = ?'),
    q(`SELECT c.name, c.status FROM campaign_recipients r JOIN campaigns c ON c.id = r.campaign_id AND c.tenant_id = r.tenant_id
       WHERE r.tenant_id = ? AND r.customer_id = ?`),
    q('SELECT source, evidence, created_at, expires_at FROM consent_requests WHERE tenant_id = ? AND customer_id = ?'),
    q('SELECT COALESCE(variant, kind) AS kind, points, note, created_at FROM loyalty_entries WHERE tenant_id = ? AND customer_id = ? ORDER BY created_at'),
    q(`SELECT r.day, r.part, r.note, r.status, s.name AS service, r.created_at FROM booking_requests r LEFT JOIN services s ON s.tenant_id = r.tenant_id AND s.id = r.service_id
       WHERE r.tenant_id = ? AND r.customer_id = ? ORDER BY r.created_at`),
    // Other people stay out of it: only that and when.
    q(`SELECT CASE WHEN customer_id = ?2 THEN 'was_invited' ELSE 'invited_someone' END AS role, created_at FROM referrals WHERE tenant_id = ?1 AND ?2 IN (customer_id, referrer_id)`),
  ])
  return {
    exportedAt: new Date().toISOString(),
    customer,
    tags: tags!.results,
    appointments: appointments!.results,
    consents: consents!.results,
    consentHistory: consentEvents!.results,
    messages: messages!.results,
    feedback: feedback!.results,
    checkins: checkins!.results,
    campaigns: campaigns!.results,
    consentRequests: consentRequests!.results,
    loyalty: loyalty!.results,
    referrals: referrals!.results,
    bookingRequests: bookingRequests!.results,
  }
}

/** Customers with no activity since the cut-off and nothing booked ahead. */
export const expiredCustomerSql = `SELECT c.id FROM customers c WHERE c.tenant_id = ?1 AND c.created_at < ?2 AND c.updated_at < ?2
  AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.tenant_id = ?1 AND a.customer_id = c.id AND a.start_at >= ?2)`

export function retentionCutoff(months: number, now: Date): string {
  const d = new Date(now)
  d.setUTCMonth(d.getUTCMonth() - months)
  return d.toISOString()
}

