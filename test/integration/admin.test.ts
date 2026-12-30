import { env } from 'cloudflare:workers'
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
// @ts-expect-error a plain script without types
import { invitation } from '../../scripts/admin.mjs'
import { app } from '../../src/worker/app'
import type { Env } from '../../src/worker/env'
import { totpCode } from '../../src/worker/lib/totp'
import { cleanUp } from '../../src/worker/jobs'
import { addMember, addResellerUser, Client, createAdmin, createBusiness, createCustomer, emailOf, expectCode, linkFor, login, PASSWORD, unique, withTwoStep } from './helpers'

const STRONG = 'four-words-in-a-row'
async function invite(now = Date.now()): Promise<string> {
  const { link, sql } = invitation('http://localhost', now) as { link: string; sql: string }
  for (const s of sql.split('; ')) await env.DB.prepare(s).run()
  return link.split('#')[1]!
}
const body = (token: string, o: object = {}) => ({ token, name: 'Ada', email: `ada.${unique()}@company.eu`, password: STRONG, language: 'vi', ...o })
const details = (r: { body: { error: { details: unknown } } }) => r.body.error.details

describe('the account of an administrator', () => {
  it('is made by its owner through a link that works once, and is useless without two-step sign-in', async () => {
    const token = await invite()
    const c = new Client()
    const data = body(token)
    expect((await c.post('/auth/admin-setup', data)).status).toBe(201)
    await c.loadCsrf()
    const me = await c.ok('GET', '/auth/me')
    expect(me).toMatchObject({ user: { email: data.email, isPlatformAdmin: true, twoStep: false, language: 'vi' }, business: null, businesses: [] })
    expectCode(await c.get('/platform'), 403, 'two_step_required')
    expectCode(await c.get('/customers'), 403, 'no_business')
    const { secret } = await c.ok('POST', '/auth/two-step/setup', { password: STRONG })
    await c.ok('POST', '/auth/two-step/enable', { code: await totpCode(secret, Math.floor(Date.now() / 30_000)) })
    await c.ok('GET', '/platform')
    expect((await c.ok('GET', '/platform/audit')).entries.some((e: { action: string; actorName: string }) => e.action === 'platform.admin_created' && e.actorName === 'Ada')).toBe(true)
    expectCode(await new Client().post('/auth/admin-setup', body(token)), 404, 'link_invalid')
  })

  it('makes one account when the link is used twice at the same moment', async () => {
    const token = await invite()
    const both = await Promise.all([1, 2].map(() => new Client().post('/auth/admin-setup', body(token))))
    expect(both.map((r) => r.status).sort()).toEqual([201, 404])
  })

  it('never comes from an account that exists, and the link stays usable after a mistake', async () => {
    const token = await invite()
    const b = await createBusiness()
    const taken = `someone.${unique()}@company.eu`
    await env.DB.prepare('UPDATE users SET email = ? WHERE email = ?').bind(taken, await emailOf(b.owner)).run()
    expect(details(await new Client().post('/auth/admin-setup', body(token, { email: taken })))).toEqual([{ path: 'email', code: 'needs_new_account' }])
    expect((await b.owner.ok('GET', '/auth/me')).user.isPlatformAdmin).toBe(false)
    expect((await new Client().post('/auth/admin-setup', body(token, { password: 'short-pass-1' }))).status).toBe(422)
    expect((await new Client().post('/auth/admin-setup', body(token, { email: 'no' }))).status).toBe(422)
    expect((await new Client().post('/auth/admin-setup', body(token))).status).toBe(201)
  })

  it('needs a link that is known, not over time and the newest one', async () => {
    expectCode(await new Client().post('/auth/admin-setup', body('x'.repeat(43))), 404, 'link_invalid')
    const old = await invite(Date.now() - 73 * 3_600_000)
    expectCode(await new Client().post('/auth/admin-setup', body(old)), 404, 'link_invalid')
    const first = await invite()
    await invite()
    expectCode(await new Client().post('/auth/admin-setup', body(first)), 404, 'link_invalid')
    await env.DB.prepare(`UPDATE admin_invites SET expires_at = '2020'`).run()
    await cleanUp(env, new Date())
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM admin_invites').first('n')).toBe(0)
  })

  it('signs out after twelve hours, while other people stay signed in', async () => {
    const [admin, b] = [await createAdmin(), await createBusiness()]
    const age = async (c: Client) => env.DB.prepare('UPDATE sessions SET created_at = ? WHERE user_id = (SELECT id FROM users WHERE email = ?)').bind(new Date(Date.now() - 12.1 * 3_600_000).toISOString(), await emailOf(c)).run()
    await age(admin)
    await age(b.owner)
    expectCode(await admin.get('/platform'), 401, 'not_signed_in')
    await b.owner.ok('GET', '/auth/me')
  })

  it('keeps a long password when it is changed or replaced by email', async () => {
    const admin = await createAdmin()
    expect(details(await admin.post('/auth/password', { current: PASSWORD, next: 'only-12-long' }))).toEqual([{ path: 'next', code: 'admin_password' }])
    const email = await emailOf(admin)
    await new Client().ok('POST', '/auth/password/forgot', { email })
    const token = await linkFor(email, 'reset_password', 'reset-password')
    expect(details(await new Client().post('/auth/password/reset', { token, password: 'only-12-long' }))).toEqual([{ path: 'password', code: 'admin_password' }])
    expectCode(await login(email), 401, 'code_required')
  })
})

