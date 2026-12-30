import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { addressHash } from '../../src/worker/services/consent'
import { requestUrl } from '../../src/worker/services/booking-requests'
import { cleanUp, runScheduledJobs } from '../../src/worker/jobs'
import { MockMessageProvider } from '../../src/worker/providers/mock-message-provider'
import { approvedCampaign, Client, createBusiness, createCustomer, DAY, daysFromNow, expectCode, grant, run, unique, updateSettings, type Business } from './helpers'

const find = async (b: Business, q: string) => (await b.owner.ok('GET', `/customers?q=${encodeURIComponent(q)}`)).customers.map((c: { firstName: string }) => c.firstName)
const importCsv = async (b: Business, csv: string, kind = 'customers') => {
  const { id } = await b.owner.ok('POST', '/customers/imports', { kind, filename: 'file.csv', csv })
  return { id: id as string, ...(await b.owner.ok('GET', `/customers/imports/${id}`)) }
}
const commit = (b: Business, id: string, duplicateStrategy = 'skip') => b.owner.ok('POST', `/customers/imports/${id}/commit`, { duplicateStrategy })

describe('customers', () => {
  it('creates, normalizes, finds and tags', async () => {
    const b = await createBusiness()
    const { id } = await b.owner.ok('POST', '/customers', { firstName: 'Linh', lastName: 'Nguyen', email: ' Linh@Example.com ', phone: '06 1234 5678', language: 'vi', tags: ['vip', 'gel'] })
    const { customer } = await b.owner.ok('GET', `/customers/${id}`)
    expect(customer).toMatchObject({ email: 'linh@example.com', phone: '+31612345678', language: 'vi', tags: ['gel', 'vip'] })
    await createCustomer(b, { firstName: 'Other' })
    for (const q of ['linh', 'Nguyen', 'linh ngu', 'linh@ex', '0612345678', '+31 6 1234', '5678']) expect({ q, found: await find(b, q) }).toEqual({ q, found: ['Linh'] })
    expect((await b.owner.ok('GET', '/customers?tag=vip')).total).toBe(1)
  })

  it('warns about duplicates and lets the user decide', async () => {
    const b = await createBusiness()
    const { id, email } = await createCustomer(b, { firstName: 'Ann' })
    const r = await b.owner.post('/customers', { firstName: 'Anna', email: email.toUpperCase() })
    expectCode(r, 409, 'duplicate_customer')
    expect(r.body.error.details.duplicates).toEqual([{ id, name: 'Ann' }])
    await b.owner.ok('POST', '/customers', { firstName: 'Anna', email, allowDuplicate: true })
    expect((await b.owner.ok('GET', '/customers/duplicates')).groups).toHaveLength(1)
  })

  it('reports invalid contact details by field', async () => {
    const b = await createBusiness()
    const r = await b.owner.post('/customers', { firstName: 'A', email: 'nope' })
    expect(r.body.error.details).toEqual([{ path: 'email', code: 'invalid_email' }])
  })

  it('drops marketing consent when the address changes', async () => {
    const b = await createBusiness()
    const { id } = await createCustomer(b, { firstName: 'Ann' })
    await b.owner.ok('PUT', `/customers/${id}`, { firstName: 'Ann', email: `new.${unique()}@example.com` })
    const c = await b.owner.ok('GET', `/customers/${id}`)
    expect(c.consents).toEqual([])
    expect(c.consentEvents[0]).toMatchObject({ action: 'withdrawn', evidence: 'contact_detail_changed' })
  })
})

