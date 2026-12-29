import { isBirthday } from '../../shared/domain/birthday'
import { APPOINTMENT_STATUSES, CHANNELS, DAY_MS, LANGUAGES, type AppointmentStatus, type Channel, type Language } from '../../shared/constants'
import { normalizeHeader, parseCsv } from '../../shared/domain/csv'
import { parseDateTime } from '../../shared/domain/datetime'
import { normalizeEmail, normalizePhone } from '../../shared/domain/phone'
import type { Env, Tenant } from '../env'
import { auditStatement } from '../lib/audit'
import { newId } from '../lib/crypto'
import { assertCustomersLeft } from './plans'
import { ApiError, notFound } from '../lib/errors'
import { chunk } from '../lib/util'

export const MAX_ROWS = 2000
const PAGE = 250
/** The clean-up job removes the stored old values after this. */
const ROLLBACK_DAYS = 30

export interface CustomerRecord {
  firstName: string
  lastName: string
  email: string | null
  phone: string | null
  language: Language | null
  externalId: string | null
  /** MM-DD */
  birthday: string | null
  notes: string
  tags: string[]
  marketingChannels: Channel[]
  consentSource: string
}
export interface AppointmentRecord {
  externalId: string | null
  customerExternalId: string | null
  email: string | null
  phone: string | null
  serviceId: string | null
  staffId: string | null
  startAt: string
  status: AppointmentStatus
  customerId: string | null
}
interface Validated<T> {
  row: number
  outcome: 'new' | 'duplicate' | 'invalid'
  errors: string[]
  data: T | null
  matchId: string | null
}

const CUSTOMER_COLUMNS = ['first_name', 'last_name', 'name', 'email', 'phone', 'language', 'customer_id', 'birthday', 'notes', 'tags', 'email_marketing_consent', 'sms_marketing_consent', 'whatsapp_marketing_consent', 'consent_source']
const APPOINTMENT_COLUMNS = ['appointment_id', 'customer_id', 'customer_email', 'customer_phone', 'service', 'staff', 'start', 'status']

const YES = new Set(['yes', 'true', '1', 'ja', 'áno', 'ano', 'có', 'co', 'y'])

function readTable(csv: string, columns: string[], required: string[][]): { cells: Map<string, string>; row: number }[] {
  let rows: string[][]
  try {
    rows = parseCsv(csv)
  } catch {
    throw new ApiError(422, 'csv_malformed')
  }
  const header = rows.shift()?.map(normalizeHeader) ?? []
  if (new Set(header.filter(Boolean)).size !== header.filter(Boolean).length) throw new ApiError(422, 'csv_duplicate_columns')
  for (const options of required) {
    if (!options.some((o) => header.includes(o))) throw new ApiError(422, 'csv_missing_column', { anyOf: options })
  }
  if (rows.length === 0) throw new ApiError(422, 'csv_empty')
  if (rows.length > MAX_ROWS) throw new ApiError(422, 'csv_too_many_rows', { max: MAX_ROWS })
  return rows.map((r, i) => ({
    row: i + 2,
    cells: new Map(header.map((h, j) => [h, (r[j] ?? '').trim()] as const).filter(([h]) => columns.includes(h))),
  }))
}

async function customerIndex(env: Env, tenantId: string) {
  const { results } = await env.DB.prepare('SELECT id, email, phone, external_id FROM customers WHERE tenant_id = ?')
    .bind(tenantId)
    .all<{ id: string; email: string | null; phone: string | null; external_id: string | null }>()
  const index = { email: new Map<string, string[]>(), phone: new Map<string, string[]>(), external: new Map<string, string[]>() }
  const add = (m: Map<string, string[]>, key: string | null, id: string) => key && m.set(key, [...(m.get(key) ?? []), id])
  for (const c of results) {
    add(index.email, c.email, c.id)
    add(index.phone, c.phone, c.id)
    add(index.external, c.external_id, c.id)
  }
  return index
}
type CustomerIndex = Awaited<ReturnType<typeof customerIndex>>

/** External id wins, then email, then phone. */
const matchCustomer = (index: CustomerIndex, r: { externalId: string | null; email: string | null; phone: string | null }): string[] =>
  (r.externalId && index.external.get(r.externalId)) || (r.email && index.email.get(r.email)) || (r.phone && index.phone.get(r.phone)) || []

