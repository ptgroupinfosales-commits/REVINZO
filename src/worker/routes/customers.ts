import { Hono } from 'hono'
import { toCsv } from '../../shared/domain/csv'
import { searchMatcher } from '../../shared/domain/search'
import type { CustomerSnapshot } from '../../shared/domain/segments'
import { appointmentSchema, consentChangeSchema, customerSchema, importCommitSchema, importPreviewSchema, mergeSchema, planRequestSchema } from '../../shared/schemas'
import type { AppContext } from '../env'
import { auditStatement } from '../lib/audit'
import { allow } from '../lib/auth'
import { newId } from '../lib/crypto'
import { ApiError, notFound } from '../lib/errors'
import { readBody } from '../lib/util'
import { consentStatements } from '../services/consent'
import { askConsent } from '../services/consent-requests'
import {
  assertInTenant,
  eraseCustomer,
  exportCustomer,
  findDuplicates,
  getCustomer,
  insertCustomerStatement,
  parseContact,
  tagStatements,
  updateCustomerStatements,
} from '../services/customers'
import { commitImport, getImport, previewImport, rollbackImport } from '../services/imports'
import { mergeCustomers } from '../services/merge'
import { assertCustomersLeft } from '../services/plans'
import { CUSTOMERS, loadSnapshots, queryCustomers } from '../services/snapshots'

export const customers = new Hono<AppContext>()
const PAGE_SIZE = 25