describe('CSV import', () => {
  it('validates every row and explains problems', async () => {
    const b = await createBusiness()
    const { email } = await createCustomer(b)
    const { import: imp, rows } = await importCsv(
      b,
      [
        'First Name;Last Name;Email;Phone;Language;Tags;email_marketing_consent;consent_source',
        'Good;One;good@example.com;0612345678;nl;vip|new;yes;Paper form 2026',
        ';NoName;x@example.com;;;;;',
        'Bad;Mail;not-mail;;;;;',
        'No;Contact;;;;;;',
        'Bad;Lang;l@example.com;;xx;;;',
        'No;Evidence;e@example.com;;;;yes;',
        `Existing;Person;${email};;;;;`,
        'Twice;InFile;GOOD@example.com;;;;;',
      ].join('\n'),
    )
    expect(imp.counts).toEqual({ new: 1, duplicate: 2, invalid: 5 })
    const errors = Object.fromEntries(rows.map((r: { row: number; errors: string[] }) => [r.row, r.errors]))
    expect(errors).toEqual({ 2: [], 3: ['first_name_required'], 4: ['invalid_email'], 5: ['contact_required'], 6: ['invalid_language'], 7: ['consent_source_required'], 8: [], 9: ['duplicate_in_file'] })
    // A preview changes nothing.
    expect((await b.owner.ok('GET', '/customers')).total).toBe(1)
  })

  it('refuses unusable files', async () => {
    const b = await createBusiness()
    const post = (csv: string) => b.owner.post('/customers/imports', { kind: 'customers', filename: 'f', csv })
    expectCode(await post('colour,size\nred,1'), 422, 'csv_missing_column')
    expectCode(await post('first_name,email'), 422, 'csv_empty')
    expectCode(await post('first_name,email\n"x,y@example.com'), 422, 'csv_malformed')
    expectCode(await post('email,email,first_name\na,b,c'), 422, 'csv_duplicate_columns')
    expectCode(await post('first_name,email\n' + 'a,b\n'.repeat(2001)), 422, 'csv_too_many_rows')
  })

  it('imports with consent evidence and only once', async () => {
    const b = await createBusiness()
    const { id } = await importCsv(b, 'first_name,email,tags,email_marketing_consent,consent_source\nIda,ida@example.com,vip,yes,Paper form\nJoe,joe@example.com,,,')
    await commit(b, id)
    expectCode(await b.owner.post(`/customers/imports/${id}/commit`, { duplicateStrategy: 'skip' }), 409, 'import_already_processed')
    const list = (await b.owner.ok('GET', '/customers')).customers
    expect(list.map((c: { firstName: string; tags: string[] }) => [c.firstName, c.tags])).toEqual([['Ida', ['vip']], ['Joe', []]])
    const ida = await b.owner.ok('GET', `/customers/${list[0].id}`)
    expect(ida.consentEvents).toEqual([expect.objectContaining({ source: 'import', evidence: 'Paper form', action: 'granted' })])
  })

  it('updates duplicates on request without touching contact details or consent', async () => {
    const b = await createBusiness()
    const { id, email } = await createCustomer(b, { firstName: 'Old', phone: '0611111111', consent: false })
    const imp = await importCsv(b, `first_name,last_name,email,phone,notes,email_marketing_consent,consent_source\nNew,Name,${email},0622222222,Note,yes,List`)
    await commit(b, imp.id, 'update')
    const c = await b.owner.ok('GET', `/customers/${id}`)
    expect(c.customer).toMatchObject({ firstName: 'New', lastName: 'Name', notes: 'Note', phone: '+31611111111' })
    expect(c.consents).toEqual([])
    await b.owner.ok('POST', `/customers/imports/${imp.id}/rollback`, {})
    expect((await b.owner.ok('GET', `/customers/${id}`)).customer).toMatchObject({ firstName: 'Old', lastName: '', notes: '' })
  })

  it('rolls back what was added but keeps records used since', async () => {
    const b = await createBusiness()
    const before = await createCustomer(b, { firstName: 'Before' })
    const { id } = await importCsv(b, 'first_name,email\nGone,gone@example.com\nEdited,edited@example.com\nVisited,visited@example.com')
    await commit(b, id)
    const list = (await b.owner.ok('GET', '/customers')).customers as { id: string; firstName: string }[]
    const idOf = (n: string) => list.find((c) => c.firstName === n)!.id
    await b.owner.ok('PUT', `/customers/${idOf('Edited')}`, { firstName: 'Edited', email: 'edited@example.com', notes: 'Works here' })
    await b.owner.ok('POST', `/customers/${idOf('Visited')}/appointments`, { startAt: daysFromNow(-1), status: 'completed' })
    expect(await b.owner.ok('POST', `/customers/imports/${id}/rollback`, {})).toEqual({ removed: 1, restored: 0, kept: 2 })
    expect((await b.owner.ok('GET', '/customers')).customers.map((c: { firstName: string }) => c.firstName)).toEqual(['Before', 'Edited', 'Visited'])
    expect((await b.owner.get(`/customers/${before.id}`)).status).toBe(200)
    expectCode(await b.owner.post(`/customers/imports/${id}/rollback`), 409, 'import_not_committed')
  })

  it('imports appointments, matching customers and local time', async () => {
    const b = await createBusiness()
    const { id, email } = await createCustomer(b, { phone: '0612340000' })
    const csv = [
      'appointment_id,customer_email,customer_phone,service,start,status',
      `v1,${email},,haircut,2026-01-10 14:30,completed`,
      'v2,,06 1234 0000,,10-02-2026 09:00,Completed',
      `v3,${email},,Unknown thing,2026-01-10 14:30,completed`,
      'v4,stranger@example.com,,,2026-01-10 14:30,completed',
      `v5,${email},,,${daysFromNow(3)},completed`,
      `v1,${email},,haircut,2026-01-10 14:30,completed`,
    ].join('\n')
    const imp = await importCsv(b, csv, 'appointments')
    expect(imp.import.counts).toEqual({ new: 2, duplicate: 1, invalid: 3 })
    await commit(b, imp.id)
    const { appointments } = await b.owner.ok('GET', `/customers/${id}`)
    expect(appointments.map((a: { startAt: string; serviceName: string | null }) => [a.startAt, a.serviceName])).toEqual([['2026-02-10T08:00:00.000Z', null], ['2026-01-10T13:30:00.000Z', 'Haircut']])
    // The same file again adds nothing.
    const again = await importCsv(b, csv, 'appointments')
    expect(again.import.counts).toMatchObject({ new: 0, duplicate: 3 })
    await b.owner.ok('POST', `/customers/imports/${imp.id}/rollback`, {})
    expect((await b.owner.ok('GET', `/customers/${id}`)).appointments).toEqual([])
  })

  it('counts exactly what an undone import had changed', async () => {
    const b = await createBusiness()
    const { email } = await createCustomer(b)
    const file = (status: string) => ['appointment_id,customer_email,service,start,status', ...[1, 2, 3].map((n) => `v${n},${email},haircut,2026-01-1${n} 14:30,${status}`)].join('\n')
    await commit(b, (await importCsv(b, file('completed'), 'appointments')).id)
    const { id } = await importCsv(b, file('no_show'), 'appointments')
    await b.owner.ok('POST', `/customers/imports/${id}/commit`, { duplicateStrategy: 'update' })
    await b.owner.ok('GET', '/growth/overview')
    expect(await b.owner.ok('POST', `/customers/imports/${id}/rollback`, {})).toEqual({ removed: 0, restored: 3, kept: 0 })
  })

  it('exports customers with formulas defused', async () => {
    const b = await createBusiness()
    await createCustomer(b, { firstName: '=1+1', phone: '0612345678' })
    const csv = (await b.owner.get('/customers/export.csv')).body as string
    expect(csv).toContain(`'=1+1`)
    expect(csv).toContain(`'+31612345678`)
  })
})

