import { APPOINTMENT_STATUSES, HOUR_MS, LANGUAGES, type AppointmentStatus, type Language } from '../../shared/constants'
import { normalizeEmail, normalizePhone } from '../../shared/domain/phone'
import type { Env, Tenant } from '../env'
import { auditStatement } from '../lib/audit'
import { newId } from '../lib/crypto'
import { ApiError } from '../lib/errors'
import { customersLeft } from './plans'
import { log } from '../lib/log'
import { chunk } from '../lib/util'
import type { ExternalAppointment, ExternalCustomer, SyncAdapter } from '../providers/sync-adapter'
import { contactChangeStatements } from './consent'
import { externalIdHash } from './customers'

const MAX_PAGES = 200

interface Counts {
  customersCreated: number
  customersUpdated: number
  customersLinked: number
  appointmentsCreated: number
  appointmentsUpdated: number
  unchanged: number
  errors: number
}
type SyncError = { type: 'customer' | 'appointment'; externalId: string; code: string }

export async function runSync(env: Env, tenant: Tenant, adapter: SyncAdapter, now: Date, actorId: string | null): Promise<string> {
  const iso = now.toISOString()
  // A run that died without finishing must not block synchronization forever.
  await env.DB.prepare(
    `UPDATE sync_runs SET status = 'failed', error_code = 'timed_out', finished_at = ? WHERE tenant_id = ? AND status = 'running' AND started_at < ?`,
  )
    .bind(iso, tenant.id, new Date(now.getTime() - HOUR_MS).toISOString())
    .run()

  const runId = newId()
  const started = await env.DB.prepare(
    `INSERT INTO sync_runs (id, tenant_id, source, status, started_at) VALUES (?, ?, ?, 'running', ?) ON CONFLICT DO NOTHING`,
  )
    .bind(runId, tenant.id, adapter.source, iso)
    .run()
  if (started.meta.changes === 0) throw new ApiError(409, 'sync_already_running')

  const counts: Counts = { customersCreated: 0, customersUpdated: 0, customersLinked: 0, appointmentsCreated: 0, appointmentsUpdated: 0, unchanged: 0, errors: 0 }
  const errors: SyncError[] = []
  let errorCode: string | null = null
  try {
    let cursor: string | null = null
    let pages = 0
    do {
      if (++pages > MAX_PAGES) throw new Error('too_many_pages')
      const page = await adapter.fetchPage(cursor)
      await applyCustomers(env, tenant, adapter.source, page.customers, counts, errors)
      await applyAppointments(env, tenant, adapter.source, page.appointments, counts, errors)
      cursor = page.nextCursor
    } while (cursor)
  } catch (error) {
    // Only a fixed code is stored: upstream messages can contain personal data.
    errorCode = 'source_unavailable'
    log('error', 'sync_failed', { runId, error: String(error) })
  }
  counts.errors = errors.length

  // A failed run is recorded but never counts as fresh data. See loadFreshness.
  await env.DB.batch([
    ...(errors.length
      ? [
          env.DB.prepare(
            `INSERT INTO sync_errors (id, tenant_id, run_id, record_type, external_id, code)
             SELECT lower(hex(randomblob(16))), ?, ?, value ->> 'type', value ->> 'externalId', value ->> 'code' FROM json_each(?)`,
          ).bind(tenant.id, runId, JSON.stringify(errors.slice(0, 500))),
        ]
      : []),
    env.DB.prepare('UPDATE sync_runs SET status = ?, counts = ?, error_code = ?, finished_at = ? WHERE tenant_id = ? AND id = ?').bind(
      errorCode ? 'failed' : 'succeeded',
      JSON.stringify(counts),
      errorCode,
      new Date().toISOString(),
      tenant.id,
      runId,
    ),
    auditStatement(env.DB, {
      tenantId: tenant.id,
      actorId,
      actorType: actorId ? 'user' : 'system',
      action: errorCode ? 'sync.failed' : 'sync.succeeded',
      targetType: 'sync_run',
      targetId: runId,
      metadata: { ...counts },
    }),
  ])
  return runId
}

interface ExistingCustomer {
  id: string
  first_name: string
  last_name: string
  email: string | null
  phone: string | null
  language: Language | null
  external_id: string | null
}

