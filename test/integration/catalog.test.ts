import { env } from 'cloudflare:workers'
import { afterEach, describe, expect, it } from 'vitest'
import { addMember, addResellerUser, adminProof, Client, createAdmin, createBusiness, createCustomer, daysFromNow, emailOf, expectCode, linkFor, PASSWORD, signupBody, unique, withTwoStep, type Business } from './helpers'

const entries = async (admin: Client) => (await admin.ok('GET', '/platform/plans')).plans as Record<string, never>[]
const entry = async (admin: Client, plan: string) => (await entries(admin)).find((p) => p.plan === plan)! as unknown as Record<string, unknown> & { revision: number; modules: string[] }
const assign = (admin: Client, b: Business, body: object) => admin.post(`/platform/tenants/${b.id}/plan`, { validUntil: null, ...body })
const inDays = (n: number) => daysFromNow(n).slice(0, 10)

let original: Record<string, unknown>[] | null = null
afterEach(async () => {
  if (original) {
    await env.DB.batch([
      ...original.map((r) =>
        env.DB.prepare('UPDATE plan_catalog SET price_month = ?, price_year = ?, customers = ?, members = ?, messages_per_month = ?, modules = ?, offered = ? WHERE plan = ?').bind(r.price_month, r.price_year, r.customers, r.members, r.messages_per_month, r.modules, r.offered, r.plan),
      ),
      env.DB.prepare('UPDATE platform_state SET trial_plan = NULL, trial_days = 30'),
    ])
  }
  original = null
})
const remember = async () => (original = (await env.DB.prepare('SELECT * FROM plan_catalog').all()).results)

describe('the list of plans', () => {
  it('starts with the provisional prices and the limits the app already had', async () => {
    const { plans } = await (await createBusiness()).owner.ok('GET', '/business/plan')
    expect(plans.map((p: Record<string, unknown>) => [p.plan, p.priceMonth, p.priceYear, p.customers, p.members, p.messagesPerMonth])).toEqual([
      ['free', 0, null, 100, 2, 100],
      ['starter', 1900, 19000, 1000, 5, 1000],
      ['growth', 3900, 39000, 10000, 15, 10000],
      ['pro', 7900, 79000, null, null, 50000],
    ])
  })

  it('is changed by a platform administrator only, counts at once and leaves a trace', async () => {
    await remember()
    const [admin, b] = [await createAdmin(), await createBusiness()]
    const starter = await entry(admin, 'starter')
    expectCode(await b.owner.put('/platform/plans/starter', starter), 404, 'not_found')
    expectCode(await b.owner.get('/platform/plans'), 404, 'not_found')
    await assign(admin, b, { plan: 'starter' })
    await createCustomer(b)
    await admin.ok('PUT', '/platform/plans/starter', { ...starter, priceMonth: 2150, customers: 1, modules: ['growth', 'loyalty', 'qr', 'analytics'] })
    expect(await b.owner.ok('GET', '/business/plan')).toMatchObject({ limits: { customers: 1 }, price: 1900 })
    expectCode(await b.owner.post('/customers', { firstName: 'Late', email: '', phone: '', tags: [] }), 409, 'plan_customers_full')
    // The features of the plan follow as well.
    await b.owner.ok('GET', '/loyalty')
    expectCode(await b.owner.get('/care/rules'), 403, 'module_disabled')
    // Somebody with an old page does not overwrite this.
    expectCode(await admin.put('/platform/plans/starter', starter), 409, 'changed_meanwhile')
    const [last] = (await admin.ok('GET', '/platform/audit')).entries.filter((e: { action: string }) => e.action === 'catalog.changed')
    expect(last.metadata).toMatchObject({ plan: 'starter', before: { priceMonth: 1900, customers: 1000 }, after: { priceMonth: 2150, customers: 1 } })
  })

  it('refuses what cannot work', async () => {
    await remember()
    const admin = await createAdmin()
    const [free, growth] = [await entry(admin, 'free'), await entry(admin, 'growth')]
    const code = async (plan: string, body: object) => (await admin.put(`/platform/plans/${plan}`, body)).body.error.details?.[0]
    expect(await code('free', { ...free, priceMonth: 100 })).toEqual({ path: 'priceMonth', code: 'free_has_no_price' })
    expect(await code('growth', { ...growth, modules: ['referral'] })).toEqual({ path: 'modules', code: 'module_needs_other' })
    for (const wrong of [{ priceMonth: -1 }, { priceMonth: 1.5 }, { customers: 0 }, { members: 1e12 }, { messagesPerMonth: '5' }, { modules: ['nothing'] }]) expect((await admin.put('/platform/plans/growth', { ...growth, ...wrong })).status).toBe(422)
    for (const plan of ['pilot', 'x']) expectCode(await admin.put(`/platform/plans/${plan}`, growth), 404, 'not_found')
    // Not built, so never part of a plan, whatever is sent.
    await admin.ok('PUT', '/platform/plans/growth', { ...growth, modules: [...growth.modules, 'whitelabel'] })
    expect((await entry(admin, 'growth')).modules).not.toContain('whitelabel')
    expect((await entry(admin, 'growth')).revision).toBe(growth.revision + 1)
  })

  it('hides a plan that is no longer offered, except from who has it', async () => {
    await remember()
    const [admin, has, wants] = [await createAdmin(), await createBusiness(), await createBusiness()]
    await assign(admin, has, { plan: 'starter' })
    await admin.ok('PUT', '/platform/plans/starter', { ...(await entry(admin, 'starter')), offered: false, priceYear: null })
    const seen = async (b: Business) => (await b.owner.ok('GET', '/business/plan')).plans.map((p: { plan: string }) => p.plan)
    expect([await seen(has), await seen(wants)]).toEqual([['free', 'starter', 'growth', 'pro'], ['free', 'growth', 'pro']])
    expectCode(await wants.owner.post('/business/plan/request', { plan: 'starter' }), 409, 'plan_not_offered')
    expectCode(await wants.owner.post('/business/plan/request', { plan: 'free', period: 'year' }), 409, 'plan_not_offered')
  })
})