describe('recommendations', () => {
  it('lists due and inactive customers with reasons and skips booked ones', async () => {
    const b = await createBusiness()
    const due = await createCustomer(b, { firstName: 'Due', visits: [45] })
    const regular = await createCustomer(b, { firstName: 'Regular', visits: [106, 76, 46, 16 + 14] })
    await createCustomer(b, { firstName: 'Lost', visits: [200], consent: false })
    await createCustomer(b, { firstName: 'Fresh', visits: [5] })
    await createCustomer(b, { firstName: 'Booked', visits: [60], booking: 4 })
    const r = await b.owner.ok('GET', '/growth/recommendations')
    expect(r.actionable).toBe(true)
    const by = Object.fromEntries(r.items.map((i: { customer: { firstName: string } }) => [i.customer.firstName, i]))
    expect(Object.keys(by).sort()).toEqual(['Due', 'Lost', 'Regular'])
    expect(by.Due).toMatchObject({ action: 'rebook', channels: ['email'], customer: { id: due.id }, retention: { status: 'due', interval: { basis: 'service', days: 42 } } })
    expect(by.Regular).toMatchObject({ customer: { id: regular.id }, retention: { interval: { basis: 'personal' } } })
    expect(by.Lost).toMatchObject({ action: 'ask_consent', channels: [], retention: { status: 'inactive' } })
  })

  it('filters the customer list by return status', async () => {
    const b = await createBusiness()
    await createCustomer(b, { firstName: 'Due', visits: [45] })
    await createCustomer(b, { firstName: 'Fresh' })
    const list = async (status: string) => b.owner.ok('GET', `/customers?status=${status}`)
    expect(await list('due')).toMatchObject({ total: 1, customers: [{ firstName: 'Due' }] })
    expect(await list('no_visits')).toMatchObject({ total: 1, customers: [{ firstName: 'Fresh' }] })
    expect((await list('booked')).total).toBe(0)
  })
  it('counts only completed visits', async () => {
    const b = await createBusiness()
    await createCustomer(b, { visits: [5] })
    await createCustomer(b, { visits: [50, 6] })
    const { id } = await createCustomer(b, { booking: 3 })
    for (const status of ['cancelled', 'no_show']) await b.owner.ok('POST', `/customers/${id}/appointments`, { startAt: daysFromNow(-2), status })
    const o = await b.owner.ok('GET', '/growth/overview')
    expect(o).toMatchObject({ totalCustomers: 3, newCustomers: 1, returningCustomers: 1, completedVisits: 2, completedVisitsPrevious: 1, booked: 1 })
    // Everyone is counted in exactly one status.
    expect(o.booked + o.active + o.due + o.inactive + o.unresolved + o.noVisits).toBe(3)
    expect(o.weeks).toHaveLength(12)
    expect(o.weeks.reduce((s: number, w: { visits: number }) => s + w.visits, 0)).toBe(3)
  })
})

