import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { addMember, Client, createBusiness, createCustomer, expectCode, PASSWORD, unique, withTwoStep } from './helpers'

describe('authentication', () => {
  it('creates a business, then signs in and out', async () => {
    const b = await createBusiness('Salon One')
    const me = await b.owner.ok('GET', '/auth/me')
    expect(me.business).toMatchObject({ name: 'Salon One', role: 'owner', onboarded: false })
    expect((await b.owner.ok('GET', '/business/catalog')).services.length).toBeGreaterThan(0)

    const again = new Client()
    await again.ok('POST', '/auth/login', { email: me.user.email.toUpperCase(), password: PASSWORD })
    await again.loadCsrf()
    await again.ok('POST', '/auth/logout', {})
    expectCode(await again.get('/auth/me'), 401, 'not_signed_in')
    expect((await b.owner.get('/auth/me')).status).toBe(200)
  })

  it('stores neither the password nor the session token', async () => {
    const b = await createBusiness()
    const token = b.owner.cookie.split('=')[1]!
    expect(await env.DB.prepare('SELECT 1 FROM sessions WHERE token_hash = ?').bind(token).first()).toBeNull()
    const user = await env.DB.prepare('SELECT u.password_hash AS h FROM users u JOIN memberships m ON m.user_id = u.id WHERE m.tenant_id = ?').bind(b.id).first<{ h: string }>()
    expect(user!.h).toMatch(/^scrypt\$/)
    expect(user!.h).not.toContain(PASSWORD)
  })

  it('gives the same answer for a wrong password and an unknown account', async () => {
    const b = await createBusiness()
    const { email } = (await b.owner.ok('GET', '/auth/me')).user
    const c = new Client()
    expectCode(await c.post('/auth/login', { email, password: 'wrong-password' }), 401, 'invalid_credentials')
    expectCode(await c.post('/auth/login', { email: `nobody.${unique()}@example.com`, password: 'wrong-password' }), 401, 'invalid_credentials')
  })

  it('locks an account after repeated failures, whatever the address', async () => {
    const b = await createBusiness()
    const { email } = (await b.owner.ok('GET', '/auth/me')).user
    for (let i = 0; i < 10; i++) expect((await new Client().post('/auth/login', { email, password: 'nope' })).status).toBe(401)
    const blocked = await new Client().post('/auth/login', { email, password: PASSWORD })
    expectCode(blocked, 429, 'rate_limited')
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
  })

  it('expires sessions and revokes the others on a password change', async () => {
    const b = await createBusiness()
    const { email } = (await b.owner.ok('GET', '/auth/me')).user
    const other = new Client()
    await other.ok('POST', '/auth/login', { email, password: PASSWORD })
    await b.owner.ok('POST', '/auth/password', { current: PASSWORD, next: 'another-long-password' })
    expectCode(await other.get('/auth/me'), 401, 'not_signed_in')
    await env.DB.prepare(`UPDATE sessions SET last_seen_at = '2020-01-01T00:00:00.000Z' WHERE tenant_id = ?`).bind(b.id).run()
    expectCode(await b.owner.get('/auth/me'), 401, 'not_signed_in')
  })
})

