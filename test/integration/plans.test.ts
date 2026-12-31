import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { loadModules, loadTenant } from '../../src/worker/lib/auth'
import { runSync } from '../../src/worker/services/sync'
import { addMember, approvedCampaign, Client, createAdmin, createBusiness, createCustomer, daysFromNow, deliveries, expectCode, messages, PASSWORD, run, unique, type Business } from './helpers'

const setPlan = (b: Business, plan: string, validUntil: string | null = null) =>
  env.DB.prepare('INSERT INTO subscriptions (tenant_id, plan, valid_until, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO UPDATE SET plan = ?2, valid_until = ?3').bind(b.id, plan, validUntil, daysFromNow(0)).run()
const addCustomers = (b: Business, n: number) =>
  env.DB.prepare(
    `INSERT INTO customers (id, tenant_id, first_name, last_name, source, created_at, updated_at)
     WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2) SELECT ?1 || i, ?1, 'P' || i, '', 'manual', '2026', '2026' FROM n`,
  ).bind(b.id, n).run()
const count = async (b: Business, table: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = ?`).bind(b.id).first<number>('n'))!
const month = new Date().toISOString().slice(0, 7)

describe('plans', () => {
  it('leave a business without a plan everything it had', async () => {
    const b = await createBusiness()
    expect(await b.owner.ok('GET', '/business/plan')).toMatchObject({ plan: 'pilot', limits: { customers: null, members: null, messagesPerMonth: null }, validUntil: null, ended: null, requestedPlan: null, used: { customers: 0, members: 1, messagesPerMonth: 0 } })
    expect((await loadModules(env, b.id)).loyalty).toBe(true)
  })

  it('stop new customers at the limit in every way in, and delete none', async () => {
    const b = await createBusiness()
    await setPlan(b, 'free')
    await addCustomers(b, 98)
    // A list that does not fit is refused as a whole.
    const { id } = await b.owner.ok('POST', '/customers/imports', { kind: 'customers', filename: 'f.csv', csv: 'first_name,email\nA,a@example.com\nB,b@example.com\nC,c@example.com' })
    expectCode(await b.owner.post(`/customers/imports/${id}/commit`, { duplicateStrategy: 'skip' }), 409, 'plan_customers_full')
    expect(await count(b, 'customers')).toBe(98)
    // The booking system brings more than fits: two come in, the others are reported.
    await setPlan(b, 'pilot')
    await b.owner.ok('PUT', '/sync/mode', { mode: 'abookbeauty_mock' })
    await setPlan(b, 'free')
    const page = { customers: ['1', '2', '3'].map((n) => ({ externalId: n, firstName: `S${n}` })), appointments: [], nextCursor: null }
    await runSync(env, (await loadTenant(env, b.id))!, { source: 'abookbeauty_mock', simulated: true, fetchPage: () => Promise.resolve(page) }, new Date(), null)
    expect(await count(b, 'customers')).toBe(100)
    expect((await env.DB.prepare('SELECT code FROM sync_errors WHERE tenant_id = ?').bind(b.id).all()).results).toEqual([{ code: 'plan_customers_full' }])

    expectCode(await b.owner.post('/customers', { firstName: 'Late', email: '', phone: '', tags: [] }), 409, 'plan_customers_full')
    const { code } = await b.owner.ok('GET', '/qr')
    await b.owner.ok('PUT', '/qr', { published: true, config: { showCheckin: true } })
    await new Client().ok('POST', `/public/qr/${code}/checkin`, { firstName: 'Walk', email: 'walk@example.com', language: 'nl', marketingChannels: [] })
    const [checkin] = (await b.owner.ok('GET', '/qr/checkins')).checkins
    expectCode(await b.owner.post(`/qr/checkins/${checkin.id}/confirm`, { customerId: null }), 409, 'plan_customers_full')
    // The check-in waits, and existing customers can still be changed.
    expect((await b.owner.ok('GET', '/qr/checkins')).checkins).toHaveLength(1)
    await setPlan(b, 'starter')
    await b.owner.ok('POST', `/qr/checkins/${checkin.id}/confirm`, { customerId: null })
    expect(await count(b, 'customers')).toBe(101)
  })

  it('limit the team without removing anyone', async () => {
    const b = await createBusiness()
    await addMember(b, 'staff')
    const invite = (email: string) => b.owner.post('/business/team/invitations', { email, role: 'staff' })
    const pending = (await invite(`late.${unique()}@example.com`)).body.url.split('/invite/')[1]
    await setPlan(b, 'free')
    expectCode(await invite(`x.${unique()}@example.com`), 409, 'plan_members_full')
    // Sent before the plan got smaller.
    expectCode(await new Client().post('/auth/invitations/accept', { token: pending, name: 'Late', password: PASSWORD }), 409, 'plan_members_full')
    expect(await count(b, 'memberships')).toBe(2)
    await setPlan(b, 'starter')
    await new Client().ok('POST', '/auth/invitations/accept', { token: pending, name: 'Late', password: PASSWORD })
    // An open invitation takes a place, but not twice for the same person.
    const email = `one.${unique()}@example.com`
    expect([(await invite(email)).status, (await invite(email)).status, (await invite(`two.${unique()}@example.com`)).status]).toEqual([201, 201, 201])
    expectCode(await invite(`three.${unique()}@example.com`), 409, 'plan_members_full')
  })

  it('stop messages at the monthly limit and keep the rest waiting', async () => {
    const b = await createBusiness()
    for (let i = 0; i < 3; i++) await createCustomer(b)
    await setPlan(b, 'starter')
    await env.DB.prepare('INSERT INTO usage_months (tenant_id, month, messages) VALUES (?, ?, 998)').bind(b.id, month).run()
    await approvedCampaign(b)
    expect(await run(b)).toMatchObject({ sent: 2 })
    expect(await run(b)).toMatchObject({ claimed: 0, sent: 0, planLimit: true })
    expect((await b.owner.ok('GET', '/business/plan')).used.messagesPerMonth).toBe(1000)
    expect((await messages(b)).map((m) => m.status).sort()).toEqual(['queued', 'sent', 'sent'])
    await setPlan(b, 'growth')
    expect(await run(b)).toMatchObject({ sent: 1 })
    expect(await deliveries(b)).toBe(3)
  })

  it('switch modules with the plan, and an ended plan falls back without deleting anything', async () => {
    const b = await createBusiness()
    const { id } = await createCustomer(b)
    await b.owner.ok('PUT', '/loyalty/program', { active: true, pointsPerVisit: 10, referralPoints: 0, expireMonths: 0 })
    await setPlan(b, 'starter')
    expectCode(await b.owner.get('/loyalty'), 403, 'module_disabled')
    await b.owner.ok('GET', '/campaigns')
    await setPlan(b, 'growth', daysFromNow(1))
    expect((await b.owner.ok('GET', '/loyalty')).program.active).toBe(true)
    await setPlan(b, 'growth', daysFromNow(-1))
    expect(await b.owner.ok('GET', '/business/plan')).toMatchObject({ plan: 'free', ended: 'growth' })
    expectCode(await b.owner.get('/campaigns'), 403, 'module_disabled')
    await b.owner.ok('GET', `/customers/${id}`)
    const { modules } = await b.owner.ok('GET', '/business/modules')
    expect(modules.find((m: { key: string }) => m.key === 'loyalty')).toMatchObject({ enabled: false, inPlan: false })
  })

  it('are requested by the owner and decided by the platform only', async () => {
    const b = await createBusiness(`Request ${unique()}`)
    const manager = await addMember(b, 'manager')
    const staff = await addMember(b, 'staff')
    expectCode(await staff.get('/business/plan'), 403, 'forbidden')
    await manager.ok('GET', '/business/plan')
    expectCode(await manager.post('/business/plan/request', { plan: 'growth' }), 403, 'forbidden')
    expect((await b.owner.post('/business/plan/request', { plan: 'pilot' })).status).toBe(422)
    await b.owner.ok('POST', '/business/plan/request', { plan: 'growth' })
    // Asking changes nothing.
    expect(await b.owner.ok('GET', '/business/plan')).toMatchObject({ plan: 'pilot', requestedPlan: 'growth' })
    expectCode(await b.owner.post(`/platform/tenants/${b.id}/plan`, { plan: 'pro', validUntil: null }), 404, 'not_found')

    const admin = await createAdmin()
    const find = async () => (await admin.ok('GET', '/platform?requests=1')).tenants.find((t: { id: string }) => t.id === b.id)
    expect(await find()).toMatchObject({ plan: 'pilot', chosenPlan: null, requestedPlan: 'growth', members: 3, messages: 0 })
    await admin.ok('POST', `/platform/tenants/${b.id}/plan/decline`)
    expect(await find()).toBeUndefined()
    expectCode(await admin.post(`/platform/tenants/${b.id}/plan/decline`), 404, 'not_found')
    await b.owner.ok('POST', '/business/plan/request', { plan: 'starter' })
    expect((await admin.post(`/platform/tenants/${b.id}/plan`, { plan: 'starter', validUntil: '2020-01-01' })).body.error.details).toEqual([{ path: 'validUntil', code: 'in_past' }])
    const today = new Date().toISOString().slice(0, 10)
    await admin.ok('POST', `/platform/tenants/${b.id}/plan`, { plan: 'starter', validUntil: today })
    expect(await b.owner.ok('GET', '/business/plan')).toMatchObject({ plan: 'starter', ended: null, requestedPlan: null })
    expect(await find()).toBeUndefined()

    const { entries } = await admin.ok('GET', '/platform/audit')
    const mine = entries.filter((e: { businessName: string }) => e.businessName?.startsWith('Request')).map((e: { action: string }) => e.action)
    expect(mine).toEqual(['plan.changed', 'plan.requested', 'plan.declined', 'plan.requested', 'business.created'])
    expect(JSON.stringify(entries)).not.toContain('team.')
  })

  it('let an administrator find a business among many', async () => {
    const name = `Zoek${unique()}`
    await env.DB.batch(
      Array.from({ length: 30 }, (_, i) =>
        env.DB.prepare(`INSERT INTO tenants (id, name, business_type, country, timezone, default_language, created_at, updated_at) VALUES (?1, ?2, 'salon', 'NL', 'Europe/Amsterdam', 'nl', '2026', '2026')`).bind(`${name}-${i}`, `${name} 100% ${i}`),
      ),
    )
    const admin = await createAdmin()
    const first = await admin.ok('GET', `/platform?q=${name.toUpperCase()}`)
    const second = await admin.ok('GET', `/platform?q=${name}&page=2`)
    expect([first.total, first.pages, first.tenants.length, second.tenants.length]).toEqual([30, 2, 25, 5])
    expect(new Set([...first.tenants, ...second.tenants].map((t: { id: string }) => t.id)).size).toBe(30)
    // No wildcards.
    expect((await admin.ok('GET', `/platform?q=${name}%25`)).total).toBe(0)
  })
})