describe('demo accounts on a hosted environment', () => {
  const CODE = 'a-long-code-for-testers'
  const TEST = { ...env, APP_ENV: 'test', TEST_ACCESS_CODE: CODE } as Env
  const call = async (method: string, path: string, data?: unknown, cookie = '') => {
    const ctx = createExecutionContext()
    const res = await app.request(`https://app.example.com/api${path}`, { method, headers: { 'content-type': 'application/json', origin: 'https://app.example.com', cookie, 'cf-connecting-ip': '192.0.2.77' }, body: data ? JSON.stringify(data) : undefined }, TEST, ctx)
    await waitOnExecutionContext(ctx)
    return res
  }
  const cookieOf = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]!

  it('are never administrators, not even when the database says so', async () => {
    const gate = cookieOf(await call('POST', '/test-access', { code: CODE }))
    const b = await createBusiness()
    const email = await emailOf(b.owner)
    await env.DB.prepare('UPDATE users SET is_platform_admin = 1 WHERE email = ?').bind(email).run()
    const session = cookieOf(await call('POST', '/auth/login', { email, password: PASSWORD }, gate))
    const { user } = await (await call('GET', '/auth/me', undefined, `${gate}; ${session}`)).json<{ user: { isPlatformAdmin: boolean } }>()
    expect(user.isPlatformAdmin).toBe(false)
    expect((await call('GET', '/platform', undefined, `${gate}; ${session}`)).status).toBe(404)

    const token = await invite()
    for (const address of ['owner@example.com', 'a@sub.example.org', 'a@demo.test']) {
      const r = await call('POST', '/auth/admin-setup', body(token, { email: address }), gate)
      expect((await r.json<{ error: { details: unknown } }>()).error.details, address).toEqual([{ path: 'email', code: 'demo_address' }])
    }
    // The link alone is not enough: the access code of the testers comes first.
    expect((await call('POST', '/auth/admin-setup', body(token))).status).toBe(403)
    expect((await call('POST', '/auth/admin-setup', body(token), gate)).status).toBe(201)
  })
})