describe('request forgery and input', () => {
  it('requires the right origin and CSRF token for writes', async () => {
    const b = await createBusiness()
    const body = { name: 'X', returnIntervalDays: 10 }
    expectCode(await b.owner.request('POST', '/business/services', body, { origin: 'https://evil.example' }), 403, 'bad_origin')
    expectCode(await b.owner.request('POST', '/business/services', body, { origin: null }), 403, 'bad_origin')
    expectCode(await b.owner.request('POST', '/business/services', body, { 'x-csrf-token': null }), 403, 'bad_csrf_token')
    expectCode(await b.owner.request('POST', '/business/services', body, { 'x-csrf-token': 'x'.repeat(43) }), 403, 'bad_csrf_token')
    expectCode(await b.owner.request('POST', '/business/services', body, { 'content-type': 'text/plain' }), 400, 'json_required')
    expect((await b.owner.post('/business/services', body)).status).toBe(201)
  })

  it('treats SQL and LIKE wildcards as text', async () => {
    const b = await createBusiness()
    await createCustomer(b, { firstName: `Robert'); DROP TABLE customers;--` })
    await createCustomer(b, { firstName: '100%' })
    expect((await b.owner.ok('GET', `/customers?q=${encodeURIComponent("');")}`)).total).toBe(1)
    expect((await b.owner.ok('GET', `/customers?q=${encodeURIComponent('%')}`)).total).toBe(1)
    expect((await b.owner.ok('GET', `/customers?q=${encodeURIComponent("' OR 1=1 --")}`)).total).toBe(0)
  })

  it('refuses script links in settings and does not echo invalid input', async () => {
    const b = await createBusiness()
    const { settings } = await b.owner.ok('GET', '/business/settings')
    settings.contact.bookingUrl = 'javascript:alert(document.cookie)'
    const r = await b.owner.put('/business/settings', settings)
    expectCode(r, 422, 'validation_failed')
    expect(JSON.stringify(r.body)).not.toContain('alert')
  })

  it('sends protective headers and refuses oversized bodies', async () => {
    const b = await createBusiness()
    const r = await b.owner.get('/auth/me')
    expect(r.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(r.headers.get('x-frame-options')).toBe('DENY')
    expect(r.headers.get('cache-control')).toBe('no-store')
    expectCode(await b.owner.post('/business/services', { name: 'x'.repeat(200_000) }), 413, 'body_too_large')
  })
})

describe('tenant isolation', () => {
  it('hides every record of another business, for reading and writing', async () => {
    const a = await createBusiness('A')
    const b = await createBusiness('B')
    const victim = await createCustomer(a, { firstName: 'Secret', visits: [10], tags: ['vip'] })
    const visit = (await a.owner.ok('GET', `/customers/${victim.id}`)).appointments[0]
    const service = (await a.owner.ok('GET', '/business/catalog')).services[0]
    const campaign = (await a.owner.ok('POST', '/campaigns', { name: 'A', channel: 'email', rules: {}, content: { en: { body: 'x' } } })).id
    const template = (await a.owner.ok('GET', '/campaigns/templates')).templates[0]
    const rule = (await a.owner.ok('GET', '/care/rules')).rules[0]
    const imp = (await a.owner.ok('POST', '/customers/imports', { kind: 'customers', filename: 'a.csv', csv: 'first_name,email\nX,x@example.com' })).id
    const segment = (await a.owner.ok('POST', '/growth/segments', { name: 'S', rules: {} })).id
    const ownerA = (await a.owner.ok('GET', '/auth/me')).user.id

    const x = b.owner
    const attempts: [string, string, unknown?][] = [
      ['GET', `/customers/${victim.id}`],
      ['GET', `/customers/${victim.id}/export`],
      ['PUT', `/customers/${victim.id}`, { firstName: 'Hacked', email: 'h@example.com' }],
      ['DELETE', `/customers/${victim.id}`],
      ['POST', `/customers/${victim.id}/consents`, { channel: 'email', purpose: 'marketing', action: 'granted', evidence: 'forged' }],
      ['POST', `/customers/${victim.id}/appointments`, { startAt: new Date().toISOString(), status: 'cancelled' }],
      ['PUT', `/customers/${victim.id}/appointments/${visit.id}`, { startAt: new Date().toISOString(), status: 'cancelled' }],
      ['PUT', `/business/services/${service.id}`, { name: 'Hacked', returnIntervalDays: 1 }],
      ['GET', `/campaigns/${campaign}`],
      ['PUT', `/campaigns/${campaign}`, { name: 'H', channel: 'email', rules: {}, content: { en: { body: 'x' } } }],
      ['POST', `/campaigns/${campaign}/submit`, {}],
      ['POST', `/campaigns/${campaign}/approve`, {}],
      ['POST', `/campaigns/${campaign}/cancel`, {}],
      ['DELETE', `/campaigns/templates/${template.id}`],
      ['POST', `/care/rules/${rule.id}/enable`, {}],
      ['GET', `/customers/imports/${imp}`],
      ['POST', `/customers/imports/${imp}/commit`, { duplicateStrategy: 'skip' }],
      ['POST', `/customers/imports/${imp}/rollback`, {}],
      ['DELETE', `/growth/segments/${segment}`],
      ['PUT', `/business/team/${ownerA}`, { role: 'staff' }],
      ['DELETE', `/business/team/${ownerA}`],
      ['POST', '/auth/switch', { tenantId: a.id }],
    ]
    for (const [method, path, body] of attempts) {
      expect({ path: `${method} ${path}`, status: (await x.request(method, path, body)).status }).toEqual({ path: `${method} ${path}`, status: 404 })
    }
    expect((await x.ok('GET', '/customers?q=Secret')).total).toBe(0)
    expect((await x.ok('GET', '/customers')).tags).toEqual([])
    expect((await x.request('GET', '/customers/export.csv')).body).not.toContain('Secret')
    // The victim is untouched.
    expect((await a.owner.ok('GET', `/customers/${victim.id}`)).customer.firstName).toBe('Secret')
  })

  it('refuses references to another business in request bodies', async () => {
    const a = await createBusiness()
    const b = await createBusiness()
    const foreignService = (await a.owner.ok('GET', '/business/catalog')).services[0].id
    const foreignStaff = (await a.owner.ok('POST', '/business/staff', { name: 'Sam' })).id
    const own = await createCustomer(b)
    expectCode(await b.owner.post(`/customers/${own.id}/appointments`, { serviceId: foreignService, startAt: new Date().toISOString(), status: 'booked' }), 422, 'validation_failed')
    expectCode(await b.owner.post('/customers', { firstName: 'Z', preferredStaffId: foreignStaff }), 422, 'validation_failed')
  })

  it('is enforced by the database as well', async () => {
    const a = await createBusiness()
    const b = await createBusiness()
    const { id } = await createCustomer(a)
    await expect(
      env.DB.prepare(`INSERT INTO appointments (id, tenant_id, customer_id, start_at, status, source, created_at, updated_at) VALUES ('x', ?, ?, '2026', 'booked', 'manual', '', '')`).bind(b.id, id).run(),
    ).rejects.toThrow(/FOREIGN KEY/)
  })
})

describe('roles', () => {
  it('limits staff and managers', async () => {
    const b = await createBusiness()
    const staff = await addMember(b, 'staff')
    const manager = await addMember(b, 'manager')
    const { id } = await createCustomer(b)

    expect((await staff.get('/customers')).status).toBe(200)
    expect((await staff.post('/customers', { firstName: 'New', email: `n.${unique()}@example.com` })).status).toBe(201)
    const forbiddenForStaff: [string, string, unknown?][] = [
      ['GET', '/growth/overview'],
      ['GET', '/campaigns'],
      ['POST', '/campaigns', {}],
      ['POST', '/customers/imports', {}],
      ['GET', '/customers/export.csv'],
      ['GET', `/customers/${id}/export`],
      ['DELETE', `/customers/${id}`],
      ['GET', '/business/settings'],
      ['POST', '/business/services', {}],
      ['GET', '/business/team'],
      ['GET', '/business/audit'],
      ['POST', '/business/sending/stop', {}],
      ['PUT', '/qr', {}],
      ['POST', '/sync/run', {}],
      ['GET', '/care/rules'],
    ]
    for (const [m, p, body] of forbiddenForStaff) expectCode(await staff.request(m, p, body), 403, 'forbidden')

    expect((await manager.get('/growth/overview')).status).toBe(200)
    const forbiddenForManager: [string, string, unknown?][] = [
      ['POST', '/campaigns/x/approve', {}],
      ['POST', '/care/rules/x/enable', {}],
      ['PUT', '/business/settings', {}],
      ['PUT', '/sync/mode', { mode: 'csv' }],
      ['POST', '/business/team/invitations', {}],
      ['POST', '/business/sending/resume', {}],
      ['DELETE', `/customers/${id}`],
      ['GET', '/customers/export.csv'],
    ]
    for (const [m, p, body] of forbiddenForManager) expectCode(await manager.request(m, p, body), 403, 'forbidden')
  })

  it('applies a role change and a removal immediately, and keeps one owner', async () => {
    const b = await createBusiness()
    const manager = await addMember(b, 'manager')
    const me = (await manager.ok('GET', '/auth/me')).user.id
    const owner = (await b.owner.ok('GET', '/auth/me')).user.id
    await b.owner.ok('PUT', `/business/team/${me}`, { role: 'staff' })
    expectCode(await manager.get('/growth/overview'), 403, 'forbidden')
    await b.owner.ok('DELETE', `/business/team/${me}`)
    expectCode(await manager.get('/customers'), 403, 'no_business')
    expectCode(await b.owner.put(`/business/team/${owner}`, { role: 'staff' }), 409, 'last_owner')
    expectCode(await b.owner.delete(`/business/team/${owner}`), 409, 'last_owner')
  })

  it('makes invitations single-use and protects existing accounts', async () => {
    const a = await createBusiness()
    const b = await createBusiness()
    const email = (await b.owner.ok('GET', '/auth/me')).user.email
    const { url } = await a.owner.ok('POST', '/business/team/invitations', { email, role: 'manager' })
    const token = url.split('/invite/')[1]
    // Knowing the link is not enough to enter someone's account.
    expectCode(await new Client().post('/auth/invitations/accept', { token, name: 'Eve', password: 'attacker-password' }), 401, 'invalid_credentials')
    const c = new Client()
    await c.ok('POST', '/auth/invitations/accept', { token, password: PASSWORD })
    expect((await c.ok('GET', '/auth/me')).businesses).toHaveLength(2)
    expectCode(await new Client().post('/auth/invitations/accept', { token, password: PASSWORD }), 404, 'invitation_invalid')
  })
})

describe('platform administration', () => {
  it('is invisible to owners and has no customer data', async () => {
    const b = await createBusiness('Watched')
    const { id } = await createCustomer(b, { firstName: 'Private' })
    expectCode(await b.owner.get('/platform'), 404, 'not_found')

    const admin = await createBusiness('PT')
    await env.DB.prepare('UPDATE users SET is_platform_admin = 1 WHERE id = ?').bind((await admin.owner.ok('GET', '/auth/me')).user.id).run()
    // An administrator without two-step sign-in can do nothing, and cannot switch it off afterwards.
    expectCode(await admin.owner.get('/platform'), 403, 'two_step_required')
    expectCode(await admin.owner.post('/platform/sending', { paused: true }), 403, 'two_step_required')
    const { recoveryCodes } = await withTwoStep(admin)
    expectCode(await admin.owner.post('/auth/two-step/disable', { password: PASSWORD, code: recoveryCodes[0] }), 409, 'two_step_required')
    const overview = await admin.owner.ok('GET', '/platform')
    expect(overview.tenants.find((t: { id: string }) => t.id === b.id)).toMatchObject({ name: 'Watched', customers: 1 })
    expect(JSON.stringify(overview)).not.toContain('Private')
    expectCode(await admin.owner.get(`/customers/${id}`), 404, 'not_found')

    await admin.owner.ok('POST', `/platform/tenants/${b.id}/modules`, { key: 'care', enabled: false })
    expectCode(await b.owner.get('/care/rules'), 403, 'module_disabled')
    expectCode(await admin.owner.post(`/platform/tenants/${b.id}/modules`, { key: 'wallet', enabled: true }), 409, 'module_not_built')
    await admin.owner.ok('POST', `/platform/tenants/${b.id}/status`, { status: 'suspended' })
    expectCode(await b.owner.get('/customers'), 403, 'business_suspended')
  })
})

describe('audit log', () => {
  it('records actions without personal data and cannot be rewritten', async () => {
    const b = await createBusiness()
    const { id, email } = await createCustomer(b, { firstName: 'Quentin' })
    await b.owner.ok('DELETE', `/customers/${id}`)
    const { entries } = await b.owner.ok('GET', '/business/audit')
    expect(entries.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(['business.created', 'customer.created', 'consent.granted', 'customer.erased']))
    expect(JSON.stringify(entries)).not.toMatch(new RegExp(`Quentin|${email}`))
    await expect(env.DB.prepare(`UPDATE audit_logs SET action = 'x' WHERE tenant_id = ?`).bind(b.id).run()).rejects.toThrow(/append-only/)
  })
})