customers.get('/', allow('customers.read'), async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 100)
  const tag = (c.req.query('tag') ?? '').slice(0, 40)
  const page = Math.max(1, Math.min(10_000, Number.parseInt(c.req.query('page') ?? '1', 10) || 1))
  const status = c.req.query('status') ?? ''
  const t = c.get('tenant')
  const where = `c.tenant_id = ?1 AND (?2 = '' OR EXISTS (SELECT 1 FROM customer_tags t WHERE t.tenant_id = ?1 AND t.customer_id = c.id AND t.tag = ?2))`
  const order = 'ORDER BY c.first_name COLLATE NOCASE, c.last_name COLLATE NOCASE, c.id'
  const from = (page - 1) * PAGE_SIZE
  const tagList = c.env.DB.prepare('SELECT tag, COUNT(*) AS count FROM customer_tags WHERE tenant_id = ? GROUP BY tag ORDER BY tag').bind(t.id)
  const answer = (list: CustomerSnapshot[], total: number, tags: D1Result) => c.json({ customers: list, total, page, pageSize: PAGE_SIZE, tags: tags.results })
  const load = (ids: string[]) => loadSnapshots(c.env, t, new Date(), ids)

  // Searching without accents cannot be done in SQL, so it reads every name.
  const search = async () => {
    const rows = await c.env.DB.prepare(`SELECT c.id, c.first_name AS firstName, c.last_name AS lastName, c.email, c.phone FROM customers c WHERE ${where} ${order}`).bind(t.id, tag).all<{ id: string; firstName: string; lastName: string; email: string | null; phone: string | null }>()
    return rows.results.filter(searchMatcher(q)).map((r) => r.id)
  }
  if (q || status) {
    let ids: string[] | null = q ? await search() : null
    if (status) {
      const [rows] = await queryCustomers(c.env, t, new Date(), [
        [
          `SELECT x.id FROM ${CUSTOMERS} x WHERE x.status = ?3 AND (?4 = '' OR EXISTS (SELECT 1 FROM customer_tags g WHERE g.tenant_id = ?1 AND g.customer_id = x.id AND g.tag = ?4)) ORDER BY x.first_name COLLATE NOCASE, x.last_name COLLATE NOCASE, x.id`,
          status,
          tag,
        ],
      ])
      const wanted = ids && new Set(ids)
      ids = rows!.map((r) => r.id as string).filter((id) => !wanted || wanted.has(id))
    }
    return answer(await load(ids!.slice(from, from + PAGE_SIZE)), ids!.length, await tagList.all())
  }
  const [rows, total, tags] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT c.id FROM customers c WHERE ${where} ${order} LIMIT ?3 OFFSET ?4`).bind(t.id, tag, PAGE_SIZE, from),
    tag ? c.env.DB.prepare(`SELECT COUNT(*) AS n FROM customers c WHERE ${where}`).bind(t.id, tag) : c.env.DB.prepare('SELECT customers AS n FROM data_versions WHERE tenant_id = ?').bind(t.id),
    tagList,
  ])
  return answer(await load((rows!.results as { id: string }[]).map((r) => r.id)), (total!.results[0] as { n: number }).n, tags!)
})

customers.post('/', allow('customers.write'), async (c) => {
  const body = await readBody(c, customerSchema)
  const t = c.get('tenant')
  const contact = parseContact(body, t.country)
  await assertInTenant(c.env, t.id, 'staff_members', body.preferredStaffId)
  if (!body.allowDuplicate) {
    const duplicates = await findDuplicates(c.env, t.id, contact)
    if (duplicates.length) throw new ApiError(409, 'duplicate_customer', { duplicates })
  }
  await assertCustomersLeft(c.env, t.id)
  const id = newId()
  await c.env.DB.batch([
    insertCustomerStatement(c.env, t.id, id, { ...body, ...contact }, 'manual'),
    ...tagStatements(c.env, t.id, id, body.tags),
    auditStatement(c.env.DB, { tenantId: t.id, actorId: c.get('user').id, action: 'customer.created', targetType: 'customer', targetId: id }),
  ])
  return c.json({ id }, 201)
})

/** Groups that share an email address or phone number. */
customers.get('/duplicates', allow('customers.read'), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT 'email' AS field, email AS value, json_group_array(json_object('id', id, 'name', trim(first_name || ' ' || last_name))) AS members
       FROM customers WHERE tenant_id = ?1 AND email IS NOT NULL GROUP BY email HAVING COUNT(*) > 1
     UNION ALL
     SELECT 'phone', phone, json_group_array(json_object('id', id, 'name', trim(first_name || ' ' || last_name)))
       FROM customers WHERE tenant_id = ?1 AND phone IS NOT NULL GROUP BY phone HAVING COUNT(*) > 1 LIMIT 100`,
  )
    .bind(c.get('tenant').id)
    .all<{ field: string; value: string; members: string }>()
  const groups = results.map((r) => ({ ...r, members: JSON.parse(r.members) as { id: string; name: string }[] }))
  // Only for the profiles shown: counting for everyone makes a large list very slow.
  const counts = await c.env.DB.prepare(
    `SELECT customer_id AS id, COUNT(*) AS n FROM appointments WHERE tenant_id = ? AND customer_id IN (SELECT value FROM json_each(?)) AND +status = 'completed' GROUP BY customer_id`,
  )
    .bind(c.get('tenant').id, JSON.stringify(groups.flatMap((g) => g.members.map((m) => m.id))))
    .all<{ id: string; n: number }>()
  const visits = new Map(counts.results.map((r) => [r.id, r.n]))
  return c.json({ groups: groups.map((g) => ({ ...g, members: g.members.map((m) => ({ ...m, visits: visits.get(m.id) ?? 0 })) })) })
})

customers.get('/export.csv', allow('customers.export'), async (c) => {
  const t = c.get('tenant')
  const snapshots = await loadSnapshots(c.env, t, new Date())
  await auditStatement(c.env.DB, { tenantId: t.id, actorId: c.get('user').id, action: 'customers.exported', metadata: { count: snapshots.length } }).run()
  const csv = toCsv([
    ['first_name', 'last_name', 'email', 'phone', 'language', 'tags', 'completed_visits', 'last_visit', 'status'],
    ...snapshots.map((s) => [s.firstName, s.lastName, s.email, s.phone, s.language, s.tags.join('|'), s.retention.visitCount, s.retention.lastVisitAt, s.retention.status]),
  ])
  return c.body('\uFEFF' + csv, 200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="revinzo-customers.csv"',
    'Cache-Control': 'no-store',
  })
})

// --- Imports ---

