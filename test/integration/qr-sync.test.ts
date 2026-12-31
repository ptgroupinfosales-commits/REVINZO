import { env } from 'cloudflare:workers'
import { applyD1Migrations } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { loadTenant } from '../../src/worker/lib/auth'
import type { SyncAdapter, SyncPage } from '../../src/worker/providers/sync-adapter'
import { runSync } from '../../src/worker/services/sync'
import { addMember, approvedCampaign, Client, createBusiness, createCustomer, DAY, daysFromNow, expectCode, messages, run, unique, type Business } from './helpers'

describe('Smart QR', () => {
  const page = async (b: Business) => (await b.owner.ok('GET', '/qr')).code as string

  it('has a permanent code and a public page with business data only', async () => {
    const b = await createBusiness('Bloom')
    const code = await page(b)
    const { settings } = await b.owner.ok('GET', '/business/settings')
    await b.owner.ok('PUT', '/business/settings', { ...settings, contact: { ...settings.contact, bookingUrl: 'https://book.example.com', phone: '+31 20 123' } })
    await b.owner.ok('PUT', '/qr', { published: true, config: { headline: 'Welcome', showBooking: true, showCheckin: true } })
    const visitor = new Client()
    const p = await visitor.ok('GET', `/public/qr/${code}`)
    expect(p).toMatchObject({ name: 'Bloom', headline: 'Welcome', bookingUrl: 'https://book.example.com', showCheckin: true })
    expect(JSON.stringify(p)).not.toContain(b.id)
    expect(p.consentText.nl).toContain('Bloom')
    await expect(env.DB.prepare(`UPDATE qr_pages SET code = 'other' WHERE tenant_id = ?`).bind(b.id).run()).rejects.toThrow(/permanent/)
    await b.owner.ok('PUT', '/qr', { published: false, config: {} })
    expect((await visitor.get(`/public/qr/${code}`)).status).toBe(404)
    expect(await page(b)).toBe(code)
  })

  it('records consent only after staff confirm the check-in', async () => {
    const b = await createBusiness()
    const staff = await addMember(b, 'staff')
    const code = await page(b)
    const email = `walkin.${unique()}@example.com`
    await new Client().ok('POST', `/public/qr/${code}/checkin`, { firstName: 'Wanda', email, language: 'nl', marketingChannels: ['email', 'sms'] })
    expect((await b.owner.ok('GET', '/customers')).total).toBe(0)
    const [checkin] = (await staff.ok('GET', '/qr/checkins')).checkins
    expect(checkin).toMatchObject({ firstName: 'Wanda', marketingChannels: ['email'], matches: [] })
    const { customerId } = await staff.ok('POST', `/qr/checkins/${checkin.id}/confirm`, { customerId: null })
    const c = await b.owner.ok('GET', `/customers/${customerId}`)
    expect(c.customer).toMatchObject({ firstName: 'Wanda', source: 'qr', language: 'nl' })
    expect(c.consentEvents).toEqual([expect.objectContaining({ channel: 'email', source: 'qr_checkin', evidence: expect.stringContaining('qr-v1/nl') })])
    expect((await staff.post(`/qr/checkins/${checkin.id}/confirm`, { customerId: null })).status).toBe(404)
  })

  it('links a returning customer without overwriting the profile', async () => {
    const b = await createBusiness()
    const { id, email } = await createCustomer(b, { firstName: 'Real', consent: false })
    const other = await createCustomer(b, { firstName: 'Other' })
    const visitor = new Client()
    // The answer is the same as for a new visitor.
    expect(await visitor.ok('POST', `/public/qr/${await page(b)}/checkin`, { firstName: 'Fake', email, language: 'en' })).toEqual({ ok: true })
    const [checkin] = (await b.owner.ok('GET', '/qr/checkins')).checkins
    expect(checkin.matches).toEqual([{ id, name: 'Real' }])
    expectCode(await b.owner.post(`/qr/checkins/${checkin.id}/confirm`, { customerId: other.id }), 409, 'contact_mismatch')
    expectCode(await b.owner.post(`/qr/checkins/${checkin.id}/confirm`, { customerId: null }), 409, 'duplicate_customer')
    await b.owner.ok('POST', `/qr/checkins/${checkin.id}/confirm`, { customerId: id })
    expect((await b.owner.ok('GET', `/customers/${id}`)).customer.firstName).toBe('Real')
  })

  it('opts an address out without revealing whether it is known', async () => {
    const b = await createBusiness()
    const { email } = await createCustomer(b)
    await approvedCampaign(b)
    const visitor = new Client()
    const code = await page(b)
    expect(await visitor.ok('POST', `/public/qr/${code}/opt-out`, { contact: email })).toEqual(await visitor.ok('POST', `/public/qr/${code}/opt-out`, { contact: 'nobody@example.com' }))
    await run(b)
    expect((await messages(b)).map((m) => m.status)).toEqual(['skipped'])
  })

  it('discards the data of a dismissed check-in', async () => {
    const b = await createBusiness()
    await new Client().ok('POST', `/public/qr/${await page(b)}/checkin`, { firstName: 'Spam', phone: '0612345678', language: 'en' })
    const [c] = (await b.owner.ok('GET', '/qr/checkins')).checkins
    await b.owner.ok('POST', `/qr/checkins/${c.id}/dismiss`, {})
    expect(await env.DB.prepare('SELECT 1 FROM checkins WHERE id = ?').bind(c.id).first()).toBeNull()
  })
})