async function applyCustomers(env: Env, tenant: Tenant, source: string, records: ExternalCustomer[], counts: Counts, errors: SyncError[]): Promise<void> {
  if (records.length === 0) return
  const valid: { externalId: string; firstName: string; lastName: string; email: string | null; phone: string | null; language: Language | null; hash: string }[] = []
  for (const r of records) {
    const externalId = String(r.externalId ?? '').slice(0, 100)
    const fail = (code: string) => errors.push({ type: 'customer', externalId, code })
    if (!externalId) fail('missing_id')
    else if (!r.firstName?.trim() || r.firstName.length > 100 || (r.lastName?.length ?? 0) > 100) fail('invalid_name')
    else if (r.email && !normalizeEmail(r.email)) fail('invalid_email')
    else if (r.phone && !normalizePhone(r.phone, tenant.country)) fail('invalid_phone')
    else {
      valid.push({
        externalId,
        firstName: r.firstName.trim(),
        lastName: r.lastName?.trim() ?? '',
        email: r.email ? normalizeEmail(r.email) : null,
        phone: r.phone ? normalizePhone(r.phone, tenant.country) : null,
        language: (LANGUAGES as readonly string[]).includes(r.language ?? '') ? (r.language as Language) : null,
        hash: await externalIdHash(env, tenant.id, externalId),
      })
    }
  }

  const [byExternal, byContact, erased] = (await env.DB.batch([
    env.DB.prepare(
      `SELECT * FROM customers WHERE tenant_id = ? AND external_source = ? AND external_id IN (SELECT value FROM json_each(?))`,
    ).bind(tenant.id, source, JSON.stringify(valid.map((v) => v.externalId))),
    env.DB.prepare(
      `SELECT * FROM customers WHERE tenant_id = ?1 AND external_id IS NULL
         AND (email IN (SELECT value FROM json_each(?2)) OR phone IN (SELECT value FROM json_each(?3)))`,
    ).bind(tenant.id, JSON.stringify(valid.flatMap((v) => v.email ?? [])), JSON.stringify(valid.flatMap((v) => v.phone ?? []))),
    env.DB.prepare(
      'SELECT external_id_hash FROM erased_external_refs WHERE tenant_id = ? AND external_source = ? AND external_id_hash IN (SELECT value FROM json_each(?))',
    ).bind(tenant.id, source, JSON.stringify(valid.map((v) => v.hash))),
  ])) as [D1Result<ExistingCustomer>, D1Result<ExistingCustomer>, D1Result<{ external_id_hash: string }>]

  const existing = new Map(byExternal.results.map((c) => [c.external_id!, c]))
  const erasedHashes = new Set(erased.results.map((e) => e.external_id_hash))
  const claimed = new Set<string>()
  // Only looked up when somebody new arrives.
  let room: number | null = null
  const statements: D1PreparedStatement[] = []
  const at = new Date().toISOString()

  for (const v of valid) {
    if (erasedHashes.has(v.hash)) continue
    const current = existing.get(v.externalId)
    if (current) {
      // Fields the source does not send are kept.
      const next = { email: v.email ?? current.email, phone: v.phone ?? current.phone, language: v.language ?? current.language }
      if (
        current.first_name === v.firstName &&
        current.last_name === v.lastName &&
        current.email === next.email &&
        current.phone === next.phone &&
        current.language === next.language
      ) {
        counts.unchanged++
        continue
      }
      statements.push(
        env.DB.prepare(
          'UPDATE customers SET first_name = ?, last_name = ?, email = ?, phone = ?, language = ?, updated_at = ? WHERE tenant_id = ? AND id = ?',
        ).bind(v.firstName, v.lastName, next.email, next.phone, next.language, at, tenant.id, current.id),
        ...(await contactChangeStatements(env, tenant.id, current.id, current, next, null, 'import')),
      )
      counts.customersUpdated++
      continue
    }
    const candidates = byContact.results.filter((c) => !claimed.has(c.id) && ((v.email && c.email === v.email) || (v.phone && c.phone === v.phone)))
    if (candidates.length === 1) {
      claimed.add(candidates[0]!.id)
      statements.push(
        env.DB.prepare('UPDATE customers SET external_source = ?, external_id = ?, updated_at = ? WHERE tenant_id = ? AND id = ? AND external_id IS NULL').bind(
          source,
          v.externalId,
          at,
          tenant.id,
          candidates[0]!.id,
        ),
      )
      counts.customersLinked++
    } else {
      room ??= await customersLeft(env, tenant.id)
      if (room <= 0) {
        errors.push({ type: 'customer', externalId: v.externalId, code: 'plan_customers_full' })
        continue
      }
      room--
      statements.push(
        env.DB.prepare(
          `INSERT INTO customers (id, tenant_id, first_name, last_name, email, phone, language, source, external_source, external_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'abookbeauty_mock', ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        ).bind(newId(), tenant.id, v.firstName, v.lastName, v.email, v.phone, v.language, source, v.externalId, at, at),
      )
      counts.customersCreated++
    }
  }
  for (const part of chunk(statements, 100)) await env.DB.batch(part)
}

async function applyAppointments(env: Env, tenant: Tenant, source: string, records: ExternalAppointment[], counts: Counts, errors: SyncError[]): Promise<void> {
  if (records.length === 0) return
  const refs = JSON.stringify([...new Set(records.map((r) => r.customerExternalId))])
  const hashes = new Map<string, string>()
  for (const ref of new Set(records.map((r) => r.customerExternalId))) hashes.set(ref, await externalIdHash(env, tenant.id, ref))
  const [customers, services, staff, current, erased] = (await env.DB.batch([
    env.DB.prepare('SELECT id, external_id FROM customers WHERE tenant_id = ? AND external_source = ? AND external_id IN (SELECT value FROM json_each(?))').bind(tenant.id, source, refs),
    env.DB.prepare('SELECT id, name FROM services WHERE tenant_id = ?').bind(tenant.id),
    env.DB.prepare('SELECT id, name FROM staff_members WHERE tenant_id = ?').bind(tenant.id),
    env.DB.prepare(
      'SELECT external_id, customer_id, service_id, staff_id, start_at, status FROM appointments WHERE tenant_id = ? AND external_source = ? AND external_id IN (SELECT value FROM json_each(?))',
    ).bind(tenant.id, source, JSON.stringify(records.map((r) => r.externalId))),
    env.DB.prepare('SELECT external_id_hash FROM erased_external_refs WHERE tenant_id = ? AND external_source = ?').bind(tenant.id, source),
  ])) as [
    D1Result<{ id: string; external_id: string }>,
    D1Result<{ id: string; name: string }>,
    D1Result<{ id: string; name: string }>,
    D1Result<{ external_id: string; customer_id: string | null; service_id: string | null; staff_id: string | null; start_at: string; status: string }>,
    D1Result<{ external_id_hash: string }>,
  ]
  const customerIds = new Map(customers.results.map((c) => [c.external_id, c.id]))
  const names = (rows: { id: string; name: string }[]) => new Map(rows.map((r) => [r.name.toLowerCase(), r.id]))
  const serviceIds = names(services.results)
  const staffIds = names(staff.results)
  const existing = new Map(current.results.map((a) => [a.external_id, a]))
  const erasedHashes = new Set(erased.results.map((e) => e.external_id_hash))
  const at = new Date().toISOString()
  const statements: D1PreparedStatement[] = []

  for (const r of records) {
    if (erasedHashes.has(hashes.get(r.customerExternalId)!)) continue
    const fail = (code: string) => errors.push({ type: 'appointment', externalId: String(r.externalId ?? '').slice(0, 100), code })
    const customerId = customerIds.get(r.customerExternalId)
    const start = Date.parse(r.startAt)
    if (!r.externalId) fail('missing_id')
    else if (!customerId) fail('customer_not_found')
    else if (Number.isNaN(start)) fail('invalid_start')
    else if (!APPOINTMENT_STATUSES.includes(r.status as AppointmentStatus)) fail('invalid_status')
    else {
      const startAt = new Date(start).toISOString()
      // An unknown service or staff name is stored as "none"; the default interval then applies.
      const serviceId = serviceIds.get(r.serviceName?.toLowerCase() ?? '') ?? null
      const staffId = staffIds.get(r.staffName?.toLowerCase() ?? '') ?? null
      const e = existing.get(r.externalId)
      if (e && e.customer_id === customerId && e.start_at === startAt && e.status === r.status && e.service_id === serviceId && e.staff_id === staffId) {
        counts.unchanged++
        continue
      }
      statements.push(
        env.DB.prepare(
          `INSERT INTO appointments (id, tenant_id, customer_id, service_id, staff_id, start_at, status, source, external_source, external_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'abookbeauty_mock', ?, ?, ?, ?)
           ON CONFLICT (tenant_id, external_source, external_id) WHERE external_id IS NOT NULL DO UPDATE SET customer_id = excluded.customer_id,
             service_id = excluded.service_id, staff_id = excluded.staff_id, start_at = excluded.start_at, status = excluded.status, updated_at = excluded.updated_at`,
        ).bind(newId(), tenant.id, customerId, serviceId, staffId, startAt, r.status, source, r.externalId, at, at),
      )
      if (e) counts.appointmentsUpdated++
      else counts.appointmentsCreated++
    }
  }
  for (const part of chunk(statements, 100)) await env.DB.batch(part)
}