customers.get('/imports', allow('customers.import'), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, kind, filename, status, counts, created_at AS createdAt, committed_at AS committedAt FROM imports WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 50`,
  )
    .bind(c.get('tenant').id)
    .all<{ counts: string }>()
  return c.json({ imports: results.map((r) => ({ ...r, counts: JSON.parse(r.counts) as unknown })) })
})

customers.post('/imports', allow('customers.import'), async (c) => {
  const body = await readBody(c, importPreviewSchema)
  return c.json({ id: await previewImport(c.env, c.get('tenant'), c.get('user').id, body, new Date()) }, 201)
})

customers.get('/imports/:id', allow('customers.import'), async (c) => {
  const t = c.get('tenant').id
  const id = c.req.param('id')
  await getImport(c.env, t, id)
  const [head, rows] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT id, kind, filename, status, counts, created_at AS createdAt, committed_at AS committedAt FROM imports WHERE tenant_id = ? AND id = ?').bind(t, id),
    // Problems first: those are what someone reviews.
    c.env.DB.prepare(
      `SELECT row_number AS row, outcome, errors, applied, trim(COALESCE(data ->> 'firstName', data ->> 'email', data ->> 'phone', '') || ' ' || COALESCE(data ->> 'lastName', data ->> 'startAt', '')) AS label
       FROM import_rows WHERE tenant_id = ? AND import_id = ? ORDER BY CASE outcome WHEN 'invalid' THEN 0 WHEN 'duplicate' THEN 1 ELSE 2 END, row_number LIMIT 200`,
    ).bind(t, id),
  ])
  const h = head!.results[0] as { counts: string }
  return c.json({
    import: { ...h, counts: JSON.parse(h.counts) as unknown },
    rows: (rows!.results as { errors: string }[]).map((r) => ({ ...r, errors: JSON.parse(r.errors) as unknown })),
  })
})

customers.post('/imports/:id/commit', allow('customers.import'), async (c) => {
  const { duplicateStrategy } = await readBody(c, importCommitSchema)
  await commitImport(c.env, c.get('tenant'), c.get('user').id, c.req.param('id'), duplicateStrategy)
  return c.json({ ok: true })
})

customers.post('/imports/:id/rollback', allow('customers.import'), async (c) =>
  c.json(await rollbackImport(c.env, c.get('tenant'), c.get('user').id, c.req.param('id'))),
)

// --- Requests for a visit ---

customers.get('/requests', allow('customers.read'), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.customer_id AS customerId, trim(u.first_name || ' ' || u.last_name) AS customerName, u.phone, u.email, r.service_id AS serviceId, s.name AS serviceName, r.day, r.part, r.note, r.created_at AS createdAt
     FROM booking_requests r JOIN customers u ON u.tenant_id = r.tenant_id AND u.id = r.customer_id LEFT JOIN services s ON s.tenant_id = r.tenant_id AND s.id = r.service_id
     WHERE r.tenant_id = ? AND r.status = 'open' ORDER BY r.day, r.created_at LIMIT 200`,
  )
    .bind(c.get('tenant').id)
    .all()
  return c.json({ requests: results })
})