const adapter = (pages: Partial<SyncPage>[], failAt = -1): SyncAdapter => ({
  source: 'abookbeauty_mock',
  simulated: true,
  fetchPage: async (cursor) => {
    const i = Number(cursor ?? 0)
    if (i === failAt) throw new Error('503 for jane@example.com')
    return { customers: [], appointments: [], ...pages[i], nextCursor: i + 1 < pages.length ? String(i + 1) : null }
  },
})
const syncWith = async (b: Business, a: SyncAdapter, at = new Date()) => runSync(env, (await loadTenant(env, b.id))!, a, at, null)
const lastRun = async (b: Business) => (await b.owner.ok('GET', '/sync')).runs[0]

describe('Smart Sync', () => {
  const mocked = async () => {
    const b = await createBusiness()
    await b.owner.ok('PUT', '/sync/mode', { mode: 'abookbeauty_mock' })
    return b
  }

  it('runs the mock adapter twice without duplicates and reports errors', async () => {
    const b = await mocked()
    const { id } = await b.owner.ok('POST', '/sync/run', {})
    const first = await lastRun(b)
    expect(first).toMatchObject({ id, status: 'succeeded', counts: { customersCreated: 35 } })
    expect(first.counts.errors).toBeGreaterThan(0)
    const { errors } = await b.owner.ok('GET', `/sync/runs/${id}/errors`)
    expect(errors).toEqual(expect.arrayContaining([{ type: 'customer', externalId: 'mock-c-006', code: 'invalid_email' }, { type: 'appointment', externalId: 'mock-a-broken', code: 'customer_not_found' }]))
    await b.owner.ok('POST', '/sync/run', {})
    expect((await lastRun(b)).counts).toMatchObject({ customersCreated: 0, customersUpdated: 0, appointmentsCreated: 0, appointmentsUpdated: 0 })
    expect((await b.owner.ok('GET', '/customers')).total).toBe(35)
  })

  it('links an existing customer and applies changes without importing consent', async () => {
    const b = await mocked()
    const { id, email } = await createCustomer(b, { firstName: 'Jane', consent: false })
    const start = daysFromNow(5)
    const booking = (status: string) => ({ externalId: 'a1', customerExternalId: 'c1', startAt: start, status })
    await syncWith(b, adapter([{ customers: [{ externalId: 'c1', firstName: 'Jane', email }], appointments: [booking('booked')] }]))
    expect((await b.owner.ok('GET', '/customers')).total).toBe(1)
    let c = await b.owner.ok('GET', `/customers/${id}`)
    expect(c.customer.retention.status).toBe('booked')
    expect(c.consents).toEqual([])
    await syncWith(b, adapter([{ appointments: [booking('cancelled')] }]))
    c = await b.owner.ok('GET', `/customers/${id}`)
    expect(c.appointments).toHaveLength(1)
    expect(c.appointments[0].status).toBe('cancelled')
  })

  it('does not bring an erased customer back', async () => {
    const b = await mocked()
    const data = [{ customers: [{ externalId: 'c1', firstName: 'Gone', email: 'gone@example.com' }], appointments: [{ externalId: 'a1', customerExternalId: 'c1', startAt: daysFromNow(-5), status: 'completed' }] }]
    await syncWith(b, adapter(data))
    const { id } = (await b.owner.ok('GET', '/customers')).customers[0]
    await b.owner.ok('DELETE', `/customers/${id}`)
    await syncWith(b, adapter(data))
    expect((await b.owner.ok('GET', '/customers')).total).toBe(0)
    expect((await lastRun(b)).counts.errors).toBe(0)
  })

  it('does not count a failed run as fresh and stores no upstream message', async () => {
    const b = await mocked()
    await syncWith(b, adapter([{}, {}], 1))
    const run = await lastRun(b)
    expect(run).toMatchObject({ status: 'failed', errorCode: 'source_unavailable' })
    expect(JSON.stringify(run)).not.toContain('jane@')
    expect((await b.owner.ok('GET', '/sync')).freshness.state).toBe('never')
    await syncWith(b, adapter([{}]), new Date(Date.now() - 3 * DAY))
    expect((await b.owner.ok('GET', '/sync')).freshness.state).toBe('stale')
    await syncWith(b, adapter([{}]))
    expect((await b.owner.ok('GET', '/sync')).freshness.state).toBe('fresh')
  })

  it('allows one run at a time and recovers from a dead one', async () => {
    const b = await mocked()
    const insert = (at: string) => env.DB.prepare(`INSERT INTO sync_runs (id, tenant_id, source, status, started_at) VALUES (?, ?, 'abookbeauty_mock', 'running', ?)`).bind(unique(), b.id, at).run()
    await insert(new Date().toISOString())
    expectCode(await b.owner.post('/sync/run'), 409, 'sync_already_running')
    await env.DB.prepare('UPDATE sync_runs SET started_at = ? WHERE tenant_id = ?').bind(daysFromNow(-1), b.id).run()
    expect((await b.owner.post('/sync/run')).status).toBe(200)
  })

  it('is not available in standalone mode', async () => {
    const b = await createBusiness()
    expectCode(await b.owner.post('/sync/run'), 409, 'sync_not_available')
  })
})