describe('a subscription', () => {
  it('keeps the agreed price, for a month or a year', async () => {
    const [admin, b] = [await createAdmin(), await createBusiness(`Sub ${unique()}`)]
    await b.owner.ok('POST', '/business/plan/request', { plan: 'growth', period: 'year' })
    const find = async (query = 'requests=1') => (await admin.ok('GET', `/platform?${query}`)).tenants.find((t: { id: string }) => t.id === b.id)
    expect(await find()).toMatchObject({ requestedPlan: 'growth', requestedPeriod: 'year' })
    const money = async () => (await admin.ok('GET', '/platform')).money as { paying: number; perMonth: number }
    const before = await money()
    await assign(admin, b, { plan: 'growth', period: 'year' }).then((r) => expect(r.status).toBe(200))
    expect(await b.owner.ok('GET', '/business/plan')).toMatchObject({ plan: 'growth', price: 39000, period: 'year', trial: false })
    expect(await money()).toEqual({ paying: before.paying + 1, perMonth: before.perMonth + 3250 })
    // A special price.
    await assign(admin, b, { plan: 'growth', price: 2500, validUntil: inDays(5) })
    expect(await b.owner.ok('GET', '/business/plan')).toMatchObject({ price: 2500, period: 'month' })
    expect(await find('ending=1')).toMatchObject({ price: 2500 })
    await assign(admin, b, { plan: 'growth', price: 2500, validUntil: inDays(40) })
    expect(await find('ending=1')).toBeUndefined()
    // The free plan and the pilot never cost anything.
    await assign(admin, b, { plan: 'free', price: 900 })
    expect((await b.owner.ok('GET', '/business/plan')).price).toBe(0)
    const { entries: history } = await admin.ok('GET', `/platform/tenants/${b.id}/plan/history`)
    expect(history.map((h: { metadata: { price?: number } }) => h.metadata.price)).toEqual([0, 2500, 2500, 39000, undefined])
    expectCode(await admin.get('/platform/tenants/nobody/plan/history'), 404, 'not_found')
  })

  it('is free during a trial, which needs an end and then becomes the free plan', async () => {
    const [admin, b] = [await createAdmin(), await createBusiness()]
    expect((await assign(admin, b, { plan: 'pro', trial: true })).body.error.details).toEqual([{ path: 'validUntil', code: 'trial_needs_end' }])
    await assign(admin, b, { plan: 'pro', trial: true, validUntil: inDays(3), price: 7900 })
    expect(await b.owner.ok('GET', '/business/plan')).toMatchObject({ plan: 'pro', trial: true, price: 0 })
    await env.DB.prepare('UPDATE subscriptions SET valid_until = ? WHERE tenant_id = ?').bind(daysFromNow(-1), b.id).run()
    expect(await b.owner.ok('GET', '/business/plan')).toMatchObject({ plan: 'free', ended: 'pro', limits: { customers: 100 } })
  })

  it('starts by itself for new businesses once an administrator chose that, and only for those', async () => {
    await remember()
    const [admin, old] = [await createAdmin(), await createBusiness()]
    expect((await old.owner.ok('GET', '/business/plan')).plan).toBe('pilot')
    expect((await admin.put('/platform/trial', { plan: 'free', days: 14 })).status).toBe(422)
    await admin.ok('PUT', '/platform/trial', { plan: 'growth', days: 14 })
    const young = await createBusiness()
    const d = await young.owner.ok('GET', '/business/plan')
    expect(d).toMatchObject({ plan: 'growth', trial: true, price: 0 })
    // Fourteen whole days after today.
    expect(d.validUntil.slice(0, 10)).toBe(inDays(15))
    expect((await old.owner.ok('GET', '/business/plan')).plan).toBe('pilot')
    // One person gets one trial, also after closing the business that had it.
    const next = { name: 'Second', businessType: 'salon', country: 'NL', timezone: 'Europe/Amsterdam', defaultLanguage: 'en' }
    await young.owner.ok('POST', '/auth/businesses', next)
    expect(await young.owner.ok('GET', '/business/plan')).toMatchObject({ plan: 'free', trial: false, validUntil: null })
    await young.owner.ok('POST', '/business/delete', { name: 'Second', password: PASSWORD })
    await young.owner.ok('POST', '/auth/switch', { tenantId: young.id })
    const first = (await young.owner.ok('GET', '/auth/me')).business.name as string
    await young.owner.ok('POST', '/auth/businesses', { ...next, name: 'Third' })
    const third = (await young.owner.ok('GET', '/auth/me')).business.id as string
    await young.owner.ok('POST', '/auth/switch', { tenantId: young.id })
    await young.owner.ok('POST', '/business/delete', { name: first, password: PASSWORD })
    await young.owner.ok('POST', '/auth/switch', { tenantId: third })
    await young.owner.ok('POST', '/auth/businesses', { ...next, name: 'Fourth' })
    expect(await young.owner.ok('GET', '/business/plan')).toMatchObject({ plan: 'free', trial: false })
    // An owner from before the trials existed still has theirs.
    await old.owner.ok('POST', '/auth/businesses', next)
    expect(await old.owner.ok('GET', '/business/plan')).toMatchObject({ plan: 'growth', trial: true })
    await old.owner.ok('POST', '/auth/switch', { tenantId: old.id })
    expectCode(await old.owner.put('/platform/trial', { plan: null, days: 1 }), 404, 'not_found')
  })

  it('cannot go over a limit when several people save at the same moment', async () => {
    const [admin, b] = [await createAdmin(), await createBusiness()]
    await assign(admin, b, { plan: 'free' })
    await env.DB.prepare(
      `INSERT INTO customers (id, tenant_id, first_name, last_name, source, created_at, updated_at)
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 97) SELECT ?1 || i, ?1, 'P' || i, '', 'manual', '2026', '2026' FROM n`,
    ).bind(b.id).run()
    const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => b.owner.post('/customers', { firstName: `C${i}`, email: '', phone: '', tags: [], allowDuplicate: true })))
    expect(answers.map((a) => a.status).sort()).toEqual([201, 201, 201, ...Array<number>(9).fill(409)])
    expect(answers.filter((a) => a.status === 409).every((a) => a.body.error.code === 'plan_customers_full')).toBe(true)
    // Straight into the database the limit counts too, and the answer stays readable.
    await expect(createDirect(b)).rejects.toThrow('plan_customers_full')
    const [one, two] = [await invite(b), await invite(b)]
    const joined = await Promise.all([one, two].map((token) => new Client().post('/auth/invitations/accept', { token, name: 'N', password: PASSWORD })))
    expect(joined.map((j) => j.status).sort()).toEqual([200, 409])
  })
})
const createDirect = (b: Business) => env.DB.prepare(`INSERT INTO customers (id, tenant_id, first_name, last_name, source, created_at, updated_at) VALUES (?, ?, 'X', '', 'manual', '2026', '2026')`).bind(unique(), b.id).run()
/** Two open invitations for one free place, as they can be left over from a larger plan. */
const invite = async (b: Business) => {
  await env.DB.prepare(`UPDATE subscriptions SET plan = 'pro' WHERE tenant_id = ?`).bind(b.id).run()
  const { url } = await b.owner.ok('POST', '/business/team/invitations', { email: `i.${unique()}@example.com`, role: 'staff' })
  await env.DB.prepare(`UPDATE subscriptions SET plan = 'free' WHERE tenant_id = ?`).bind(b.id).run()
  return url.split('/invite/')[1] as string
}