describe('the list for bookkeeping', () => {
  it('holds plans and prices, cannot start a formula, and is for administrators only', async () => {
    const admin = await createAdmin()
    const name = `=SUM(${unique()})`
    const b = await createBusiness(name)
    await admin.ok('POST', `/platform/tenants/${b.id}/plan`, { plan: 'growth', validUntil: '2099-01-31', period: 'year', price: 35050, trial: false })
    const { body: csv } = await admin.get('/platform/export.csv')
    const line = (csv as string).split('\r\n').find((l) => l.includes(name))!
    expect(line).toMatch(/^'=SUM\(\w+\),NL,active,growth,no,350\.50,year,2099-01-31,\d{4}-\d\d-\d\d,$/)
    expect(csv).not.toContain('@')
    expectCode(await b.owner.get('/platform/export.csv'), 404, 'not_found')
  })
  it('shows an owner the messages of earlier months', async () => {
    const b = await createBusiness()
    await env.DB.prepare(`INSERT INTO usage_months (tenant_id, month, messages) VALUES (?1, '2020-01', 5), (?1, '2020-02', 7), (?1, ?2, 9)`).bind(b.id, new Date().toISOString().slice(0, 7)).run()
    expect((await b.owner.ok('GET', '/business/plan')).months).toEqual([{ month: '2020-02', messages: 7 }, { month: '2020-01', messages: 5 }])
  })
})

describe('every route for administrators', () => {
  const routes = [...new Set(app.routes.filter((r) => r.method !== 'ALL' && r.path.startsWith('/api/platform')).map((r) => `${r.method} ${r.path.replace('/api', '')}`))]

  it('does not exist for anybody else, and waits for two-step sign-in', async () => {
    expect(routes.length).toBeGreaterThan(18)
    const b = await createBusiness()
    const seller = await createBusiness('Seller')
    const { email } = await withTwoStep(seller)
    const admin = await createAdmin()
    const { id } = await admin.ok('POST', '/platform/resellers', { name: 'Partner', commissionPercent: 20, commissionMonths: 12 })
    await addResellerUser(admin, id, email)
    await seller.owner.ok('GET', '/reseller')
    // Appointed, but without the second step.
    const half = await createBusiness('Half')
    await env.DB.prepare('UPDATE users SET is_platform_admin = 1 WHERE email = ?').bind(await emailOf(half.owner)).run()
    const people: [string, Client, number, string][] = [
      ['nobody', new Client(), 401, 'not_signed_in'],
      ['owner', b.owner, 404, 'not_found'],
      ['manager', await addMember(b, 'manager'), 404, 'not_found'],
      ['staff', await addMember(b, 'staff'), 404, 'not_found'],
      ['reseller', seller.owner, 404, 'not_found'],
      ['administrator without two-step sign-in', half.owner, 403, 'two_step_required'],
    ]
    const before = await env.DB.prepare(`SELECT (SELECT group_concat(revision) FROM plan_catalog) AS plans, (SELECT COUNT(*) FROM resellers) AS resellers, (SELECT status FROM tenants WHERE id = ?1) AS status, (SELECT COUNT(*) FROM subscriptions WHERE tenant_id = ?1) AS plan, (SELECT sending_paused FROM platform_state) AS paused`).bind(b.id).first()
    for (const route of routes) {
      const [method, path] = route.split(' ') as [string, string]
      // Real ids, so a missing check would really do something.
      const url = path.replace('/tenants/:id', `/tenants/${b.id}`).replace('/resellers/:id', `/resellers/${id}`).replace(':plan', 'pro').replace(':userId', 'x')
      const body = { plan: 'growth', validUntil: null, period: 'month', price: null, trial: false, paused: true, status: 'suspended', key: 'loyalty', enabled: false, name: 'X', commissionPercent: 1, commissionMonths: 1, days: 5, email, password: PASSWORD }
      for (const [who, client, status, code] of people) {
        const r = await client.request(method, url, method === 'GET' ? undefined : body)
        expect([who, route, r.status, r.body.error?.code]).toEqual([who, route, status, code])
      }
    }
    expect(await env.DB.prepare(`SELECT (SELECT group_concat(revision) FROM plan_catalog) AS plans, (SELECT COUNT(*) FROM resellers) AS resellers, (SELECT status FROM tenants WHERE id = ?1) AS status, (SELECT COUNT(*) FROM subscriptions WHERE tenant_id = ?1) AS plan, (SELECT sending_paused FROM platform_state) AS paused`).bind(b.id).first()).toEqual(before)
  })

  it('shows no customer, message or address of a business', async () => {
    const admin = await createAdmin()
    const b = await createBusiness('Private Salon')
    const c = await createCustomer(b, { firstName: 'Zuzanna' })
    for (const route of routes.filter((r) => r.startsWith('GET') && !r.includes('mailbox') && !r.includes('/resellers/:id'))) {
      const r = await admin.request('GET', route.split(' ')[1]!.replace(':id', b.id))
      expect(r.status, route).toBe(200)
      expect(JSON.stringify(r.body), route).not.toMatch(new RegExp(`Zuzanna|${c.email}|${await emailOf(b.owner)}`))
    }
  })

  it('finds a business whatever the case of its letters, and names what was changed', async () => {
    const admin = await createAdmin()
    const tag = unique()
    const b = await createBusiness(`Tiệm Đẹp ${tag}`)
    for (const q of [`Tiệm Đẹp ${tag}`, `tiệm đẹp ${tag}`, `TIỆM ĐẸP ${tag}`.toUpperCase(), `Đẹp ${tag}`]) {
      expect((await admin.ok('GET', `/platform?q=${encodeURIComponent(q)}`)).tenants.map((t: { id: string }) => t.id), q).toEqual([b.id])
    }
    expect((await admin.ok('GET', `/platform?q=${encodeURIComponent(`Đep ${tag}`)}`)).total).toBe(0)
    await admin.ok('POST', '/platform/resellers', { name: `Đại lý ${tag}`, commissionPercent: 20, commissionMonths: 12 })
    await admin.ok('POST', `/platform/tenants/${b.id}/modules`, { key: 'loyalty', enabled: false })
    const { entries } = await admin.ok('GET', '/platform/audit')
    expect(entries).toContainEqual(expect.objectContaining({ action: 'reseller.created', resellerName: `Đại lý ${tag}` }))
    expect(entries).toContainEqual(expect.objectContaining({ action: 'module.changed', businessName: `Tiệm Đẹp ${tag}`, metadata: { module: 'loyalty', enabled: false } }))
  })

  it('refuses a write without the token of the session', async () => {
    const admin = await createAdmin()
    const csrf = admin.csrf
    admin.csrf = 'x'
    expectCode(await admin.post('/platform/sending', { paused: true }), 403, 'bad_csrf_token')
    admin.csrf = csrf
  })
})