function validateCustomers(tenant: Tenant, csv: string, index: CustomerIndex): Validated<CustomerRecord>[] {
  const seen = new Set<string>()
  return readTable(csv, CUSTOMER_COLUMNS, [['first_name', 'name'], ['email', 'phone']]).map(({ row, cells }) => {
    const get = (k: string) => cells.get(k) ?? ''
    const errors: string[] = []
    let firstName = get('first_name')
    let lastName = get('last_name')
    if (!firstName && get('name')) {
      const [first, ...rest] = get('name').split(/\s+/)
      firstName = first!
      lastName = rest.join(' ')
    }
    if (!firstName) errors.push('first_name_required')
    if (firstName.length > 100 || lastName.length > 100) errors.push('name_too_long')
    const email = get('email') ? normalizeEmail(get('email')) : null
    if (get('email') && !email) errors.push('invalid_email')
    const phone = get('phone') ? normalizePhone(get('phone'), tenant.country) : null
    if (get('phone') && !phone) errors.push('invalid_phone')
    if (!get('email') && !get('phone')) errors.push('contact_required')
    const lang = get('language').toLowerCase()
    if (lang && !(LANGUAGES as readonly string[]).includes(lang)) errors.push('invalid_language')
    // The year may be in the file but is not kept.
    const birthday = get('birthday').match(/^(?:\d{4}-)?(\d{2}-\d{2})$/)?.[1] ?? null
    if (get('birthday') && !isBirthday(birthday)) errors.push('invalid_birthday')
    if (get('notes').length > 2000) errors.push('notes_too_long')
    const tags = [...new Set(get('tags').split(/[|;]/).map((t) => t.trim()).filter(Boolean))]
    if (tags.length > 20 || tags.some((t) => t.length > 40)) errors.push('invalid_tags')
    const marketingChannels = CHANNELS.filter((ch) => YES.has(get(`${ch}_marketing_consent`).toLowerCase()))
    // A tick in a spreadsheet is not evidence: the file has to say where the consent came from.
    if (marketingChannels.length && get('consent_source').length < 3) errors.push('consent_source_required')
    if (errors.length) return { row, outcome: 'invalid', errors, data: null, matchId: null }

    const data: CustomerRecord = {
      firstName,
      lastName,
      email,
      phone,
      language: (lang as Language) || null,
      externalId: get('customer_id').slice(0, 100) || null,
      birthday,
      notes: get('notes'),
      tags,
      marketingChannels,
      consentSource: get('consent_source').slice(0, 300),
    }
    const keys = [data.externalId && `x:${data.externalId}`, email && `e:${email}`, phone && `p:${phone}`].filter((k) => k !== null)
    const repeated = keys.some((k) => seen.has(k))
    keys.forEach((k) => seen.add(k))
    if (repeated) return { row, outcome: 'duplicate', errors: ['duplicate_in_file'], data, matchId: null }
    const matches = matchCustomer(index, data)
    if (matches.length > 1) return { row, outcome: 'duplicate', errors: ['ambiguous_match'], data, matchId: null }
    return { row, outcome: matches.length ? 'duplicate' : 'new', errors: [], data, matchId: matches[0] ?? null }
  })
}