/** A reseller with one person who has two-step sign-in and a business of their own. */
async function createReseller(admin: Client, body: object = {}) {
  const person = await createBusiness('Reseller office')
  await withTwoStep(person)
  const { id } = await admin.ok('POST', '/platform/resellers', { name: `R ${unique()}`, commissionPercent: 20, commissionMonths: 12, ...body })
  expect((await addResellerUser(admin, id, await emailOf(person.owner))).status).toBe(201)
  const { code } = await admin.ok('GET', `/platform/resellers/${id}`)
  return { id: id as string, code: code as string, person, area: () => person.owner.ok('GET', '/reseller') }
}

describe('resellers', () => {
  it('see plan and price of their own businesses, and nothing else', async () => {
    const admin = await createAdmin()
    const [r, other] = [await createReseller(admin), await createReseller(admin)]
    const b = await createBusiness(`Linked ${unique()}`)
    const { email } = await createCustomer(b, { firstName: 'Secretperson' })
    expectCode(await b.owner.post('/business/reseller', { code: 'not-a-code' }), 422, 'validation_failed')
    await b.owner.ok('POST', '/business/reseller', { code: r.code })
    expectCode(await b.owner.post('/business/reseller', { code: other.code }), 409, 'reseller_already')
    await assign(admin, b, { plan: 'growth' })
    const seen = await r.area()
    expect(seen).toMatchObject({ total: 780, businesses: [{ id: b.id, plan: 'growth', price: 3900, commission: 780, own: false }] })
    expect(Object.keys(seen.businesses[0]).sort()).toEqual(['active', 'commission', 'id', 'linkedAt', 'name', 'own', 'period', 'plan', 'price', 'trial', 'validUntil'])
    expect(JSON.stringify(seen)).not.toMatch(new RegExp(`Secretperson|${email}|${await emailOf(b.owner)}`))
    expect((await other.area()).businesses).toEqual([])
    // Being a reseller opens no door into the business or the platform.
    expectCode(await r.person.owner.post('/auth/switch', { businessId: b.id }), 404, 'not_found')
    for (const path of ['/platform', '/platform/resellers', `/platform/resellers/${r.id}`]) expectCode(await r.person.owner.get(path), 404, 'not_found')
    expectCode(await b.owner.get('/reseller'), 404, 'not_found')
    expectCode(await new Client().get('/reseller'), 401, 'not_signed_in')
    // The business leaves, and the reseller sees nothing any more.
    await b.owner.ok('DELETE', '/business/reseller')
    expectCode(await b.owner.delete('/business/reseller'), 404, 'not_found')
    expect((await r.area()).businesses).toEqual([])
    expect((await b.owner.ok('GET', '/business/plan')).reseller).toBeNull()
  })

  it('are chosen and left by owners only', async () => {
    const r = await createReseller(await createAdmin())
    const b = await createBusiness()
    for (const role of ['manager', 'staff'] as const) {
      const m = await addMember(b, role)
      expectCode(await m.post('/business/reseller', { code: r.code }), 403, 'forbidden')
      expectCode(await m.delete('/business/reseller'), 403, 'forbidden')
    }
  })

  it('bring new businesses with a link', async () => {
    const admin = await createAdmin()
    const r = await createReseller(admin)
    expect(await new Client().ok('GET', `/auth/reseller/${r.code}`)).toEqual({ name: (await r.area()).name })
    expectCode(await new Client().get('/auth/reseller/nothing-here'), 404, 'not_found')
    const c = new Client()
    const email = `new.${unique()}@example.com`
    expect((await c.post('/auth/signup', { ...signupBody(email), resellerCode: 'nothing-here' })).body.error.details).toEqual([{ path: 'resellerCode', code: 'reseller_unknown' }])
    await c.ok('POST', '/auth/signup', { ...signupBody(email), resellerCode: r.code })
    // The link was replaced before the person confirmed: the account still starts, without the reseller.
    const token = await linkFor(email, 'signup', 'confirm-signup')
    await admin.ok('POST', `/platform/resellers/${r.id}/code`)
    await c.ok('POST', '/auth/signup/confirm', { token, password: PASSWORD })
    expect((await r.area()).businesses).toHaveLength(0)
    const { code } = await r.area()
    expect(code).not.toBe(r.code)
    const second = new Client()
    const address = `new.${unique()}@example.com`
    await second.ok('POST', '/auth/signup', { ...signupBody(address), resellerCode: code })
    await second.ok('POST', '/auth/signup/confirm', { token: await linkFor(address, 'signup', 'confirm-signup'), password: PASSWORD })
    expect((await r.area()).businesses).toHaveLength(1)
  })

  it('get an estimate that leaves out trials, own businesses, ended plans and the time after the agreed months', async () => {
    const admin = await createAdmin()
    const r = await createReseller(admin)
    const total = async () => (await r.area()).total as number
    await r.person.owner.ok('POST', '/business/reseller', { code: r.code })
    await assign(admin, r.person, { plan: 'pro' })
    expect((await r.area()).businesses[0]).toMatchObject({ own: true, commission: 0 })
    const b = await createBusiness()
    await b.owner.ok('POST', '/business/reseller', { code: r.code })
    expect(await total()).toBe(0)
    await assign(admin, b, { plan: 'pro', trial: true, validUntil: inDays(5) })
    expect(await total()).toBe(0)
    await assign(admin, b, { plan: 'starter', period: 'year' })
    expect(await total()).toBe(317)
    await admin.ok('POST', `/platform/tenants/${b.id}/status`, { status: 'suspended' })
    expect(await total()).toBe(0)
    await admin.ok('POST', `/platform/tenants/${b.id}/status`, { status: 'active' })
    // Leaving and coming back does not start the months again.
    const linked = daysFromNow(-400)
    await env.DB.prepare('UPDATE reseller_businesses SET linked_at = ? WHERE tenant_id = ?').bind(linked, b.id).run()
    expect(await total()).toBe(0)
    await b.owner.ok('DELETE', '/business/reseller')
    await b.owner.ok('POST', '/business/reseller', { code: r.code })
    expect((await r.area()).businesses.find((x: { id: string }) => x.id === b.id)).toMatchObject({ linkedAt: linked, commission: 0 })
  })

  it('need two-step sign-in, and lose access at once when suspended or removed', async () => {
    const admin = await createAdmin()
    const r = await createReseller(admin)
    const plain = await createBusiness()
    // A session left open is not enough.
    expectCode(await admin.post(`/platform/resellers/${r.id}/users`, { email: await emailOf(plain.owner), password: PASSWORD }), 403, 'code_required')
    expectCode(await admin.post(`/platform/resellers/${r.id}/users`, { ...(await adminProof(admin)), email: await emailOf(plain.owner), password: 'wrong-password' }), 403, 'invalid_credentials')
    expect((await addResellerUser(admin, r.id, await emailOf(plain.owner))).status).toBe(201)
    expect((await plain.owner.ok('GET', '/auth/me')).reseller).toBe((await r.area()).name)
    expectCode(await plain.owner.get('/reseller'), 403, 'reseller_two_step')
    const users = async () => (await admin.ok('GET', `/platform/resellers/${r.id}`)).users as { id: string; email: string; twoStep: boolean }[]
    const mine = (await users()).find((u) => u.twoStep)!
    expect(await users()).toHaveLength(2)
    expect((await addResellerUser(admin, r.id, 'nobody.here@example.com')).body.error.details).toEqual([{ path: 'email', code: 'no_account' }])
    expectCode(await addResellerUser(admin, (await createReseller(admin)).id, mine.email), 409, 'reseller_user_taken')

    const change = (status: string) => admin.ok('PUT', `/platform/resellers/${r.id}`, { name: 'R', status, commissionPercent: 10, commissionMonths: 6 })
    await change('suspended')
    expectCode(await r.person.owner.get('/reseller'), 404, 'not_found')
    expectCode(await new Client().get(`/auth/reseller/${r.code}`), 404, 'not_found')
    expectCode(await plain.owner.post('/business/reseller', { code: r.code }), 422, 'validation_failed')
    await change('active')
    expect(await r.area()).toMatchObject({ percent: 10, months: 6 })
    await admin.ok('DELETE', `/platform/resellers/${r.id}/users/${mine.id}`)
    expectCode(await r.person.owner.get('/reseller'), 404, 'not_found')
    expectCode(await admin.delete(`/platform/resellers/${r.id}/users/${mine.id}`), 404, 'not_found')
  })

  it('keep their account when their own business is closed', async () => {
    const admin = await createAdmin()
    const { id } = await admin.ok('POST', '/platform/resellers', { name: 'R', commissionPercent: 20, commissionMonths: 12 })
    const b = await createBusiness('Close me')
    const email = await emailOf(b.owner)
    expect((await addResellerUser(admin, id, email)).status).toBe(201)
    await b.owner.ok('POST', '/business/delete', { name: 'Close me', password: PASSWORD })
    expect(await env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()).not.toBeNull()
  })
})