describe('migrations', () => {
  it('are applied, repeatable and leave a consistent database', async () => {
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
    const { results } = await env.DB.prepare('SELECT name FROM d1_migrations ORDER BY id').all<{ name: string }>()
    expect(results.map((r) => r.name)).toEqual(['0001_accounts.sql', '0002_crm.sql', '0003_messaging.sql', '0004_qr_sync.sql', '0005_job_schedule.sql', '0006_two_step_sign_in.sql', '0007_accounts_and_confirmation.sql', '0008_loyalty_referrals_experiments.sql', '0009_card_links_expiry_answers.sql', '0010_customer_stats.sql', '0011_plans.sql', '0012_lab.sql', '0013_answers_and_queue.sql', '0014_plan_catalog_and_resellers.sql', '0015_administrator_setup.sql', '0016_booking_requests.sql', '0017_email_delivery.sql'])
    expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
  })

  it('give every business table a tenant', async () => {
    const shared = new Set(['tenants', 'users', 'sessions', 'recovery_codes', 'auth_tokens', 'pending_signups', 'mock_emails', 'platform_state', 'rate_limits', 'plan_catalog', 'resellers', 'reseller_users', 'admin_invites', 'system_emails', 'email_blocks', 'd1_migrations'])
    const { results } = await env.DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`).all<{ name: string }>()
    for (const { name } of results.filter((r) => !shared.has(r.name))) {
      const columns = (await env.DB.prepare(`SELECT name FROM pragma_table_info('${name}')`).all<{ name: string }>()).results.map((c) => c.name)
      expect({ name, hasTenant: columns.includes('tenant_id') }).toEqual({ name, hasTenant: true })
    }
  })
})