/** Closing the request and adding the visit happen together, so two people cannot plan the same one twice. */
customers.post('/requests/:id/plan', allow('visits.write'), async (c) => {
  const a = await readBody(c, planRequestSchema)
  const t = c.get('tenant').id
  const requestId = c.req.param('id')
  await assertInTenant(c.env, t, 'services', a.serviceId)
  await assertInTenant(c.env, t, 'staff_members', a.staffId)
  const at = new Date().toISOString()
  if (a.startAt <= at) throw new ApiError(422, 'validation_failed', [{ path: 'startAt', code: 'must_be_future' }])
  const id = newId()
  const [added] = await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO appointments (id, tenant_id, customer_id, service_id, staff_id, start_at, status, source, created_at, updated_at)
       SELECT ?1, tenant_id, customer_id, ?4, ?5, ?6, 'booked', 'manual', ?7, ?7 FROM booking_requests WHERE tenant_id = ?2 AND id = ?3 AND status = 'open' RETURNING id`,
    ).bind(id, t, requestId, a.serviceId, a.staffId, a.startAt, at),
    c.env.DB.prepare(`UPDATE booking_requests SET status = 'planned', closed_at = ? WHERE tenant_id = ? AND id = ? AND status = 'open'`).bind(at, t, requestId),
  ])
  if (added!.results.length === 0) throw new ApiError(409, 'request_closed')
  await auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'booking.planned', targetType: 'appointment', targetId: id }).run()
  return c.json({ id }, 201)
})

customers.post('/requests/:id/decline', allow('visits.write'), async (c) => {
  const t = c.get('tenant').id
  const id = c.req.param('id')
  const r = await c.env.DB.prepare(`UPDATE booking_requests SET status = 'declined', closed_at = ? WHERE tenant_id = ? AND id = ? AND status = 'open'`).bind(new Date().toISOString(), t, id).run()
  if (r.meta.changes === 0) throw new ApiError(409, 'request_closed')
  await auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'booking.declined', targetType: 'booking_request', targetId: id }).run()
  return c.json({ ok: true })
})

// --- One customer ---

customers.get('/:id', allow('customers.read'), async (c) => {
  const t = c.get('tenant')
  const id = c.req.param('id')
  const row = await getCustomer(c.env, t.id, id)
  const [appointments, consents, events, messages, feedback, requests] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT a.id, a.start_at AS startAt, a.status, a.source, a.service_id AS serviceId, a.staff_id AS staffId, s.name AS serviceName, m.name AS staffName FROM appointments a
       LEFT JOIN services s ON s.tenant_id = a.tenant_id AND s.id = a.service_id LEFT JOIN staff_members m ON m.tenant_id = a.tenant_id AND m.id = a.staff_id
       WHERE a.tenant_id = ? AND a.customer_id = ? ORDER BY a.start_at DESC LIMIT 200`,
    ).bind(t.id, id),
    c.env.DB.prepare('SELECT channel, purpose, status, updated_at AS updatedAt FROM consents WHERE tenant_id = ? AND customer_id = ?').bind(t.id, id),
    c.env.DB.prepare('SELECT channel, purpose, action, source, evidence, created_at AS createdAt, confirmed_at AS confirmedAt FROM consent_events WHERE tenant_id = ? AND customer_id = ? ORDER BY created_at DESC LIMIT 50').bind(t.id, id),
    c.env.DB.prepare('SELECT id, kind, channel, status, reason, subject, created_at AS createdAt FROM messages WHERE tenant_id = ? AND customer_id = ? ORDER BY created_at DESC LIMIT 50').bind(t.id, id),
    c.env.DB.prepare('SELECT rating, comment, created_at AS createdAt FROM feedback WHERE tenant_id = ? AND customer_id = ? ORDER BY created_at DESC').bind(t.id, id),
    c.env.DB.prepare('SELECT created_at AS createdAt, expires_at AS expiresAt FROM consent_requests WHERE tenant_id = ? AND customer_id = ? AND expires_at > ?').bind(t.id, id, new Date().toISOString()),
  ])
  const [snapshot] = await loadSnapshots(c.env, t, new Date(), [id])
  return c.json({
    customer: { ...snapshot, birthday: row.birthday, notes: row.notes, source: row.source, updatedAt: row.updated_at },
    appointments: appointments!.results,
    consents: consents!.results,
    consentEvents: events!.results,
    consentRequest: requests!.results[0] ?? null,
    messages: messages!.results,
    feedback: feedback!.results,
  })
})

customers.put('/:id', allow('customers.write'), async (c) => {
  const body = await readBody(c, customerSchema)
  const t = c.get('tenant')
  const before = await getCustomer(c.env, t.id, c.req.param('id'))
  const contact = parseContact(body, t.country)
  await assertInTenant(c.env, t.id, 'staff_members', body.preferredStaffId)
  if (!body.allowDuplicate) {
    const duplicates = await findDuplicates(c.env, t.id, contact, before.id)
    if (duplicates.length) throw new ApiError(409, 'duplicate_customer', { duplicates })
  }
  await c.env.DB.batch([
    ...(await updateCustomerStatements(c.env, t.id, before, { ...body, ...contact }, c.get('user').id)),
    ...tagStatements(c.env, t.id, before.id, body.tags),
    auditStatement(c.env.DB, { tenantId: t.id, actorId: c.get('user').id, action: 'customer.updated', targetType: 'customer', targetId: before.id }),
  ])
  return c.json({ ok: true })
})

customers.post('/:id/merge', allow('customers.merge'), async (c) => {
  const { otherId } = await readBody(c, mergeSchema)
  await mergeCustomers(c.env, c.get('tenant'), c.req.param('id'), otherId, c.get('user').id)
  return c.json({ ok: true })
})