async function validateAppointments(env: Env, tenant: Tenant, csv: string, index: CustomerIndex, now: Date): Promise<Validated<AppointmentRecord>[]> {
  const [services, staff, existing] = (await env.DB.batch([
    env.DB.prepare('SELECT id, lower(name) AS name FROM services WHERE tenant_id = ?').bind(tenant.id),
    env.DB.prepare('SELECT id, lower(name) AS name FROM staff_members WHERE tenant_id = ?').bind(tenant.id),
    env.DB.prepare('SELECT id, customer_id, service_id, start_at, external_source, external_id FROM appointments WHERE tenant_id = ?').bind(tenant.id),
  ])) as [
    D1Result<{ id: string; name: string }>,
    D1Result<{ id: string; name: string }>,
    D1Result<{ id: string; customer_id: string | null; service_id: string | null; start_at: string; external_source: string | null; external_id: string | null }>,
  ]
  // SQLite's lower() only folds ASCII, so fold again here for names such as "Áno".
  const byName = (rows: { id: string; name: string }[]) => new Map(rows.map((r) => [r.name.toLowerCase(), r.id]))
  const serviceIds = byName(services.results)
  const staffIds = byName(staff.results)
  const natural = (customer: string | null, start: string, service: string | null) => `${customer}|${start}|${service ?? ''}`
  const known = new Map<string, string>()
  for (const a of existing.results) {
    if (a.external_source === 'csv' && a.external_id) known.set(`x:${a.external_id}`, a.id)
    known.set(natural(a.customer_id, a.start_at, a.service_id), a.id)
  }
  const seen = new Set<string>()

  return readTable(csv, APPOINTMENT_COLUMNS, [['start'], ['status'], ['customer_email', 'customer_phone', 'customer_id']]).map(({ row, cells }) => {
    const get = (k: string) => cells.get(k) ?? ''
    const errors: string[] = []
    const email = get('customer_email') ? normalizeEmail(get('customer_email')) : null
    if (get('customer_email') && !email) errors.push('invalid_email')
    const phone = get('customer_phone') ? normalizePhone(get('customer_phone'), tenant.country) : null
    if (get('customer_phone') && !phone) errors.push('invalid_phone')
    const startAt = parseDateTime(get('start'), tenant.timezone)
    if (!startAt) errors.push('invalid_start')
    const status = get('status').toLowerCase().replace(/[\s-]/g, '_') as AppointmentStatus
    if (!APPOINTMENT_STATUSES.includes(status)) errors.push('invalid_status')
    if (startAt && status === 'completed' && startAt > now.toISOString()) errors.push('completed_in_future')
    const serviceId = get('service') ? serviceIds.get(get('service').toLowerCase()) : null
    if (serviceId === undefined) errors.push('unknown_service')
    const staffId = get('staff') ? staffIds.get(get('staff').toLowerCase()) : null
    if (staffId === undefined) errors.push('unknown_staff')
    const matches = matchCustomer(index, { externalId: get('customer_id') || null, email, phone })
    if (matches.length === 0) errors.push('customer_not_found')
    if (matches.length > 1) errors.push('ambiguous_match')
    if (errors.length) return { row, outcome: 'invalid', errors, data: null, matchId: null }

    const data: AppointmentRecord = {
      externalId: get('appointment_id').slice(0, 100) || null,
      customerExternalId: get('customer_id') || null,
      email,
      phone,
      serviceId: serviceId!,
      staffId: staffId!,
      startAt: startAt!,
      status,
      customerId: matches[0]!,
    }
    const keys = [natural(data.customerId, data.startAt, data.serviceId), ...(data.externalId ? [`x:${data.externalId}`] : [])]
    const repeated = keys.some((k) => seen.has(k))
    keys.forEach((k) => seen.add(k))
    if (repeated) return { row, outcome: 'duplicate', errors: ['duplicate_in_file'], data, matchId: null }
    // With an id in the file the id decides; without one, same customer + time + service.
    const matchId = (data.externalId && known.get(`x:${data.externalId}`)) || known.get(keys[0]!) || null
    return { row, outcome: matchId ? 'duplicate' : 'new', errors: [], data, matchId }
  })
}