describe('personal data', () => {
  it('exports everything about one person', async () => {
    const b = await createBusiness()
    const { id } = await createCustomer(b, { firstName: 'Petra', visits: [50], tags: ['vip'] })
    await approvedCampaign(b)
    await run(b)
    const data = await b.owner.ok('GET', `/customers/${id}/export`)
    expect(data).toMatchObject({ customer: { first_name: 'Petra' }, tags: [{ tag: 'vip' }], consents: [{ status: 'granted' }] })
    expect(data.appointments).toHaveLength(1)
    expect(data.consentHistory).toHaveLength(1)
    expect(data.messages[0].body).toContain('Petra')
  })

  it('erases a person everywhere, keeps statistics and stays opted out', async () => {
    const b = await createBusiness()
    const csvEmail = `erase.${unique()}@example.com`
    const imp = await importCsv(b, `first_name,email\nZebedee,${csvEmail}`)
    await commit(b, imp.id)
    const id = (await b.owner.ok('GET', '/customers')).customers[0].id
    await b.owner.ok('POST', `/customers/${id}/appointments`, { startAt: daysFromNow(-50), status: 'completed' })
    await grant(b, id)
    await approvedCampaign(b)
    await run(b)
    await new Client().ok('POST', '/public/booking', { token: (await requestUrl(env, b.id, id)).split('/b/')[1], day: daysFromNow(3).slice(0, 10), part: 'any', note: 'Zebedee here' })
    expect((await b.owner.ok('GET', `/customers/${id}/export`)).bookingRequests).toMatchObject([{ note: 'Zebedee here', status: 'open' }])
    await b.owner.ok('DELETE', `/customers/${id}`)
    expectCode(await b.owner.get(`/customers/${id}`), 404, 'not_found')

    // Search every table for the name and the address.
    const { results: tables } = await env.DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`).all<{ name: string }>()
    for (const { name } of tables) {
      const { results } = await env.DB.prepare(`SELECT * FROM "${name}"`).all()
      expect({ name, leak: /Zebedee|erase\./.test(JSON.stringify(results).split(csvEmail).join('erase.')) }).toEqual({ name, leak: false })
    }
    expect((await b.owner.ok('GET', '/growth/overview')).completedVisitsPrevious).toBe(1)

    // The same address comes back through a file that claims consent: marketing stays blocked.
    const again = await importCsv(b, `first_name,email,email_marketing_consent,consent_source\nZebedee,${csvEmail},yes,Old list`)
    await commit(b, again.id)
    const preview = await b.owner.ok('POST', '/campaigns/preview', { channel: 'email', rules: {}, content: { en: { body: 'x' } } })
    expect(preview).toMatchObject({ matched: 1, eligible: 0, excluded: { suppressed: 1 } })
    expect(await env.DB.prepare('SELECT reason FROM suppressions WHERE tenant_id = ? AND address_hash = ?').bind(b.id, await addressHash(env, b.id, csvEmail)).first('reason')).toBe('deletion')
  })

  it('applies the retention period only when configured', async () => {
    const b = await createBusiness()
    const old = await createCustomer(b, { firstName: 'Old', visits: [800] })
    const oldButActive = await createCustomer(b, { firstName: 'Active', visits: [800, 20] })
    const oldButBooked = await createCustomer(b, { firstName: 'Booked', visits: [800], booking: 5 })
    await env.DB.prepare(`UPDATE customers SET created_at = '2020-01-01T00:00:00.000Z', updated_at = '2020-01-01T00:00:00.000Z' WHERE tenant_id = ?`).bind(b.id).run()
    const topOfHour = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000)
    const provider = new MockMessageProvider(env.DB)
    await runScheduledJobs(env, provider, topOfHour)
    expect((await b.owner.ok('GET', '/customers')).total).toBe(3)
    expect(await b.owner.ok('GET', '/business/privacy/preview?months=24')).toEqual({ customers: 1 })
    await updateSettings(b.id, (s) => (s.privacy.customerRetentionMonths = 24))
    await runScheduledJobs(env, provider, topOfHour)
    expect((await b.owner.get(`/customers/${old.id}`)).status).toBe(404)
    expect((await b.owner.get(`/customers/${oldButActive.id}`)).status).toBe(200)
    expect((await b.owner.get(`/customers/${oldButBooked.id}`)).status).toBe(200)
  })

  it('clears raw import data after 30 days', async () => {
    const b = await createBusiness()
    const { id } = await importCsv(b, 'first_name,email\nTemp,temp@example.com')
    await cleanUp(env, new Date(Date.now() + 31 * DAY))
    expect(await env.DB.prepare('SELECT data FROM import_rows WHERE import_id = ?').bind(id).first('data')).toBeNull()
  })
})