describe('strange input for administrators', () => {
  it('never ends in a server error', async () => {
    await remember()
    const admin = await createAdmin()
    const r = await createReseller(admin)
    const b = await createBusiness()
    const hostile: unknown[] = [null, '', 'x'.repeat(3000), '\u0000', '\ud800', -1, 0, 1.5, 1e308, 2 ** 53, true, [], {}, '9999-12-31', '0000-01-01', '__proto__']
    const requests: [string, string, Record<string, unknown>][] = [
      ['PUT', '/platform/plans/pro', await entry(admin, 'pro')],
      ['PUT', '/platform/trial', { plan: 'pro', days: 5 }],
      ['POST', `/platform/tenants/${b.id}/plan`, { plan: 'pro', validUntil: null, period: 'year', price: 5, trial: false }],
      ['POST', '/platform/resellers', { name: 'R', status: 'active', commissionPercent: 1, commissionMonths: 1 }],
      ['PUT', `/platform/resellers/${r.id}`, { name: 'R', status: 'active', commissionPercent: 1, commissionMonths: 1 }],
      ['POST', `/platform/resellers/${r.id}/users`, { email: 'x@example.com', password: 'x', code: '123456' }],
    ]
    const broken: string[] = []
    for (const [method, path, body] of requests) {
      for (const value of hostile) {
        for (const send of [value, ...Object.keys(body).map((k) => ({ ...body, [k]: value }))]) {
          const { status } = await admin.request(method, path, send)
          if (status >= 500) broken.push(`${method} ${path} ${JSON.stringify(send).slice(0, 100)}`)
        }
      }
    }
    for (const v of ['%00', '%ed%a0%80', "'", 'x'.repeat(3000)]) for (const p of ['/platform/resellers/', '/auth/reseller/', '/platform?q=', '/platform/tenants/']) if ((await admin.get(p + v)).status >= 500) broken.push(p + v)
    for (const p of ['/platform', '/platform/plans', '/platform/resellers', '/platform/audit', `/platform/resellers/${r.id}`, `/platform/tenants/${b.id}/plan/history`]) await admin.ok('GET', p)
    await b.owner.ok('GET', '/business/plan')
    expect(broken).toEqual([])
  })
})