export async function previewImport(env: Env, tenant: Tenant, userId: string, input: { kind: 'customers' | 'appointments'; filename: string; csv: string }, now: Date): Promise<string> {
  const index = await customerIndex(env, tenant.id)
  const rows: Validated<CustomerRecord | AppointmentRecord>[] =
    input.kind === 'customers' ? validateCustomers(tenant, input.csv, index) : await validateAppointments(env, tenant, input.csv, index, now)
  const id = newId()
  const counts = { new: 0, duplicate: 0, invalid: 0 }
  for (const r of rows) counts[r.outcome]++
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO imports (id, tenant_id, kind, filename, status, counts, created_by, created_at) VALUES (?, ?, ?, ?, 'previewed', ?, ?, ?)`,
    ).bind(id, tenant.id, input.kind, input.filename, JSON.stringify(counts), userId, now.toISOString()),
    ...chunk(rows, PAGE).map((page) =>
      env.DB.prepare(
        `INSERT INTO import_rows (tenant_id, import_id, row_number, outcome, errors, data, match_id)
         SELECT ?1, ?2, value ->> 'row', value ->> 'outcome', value -> 'errors',
           CASE WHEN json_type(value, '$.data') = 'null' THEN NULL ELSE value -> 'data' END, value ->> 'matchId'
         FROM json_each(?3)`,
      ).bind(tenant.id, id, JSON.stringify(page)),
    ),
    auditStatement(env.DB, { tenantId: tenant.id, actorId: userId, action: 'import.previewed', targetType: 'import', targetId: id, metadata: { kind: input.kind, ...counts } }),
  ])
  return id
}

interface ImportRow {
  row_number: number
  outcome: 'new' | 'duplicate' | 'invalid'
  errors: string
  data: string | null
}

export async function getImport(env: Env, tenantId: string, id: string) {
  const row = await env.DB.prepare('SELECT * FROM imports WHERE tenant_id = ? AND id = ?')
    .bind(tenantId, id)
    .first<{ id: string; kind: 'customers' | 'appointments'; status: 'previewed' | 'committed' | 'rolled_back'; created_at: string; committed_at: string | null }>()
  if (!row) throw notFound()
  return row
}

/** One transaction. Every write is conditional on the import still being a preview, so a double click is harmless. */
export async function commitImport(env: Env, tenant: Tenant, userId: string, id: string, strategy: 'skip' | 'update'): Promise<void> {
  const imp = await getImport(env, tenant.id, id)
  if (imp.status !== 'previewed') throw new ApiError(409, 'import_already_processed')
  const { results } = await env.DB.prepare('SELECT row_number, outcome, errors, data FROM import_rows WHERE tenant_id = ? AND import_id = ? ORDER BY row_number')
    .bind(tenant.id, id)
    .all<ImportRow>()
  const at = new Date().toISOString()
  const open = `EXISTS (SELECT 1 FROM imports i WHERE i.id = ?2 AND i.tenant_id = ?1 AND i.status = 'previewed')`
  const index = await customerIndex(env, tenant.id)

  // Matching is repeated now: the customer list may have changed since the preview.
  const created: { row: number; id: string; data: CustomerRecord | AppointmentRecord }[] = []
  const updated: { row: number; id: string; data: CustomerRecord | AppointmentRecord }[] = []
  const skipped: number[] = []
  const existingAppointments =
    imp.kind === 'appointments'
      ? new Map(
          (
            await env.DB.prepare('SELECT id, customer_id, service_id, start_at, external_source, external_id FROM appointments WHERE tenant_id = ?')
              .bind(tenant.id)
              .all<{ id: string; customer_id: string | null; service_id: string | null; start_at: string; external_source: string | null; external_id: string | null }>()
          ).results.flatMap((a) => [
            [`${a.customer_id}|${a.start_at}|${a.service_id ?? ''}`, a.id] as const,
            ...(a.external_source === 'csv' && a.external_id ? [[`x:${a.external_id}`, a.id] as const] : []),
          ]),
        )
      : new Map<string, string>()

  for (const r of results) {
    if (r.outcome === 'invalid' || !r.data || (JSON.parse(r.errors) as string[]).length > 0) {
      skipped.push(r.row_number)
      continue
    }
    if (imp.kind === 'customers') {
      const data = JSON.parse(r.data) as CustomerRecord
      const matches = matchCustomer(index, data)
      if (matches.length === 0) created.push({ row: r.row_number, id: newId(), data })
      else if (matches.length === 1 && strategy === 'update') updated.push({ row: r.row_number, id: matches[0]!, data })
      else skipped.push(r.row_number)
    } else {
      const data = JSON.parse(r.data) as AppointmentRecord
      const matches = matchCustomer(index, { externalId: data.customerExternalId, email: data.email, phone: data.phone })
      if (matches.length !== 1) {
        skipped.push(r.row_number)
        continue
      }
      data.customerId = matches[0]!
      const match =
        (data.externalId && existingAppointments.get(`x:${data.externalId}`)) ||
        existingAppointments.get(`${data.customerId}|${data.startAt}|${data.serviceId ?? ''}`)
      if (!match) created.push({ row: r.row_number, id: newId(), data })
      else if (strategy === 'update') updated.push({ row: r.row_number, id: match, data })
      else skipped.push(r.row_number)
    }
  }

  // All or nothing: half a list is harder to deal with than none.
  if (imp.kind === 'customers') await assertCustomersLeft(env, tenant.id, created.length)

  const each = (items: unknown[], sql: string) => chunk(items, PAGE).map((page) => env.DB.prepare(sql).bind(tenant.id, id, at, JSON.stringify(page)))
  const statements: D1PreparedStatement[] = []

  if (imp.kind === 'customers') {
    statements.push(
      ...each(
        created,
        `INSERT INTO customers (id, tenant_id, first_name, last_name, email, phone, language, birthday, notes, source, external_source, external_id, created_at, updated_at)
         SELECT value ->> 'id', ?1, value ->> '$.data.firstName', value ->> '$.data.lastName', value ->> '$.data.email', value ->> '$.data.phone',
           value ->> '$.data.language', value ->> '$.data.birthday', value ->> '$.data.notes', 'csv',
           CASE WHEN value ->> '$.data.externalId' IS NULL THEN NULL ELSE 'csv' END, value ->> '$.data.externalId', ?3, ?3
         FROM json_each(?4) WHERE ${open}`,
      ),
      ...each(
        created,
        `INSERT INTO customer_tags (tenant_id, customer_id, tag) SELECT ?1, r.value ->> 'id', t.value
         FROM json_each(?4) r, json_each(r.value, '$.data.tags') t WHERE ${open} AND ?3 IS NOT NULL`,
      ),
      ...each(
        created,
        `INSERT INTO consent_events (id, tenant_id, customer_id, channel, purpose, action, source, evidence, created_at)
         SELECT lower(hex(randomblob(16))), ?1, r.value ->> 'id', ch.value, 'marketing', 'granted', 'import', r.value ->> '$.data.consentSource', ?3
         FROM json_each(?4) r, json_each(r.value, '$.data.marketingChannels') ch WHERE ${open}`,
      ),
      ...each(
        created,
        `INSERT INTO consents (tenant_id, customer_id, channel, purpose, status, updated_at)
         SELECT ?1, r.value ->> 'id', ch.value, 'marketing', 'granted', ?3
         FROM json_each(?4) r, json_each(r.value, '$.data.marketingChannels') ch WHERE ${open}`,
      ),
      // Existing customers: remember the old values, then fill in names, language and notes. Contact details and
      // consent of an existing customer are never changed by a bulk file.
      ...each(
        updated,
        `UPDATE import_rows SET before_data = (
           SELECT json_object('firstName', c.first_name, 'lastName', c.last_name, 'language', c.language, 'birthday', c.birthday, 'notes', c.notes, 'updatedAt', c.updated_at)
           FROM customers c JOIN json_each(?4) j ON c.id = j.value ->> 'id' WHERE c.tenant_id = ?1 AND j.value ->> 'row' = import_rows.row_number)
         WHERE tenant_id = ?1 AND import_id = ?2 AND row_number IN (SELECT value ->> 'row' FROM json_each(?4)) AND ${open} AND ?3 IS NOT NULL`,
      ),
      ...each(
        updated,
        `UPDATE customers SET first_name = j.first, last_name = CASE WHEN j.last = '' THEN customers.last_name ELSE j.last END,
           language = COALESCE(j.language, customers.language), birthday = COALESCE(j.birthday, customers.birthday), notes = CASE WHEN j.notes = '' THEN customers.notes ELSE j.notes END, updated_at = ?3
         FROM (SELECT value ->> 'id' AS id, value ->> '$.data.firstName' AS first, value ->> '$.data.lastName' AS last,
                 value ->> '$.data.language' AS language, value ->> '$.data.birthday' AS birthday, value ->> '$.data.notes' AS notes FROM json_each(?4)) j
         WHERE customers.id = j.id AND customers.tenant_id = ?1 AND ${open}`,
      ),
    )
  } else {
    statements.push(
      ...each(
        created,
        `INSERT INTO appointments (id, tenant_id, customer_id, service_id, staff_id, start_at, status, source, external_source, external_id, import_id, created_at, updated_at)
         SELECT value ->> 'id', ?1, value ->> '$.data.customerId', value ->> '$.data.serviceId', value ->> '$.data.staffId', value ->> '$.data.startAt',
           value ->> '$.data.status', 'csv', CASE WHEN value ->> '$.data.externalId' IS NULL THEN NULL ELSE 'csv' END, value ->> '$.data.externalId', ?2, ?3, ?3
         FROM json_each(?4) WHERE ${open}`,
      ),
      ...each(
        updated,
        `UPDATE import_rows SET before_data = (
           SELECT json_object('serviceId', a.service_id, 'staffId', a.staff_id, 'startAt', a.start_at, 'status', a.status, 'updatedAt', a.updated_at)
           FROM appointments a JOIN json_each(?4) j ON a.id = j.value ->> 'id' WHERE a.tenant_id = ?1 AND j.value ->> 'row' = import_rows.row_number)
         WHERE tenant_id = ?1 AND import_id = ?2 AND row_number IN (SELECT value ->> 'row' FROM json_each(?4)) AND ${open} AND ?3 IS NOT NULL`,
      ),
      ...each(
        updated,
        `UPDATE appointments SET service_id = j.service, staff_id = j.staff, start_at = j.start, status = j.status, updated_at = ?3
         FROM (SELECT value ->> 'id' AS id, value ->> '$.data.serviceId' AS service, value ->> '$.data.staffId' AS staff,
                 value ->> '$.data.startAt' AS start, value ->> '$.data.status' AS status FROM json_each(?4)) j
         WHERE appointments.id = j.id AND appointments.tenant_id = ?1 AND ${open}`,
      ),
    )
  }

  const outcome = [
    ...created.map((r) => ({ row: r.row, applied: 'created', id: r.id })),
    ...updated.map((r) => ({ row: r.row, applied: 'updated', id: r.id })),
    ...skipped.map((row) => ({ row, applied: 'skipped', id: null })),
  ]
  statements.push(
    ...each(
      outcome,
      `UPDATE import_rows SET applied = j.applied, entity_id = j.id, applied_at = ?3
       FROM (SELECT value ->> 'row' AS row, value ->> 'applied' AS applied, value ->> 'id' AS id FROM json_each(?4)) j
       WHERE import_rows.row_number = j.row AND import_rows.tenant_id = ?1 AND import_rows.import_id = ?2 AND ${open}`,
    ),
    auditStatement(env.DB, {
      tenantId: tenant.id,
      actorId: userId,
      action: 'import.committed',
      targetType: 'import',
      targetId: id,
      metadata: { created: created.length, updated: updated.length, skipped: skipped.length },
    }),
    env.DB.prepare(
      `UPDATE imports SET status = 'committed', duplicate_strategy = ?, committed_at = ?, counts = json_patch(counts, ?) WHERE tenant_id = ? AND id = ? AND status = 'previewed'`,
    ).bind(strategy, at, JSON.stringify({ created: created.length, updated: updated.length, skipped: skipped.length }), tenant.id, id),
  )
  const done = await env.DB.batch(statements)
  if (done.at(-1)!.meta.changes === 0) throw new ApiError(409, 'import_already_processed')
}

/**
 * Undoes what the import did, except where someone has worked with the record since: those are kept and counted,
 * because a rollback must not destroy newer data.
 */
export async function rollbackImport(env: Env, tenant: Tenant, userId: string, id: string): Promise<{ removed: number; restored: number; kept: number }> {
  const imp = await getImport(env, tenant.id, id)
  if (imp.status !== 'committed') throw new ApiError(409, 'import_not_committed')
  if (Date.now() - Date.parse(imp.committed_at!) > ROLLBACK_DAYS * DAY_MS) throw new ApiError(409, 'rollback_expired')
  const b = (sql: string) => env.DB.prepare(sql).bind(tenant.id, id)
  const open = `EXISTS (SELECT 1 FROM imports i WHERE i.id = ?2 AND i.tenant_id = ?1 AND i.status = 'committed')`
  const rows = (applied: string) => `SELECT entity_id FROM import_rows WHERE tenant_id = ?1 AND import_id = ?2 AND applied = '${applied}'`
  const table = imp.kind === 'customers' ? 'customers' : 'appointments'
  const untouched = `updated_at = (SELECT applied_at FROM import_rows r WHERE r.import_id = ?2 AND r.tenant_id = ?1 AND r.entity_id = ${table}.id LIMIT 1)`

  const statements: D1PreparedStatement[] =
    imp.kind === 'customers'
      ? [
          b(`DELETE FROM customers WHERE tenant_id = ?1 AND id IN (${rows('created')}) AND ${untouched} AND ${open}
             AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.tenant_id = ?1 AND a.customer_id = customers.id)
             AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.tenant_id = ?1 AND m.customer_id = customers.id)
             AND NOT EXISTS (SELECT 1 FROM checkins k WHERE k.tenant_id = ?1 AND k.customer_id = customers.id)
             AND NOT EXISTS (SELECT 1 FROM consent_events e WHERE e.tenant_id = ?1 AND e.customer_id = customers.id AND e.source <> 'import')`),
          b(`UPDATE customers SET first_name = p.d ->> 'firstName', last_name = p.d ->> 'lastName', language = p.d ->> 'language',
              -- Imports from before birthdays existed do not know the old value.
              birthday = CASE WHEN json_type(p.d, '$.birthday') IS NULL THEN customers.birthday ELSE p.d ->> 'birthday' END, notes = p.d ->> 'notes', updated_at = p.d ->> 'updatedAt'
             FROM (SELECT entity_id, before_data AS d FROM import_rows WHERE tenant_id = ?1 AND import_id = ?2 AND applied = 'updated' AND before_data IS NOT NULL) p
             WHERE customers.id = p.entity_id AND customers.tenant_id = ?1 AND ${untouched} AND ${open} RETURNING id`),
        ]
      : [
          b(`DELETE FROM appointments WHERE tenant_id = ?1 AND id IN (${rows('created')}) AND ${untouched} AND ${open}
             AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.tenant_id = ?1 AND m.appointment_id = appointments.id AND m.status IN ('sent','dispatching'))
             AND NOT EXISTS (SELECT 1 FROM feedback f WHERE f.tenant_id = ?1 AND f.appointment_id = appointments.id)`),
          b(`UPDATE appointments SET service_id = p.d ->> 'serviceId', staff_id = p.d ->> 'staffId', start_at = p.d ->> 'startAt', status = p.d ->> 'status', updated_at = p.d ->> 'updatedAt'
             FROM (SELECT entity_id, before_data AS d FROM import_rows WHERE tenant_id = ?1 AND import_id = ?2 AND applied = 'updated' AND before_data IS NOT NULL) p
             WHERE appointments.id = p.entity_id AND appointments.tenant_id = ?1 AND ${untouched} AND ${open} RETURNING id`),
        ]
  statements.push(
    b(`UPDATE imports SET status = 'rolled_back', rolled_back_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE tenant_id = ?1 AND id = ?2 AND status = 'committed'`),
  )

  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM import_rows WHERE tenant_id = ? AND import_id = ? AND applied IN ('created','updated')`)
    .bind(tenant.id, id)
    .first<number>('n')
  const result = await env.DB.batch(statements)
  if (result.at(-1)!.meta.changes === 0) throw new ApiError(409, 'import_not_committed')
  // meta.changes also counts what triggers and cascades change, so rows are counted instead.
  const left = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM import_rows r JOIN ${table} t ON t.id = r.entity_id AND t.tenant_id = r.tenant_id WHERE r.tenant_id = ? AND r.import_id = ? AND r.applied = 'created'`,
  )
    .bind(tenant.id, id)
    .first<number>('n')
  const createdTotal = await env.DB.prepare(`SELECT COUNT(*) AS n FROM import_rows WHERE tenant_id = ? AND import_id = ? AND applied = 'created'`)
    .bind(tenant.id, id)
    .first<number>('n')
  const removed = (createdTotal ?? 0) - (left ?? 0)
  const restored = result[1]!.results.length
  const summary = { removed, restored, kept: (total ?? 0) - removed - restored }
  await env.DB.batch([
    env.DB.prepare(`UPDATE imports SET counts = json_patch(counts, ?) WHERE tenant_id = ? AND id = ?`).bind(JSON.stringify(summary), tenant.id, id),
    auditStatement(env.DB, { tenantId: tenant.id, actorId: userId, action: 'import.rolled_back', targetType: 'import', targetId: id, metadata: summary }),
  ])
  return summary
}