customers.delete('/:id', allow('customers.delete'), async (c) => {
  await eraseCustomer(c.env, c.get('tenant'), c.req.param('id'), { id: c.get('user').id, type: 'user', reason: 'request' })
  return c.json({ ok: true })
})

customers.get('/:id/export', allow('customers.export'), async (c) => {
  const t = c.get('tenant').id
  const id = c.req.param('id')
  const data = await exportCustomer(c.env, t, id)
  await auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'customer.data_exported', targetType: 'customer', targetId: id }).run()
  c.header('Content-Disposition', 'attachment; filename="customer-data.json"')
  return c.json(data)
})

customers.post('/:id/consents', allow('consent.write'), async (c) => {
  const body = await readBody(c, consentChangeSchema)
  const tenant = c.get('tenant')
  const t = tenant.id
  const customer = await getCustomer(c.env, t, c.req.param('id'))
  if (body.action === 'granted' && !(body.channel === 'email' ? customer.email : customer.phone)) throw new ApiError(409, 'no_address_for_channel')
  const asked =
    body.action === 'granted' && body.purpose === 'marketing'
      ? await askConsent(c.env, { tenant, customer, channels: [body.channel], source: 'staff', evidence: body.evidence, actorId: c.get('user').id })
      : null
  if (asked?.blocked.length) throw new ApiError(409, 'opted_out_by_customer')
  if (asked && !asked.statements.length) return c.json({ ok: true, pending: false })
  const pending = (asked?.pending.length ?? 0) > 0
  await c.env.DB.batch([
    ...(asked?.statements ?? (await consentStatements(c.env, { tenantId: t, customerId: customer.id, contact: customer, source: 'staff', actorId: c.get('user').id, ...body }))),
    auditStatement(c.env.DB, {
      tenantId: t,
      actorId: c.get('user').id,
      action: pending ? 'consent.requested' : `consent.${body.action}`,
      targetType: 'customer',
      targetId: customer.id,
      metadata: { channel: body.channel, purpose: body.purpose },
    }),
  ])
  if (asked) c.executionCtx.waitUntil(asked.notify())
  return c.json({ ok: true, pending })
})

const checkCompleted = (a: { startAt: string; status: string }) => {
  if (a.status === 'completed' && a.startAt > new Date().toISOString()) {
    throw new ApiError(422, 'validation_failed', [{ path: 'startAt', code: 'completed_in_future' }])
  }
}

customers.post('/:id/appointments', allow('visits.write'), async (c) => {
  const a = await readBody(c, appointmentSchema)
  checkCompleted(a)
  const t = c.get('tenant').id
  const customer = await getCustomer(c.env, t, c.req.param('id'))
  await assertInTenant(c.env, t, 'services', a.serviceId)
  await assertInTenant(c.env, t, 'staff_members', a.staffId)
  const id = newId()
  const at = new Date().toISOString()
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO appointments (id, tenant_id, customer_id, service_id, staff_id, start_at, status, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?)`,
    ).bind(id, t, customer.id, a.serviceId, a.staffId, a.startAt, a.status, at, at),
    auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'appointment.created', targetType: 'appointment', targetId: id, metadata: { status: a.status } }),
  ])
  return c.json({ id }, 201)
})

customers.put('/:id/appointments/:appointmentId', allow('visits.write'), async (c) => {
  const a = await readBody(c, appointmentSchema)
  checkCompleted(a)
  const t = c.get('tenant').id
  const id = c.req.param('appointmentId')
  await assertInTenant(c.env, t, 'services', a.serviceId)
  await assertInTenant(c.env, t, 'staff_members', a.staffId)
  const r = await c.env.DB.prepare(
    'UPDATE appointments SET service_id = ?, staff_id = ?, start_at = ?, status = ?, updated_at = ? WHERE tenant_id = ? AND customer_id = ? AND id = ?',
  )
    .bind(a.serviceId, a.staffId, a.startAt, a.status, new Date().toISOString(), t, c.req.param('id'), id)
    .run()
  if (r.meta.changes === 0) throw notFound()
  await auditStatement(c.env.DB, { tenantId: t, actorId: c.get('user').id, action: 'appointment.updated', targetType: 'appointment', targetId: id, metadata: { status: a.status } }).run()
  return c.json({ ok: true })
})
