import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { totpCode } from '../../src/worker/lib/totp'
import { addMember, Client, createBusiness, createCustomer, approvedCampaign, daysFromNow, expectCode, grant, messages, PASSWORD, run, type Business } from './helpers'

const step = () => Math.floor(Date.now() / 30_000)
const emailOf = async (c: Client) => (await c.ok('GET', '/auth/me')).user.email as string
const login = (email: string, code?: string, password = PASSWORD) => new Client().post('/auth/login', { email, password, code })

async function withTwoStep(b: Business) {
  const { secret, uri } = await b.owner.ok('POST', '/auth/two-step/setup', { password: PASSWORD })
  // An older code leaves the current one free for the test itself.
  const { recoveryCodes } = await b.owner.ok('POST', '/auth/two-step/enable', { code: await totpCode(secret, step() - 1) })
  return { secret: secret as string, uri: uri as string, recoveryCodes: recoveryCodes as string[], email: await emailOf(b.owner) }
}

describe('two-step sign-in', () => {
  it('matches the published test vectors', async () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' // RFC 6238, appendix B
    expect(await totpCode(secret, Math.floor(59 / 30))).toBe('287082')
    expect(await totpCode(secret, Math.floor(1111111109 / 30))).toBe('081804')
    expect(await totpCode(secret, Math.floor(20000000000 / 30))).toBe('353130')
  })

  it('asks for a code that works once, and never says so with a wrong password', async () => {
    const b = await createBusiness()
    const { secret, uri, email } = await withTwoStep(b)
    expect(uri).toContain(`secret=${secret}`)
    expectCode(await login(email), 401, 'code_required')
    expectCode(await login(email, '000000'), 401, 'code_invalid')
    expectCode(await login(email, await totpCode(secret, step()), 'wrong-password'), 401, 'invalid_credentials')
    expectCode(await login(email, undefined, 'wrong-password'), 401, 'invalid_credentials')
    const code = await totpCode(secret, step() + 1)
    const twice = await Promise.all([login(email, code), login(email, code)])
    expect(twice.map((r) => r.status).sort()).toEqual([200, 401])
    expectCode(await login(email, await totpCode(secret, step() - 5)), 401, 'code_invalid')
  })

  it('accepts each recovery code once', async () => {
    const b = await createBusiness()
    const { recoveryCodes, email } = await withTwoStep(b)
    expect(new Set(recoveryCodes).size).toBe(8)
    expect((await login(email, recoveryCodes[0]!.toUpperCase())).status).toBe(200)
    expectCode(await login(email, recoveryCodes[0]), 401, 'code_invalid')
    expect((await b.owner.ok('GET', '/auth/security')).recoveryCodes).toBe(7)
  })

  it('keeps secrets out of the database and needs the password to change anything', async () => {
    const b = await createBusiness()
    expectCode(await b.owner.post('/auth/two-step/setup', { password: 'nope' }), 403, 'invalid_credentials')
    const pending = await b.owner.ok('POST', '/auth/two-step/setup', { password: PASSWORD })
    expect((await b.owner.post('/auth/two-step/enable', { code: '000000' })).status).toBe(422)
    expect((await b.owner.ok('GET', '/auth/security')).twoStep).toBe(false)
    const { secret, recoveryCodes, email } = await withTwoStep(b)
    expect(secret).not.toBe(pending.secret)
    const stored = JSON.stringify([await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).all(), await env.DB.prepare('SELECT * FROM recovery_codes').all()])
    expect(stored).not.toContain(secret)
    expect(stored).not.toContain(recoveryCodes[0]!.replaceAll('-', ''))
    expectCode(await b.owner.post('/auth/two-step/setup', { password: PASSWORD }), 409, 'two_step_already_on')
    expectCode(await b.owner.post('/auth/two-step/disable', { password: PASSWORD }), 403, 'code_required')
    await b.owner.ok('POST', '/auth/two-step/disable', { password: PASSWORD, code: recoveryCodes[1] })
    expect((await login(email)).status).toBe(200)
  })

  it('cannot be passed by accepting an invitation', async () => {
    const [a, b] = [await createBusiness(), await createBusiness()]
    const { email, recoveryCodes } = await withTwoStep(a)
    const { url } = await b.owner.ok('POST', '/business/team/invitations', { email, role: 'staff' })
    const accept = (code?: string) => new Client().post('/auth/invitations/accept', { token: url.split('/invite/')[1], name: 'X', password: PASSWORD, code })
    expectCode(await accept(), 401, 'code_required')
    expect((await accept(recoveryCodes[0])).status).toBeLessThan(300)
  })
})

describe('devices', () => {
  it('lists the sessions of this person only and ends the others', async () => {
    const b = await createBusiness()
    await addMember(b, 'staff')
    const other = new Client()
    await other.ok('POST', '/auth/login', { email: await emailOf(b.owner), password: PASSWORD })
    const { sessions } = await b.owner.ok('GET', '/auth/security')
    expect(sessions.map((s: { current: boolean }) => s.current)).toEqual([true, false])
    await b.owner.ok('POST', '/auth/sessions/end-others')
    expect((await other.get('/auth/me')).status).toBe(401)
    expect((await b.owner.get('/auth/me')).status).toBe(200)
  })
})

describe('deleting a business', () => {
  it('needs the owner, the name and the password, and leaves nothing behind', async () => {
    const [b, other] = [await createBusiness('Salon Éen'), await createBusiness()]
    const manager = await addMember(b, 'manager')
    const { id } = await createCustomer(b, { visits: [50] })
    await b.owner.ok('PUT', `/customers/${id}`, { firstName: 'Kim', email: `kim@example.com`, preferredStaffId: null })
    await grant(b, id)
    await approvedCampaign(b)
    await run(b, new Date(Date.now() + 1000))
    // Someone who also works elsewhere keeps the account.
    const { url } = await b.owner.ok('POST', '/business/team/invitations', { email: await emailOf(other.owner), role: 'staff' })
    await new Client().ok('POST', '/auth/invitations/accept', { token: url.split('/invite/')[1], name: 'X', password: PASSWORD })
    const kept = await createCustomer(other)

    const attempt = (c: Client, name: string, password = PASSWORD) => c.post('/business/delete', { name, password })
    expectCode(await attempt(manager, 'Salon Éen'), 403, 'forbidden')
    expect((await attempt(b.owner, 'Salon')).status).toBe(422)
    expectCode(await attempt(b.owner, 'Salon Éen', 'wrong'), 403, 'invalid_credentials')
    expect((await attempt(b.owner, 'Salon Éen')).status).toBe(200)

    expect((await b.owner.get('/auth/me')).status).toBe(401)
    expect((await manager.get('/auth/me')).status).toBe(401)
    expect((await other.owner.get(`/customers/${kept.id}`)).status).toBe(200)
    const { results: tables } = await env.DB.prepare(`SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table' AND c.name = 'tenant_id'`).all<{ name: string }>()
    expect(tables.length).toBeGreaterThan(15)
    for (const { name } of tables) expect(await env.DB.prepare(`SELECT COUNT(*) AS n FROM "${name}" WHERE tenant_id = ?`).bind(b.id).first('n'), name).toBe(0)
    expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
  })
})

describe('merging customers', () => {
  const pair = async (b: Business, keep: object = {}, other: object = {}) => {
    const phone = '+31612345678'
    const a = await b.owner.ok('POST', '/customers', { firstName: 'Zoë', phone, notes: 'Likes tea', tags: ['vip'], ...keep })
    const z = await b.owner.ok('POST', '/customers', { firstName: 'Zoe', lastName: 'Bos', phone, notes: 'Allergy', tags: ['vip', 'new'], allowDuplicate: true, ...other })
    return [a.id, z.id] as [string, string]
  }

  it('moves everything to the profile that stays', async () => {
    const b = await createBusiness()
    const [keep, other] = await pair(b, {}, { email: 'zoe@example.com' })
    await grant(b, other)
    await b.owner.ok('POST', `/customers/${other}/appointments`, { startAt: daysFromNow(-50), status: 'completed' })
    const { groups } = await b.owner.ok('GET', '/customers/duplicates')
    expect(Object.fromEntries(groups[0].members.map((m: { id: string; visits: number }) => [m.id, m.visits]))).toEqual({ [keep]: 0, [other]: 1 })
    await b.owner.ok('POST', `/customers/${keep}/merge`, { otherId: other })
    const d = await b.owner.ok('GET', `/customers/${keep}`)
    expect(d.customer).toMatchObject({ firstName: 'Zoë', lastName: 'Bos', email: 'zoe@example.com', notes: 'Likes tea\n\nAllergy' })
    expect(d.customer.tags.sort()).toEqual(['new', 'vip'])
    expect(d.appointments).toHaveLength(1)
    expect((await b.owner.get(`/customers/${other}`)).status).toBe(404)
    // The consent moved together with the address it was given for, evidence included.
    const file = await b.owner.ok('GET', `/customers/${keep}/export`)
    expect(file.consents).toMatchObject([{ channel: 'email', status: 'granted' }])
    expect(file.consentHistory).toHaveLength(1)
    await approvedCampaign(b)
    await run(b, new Date(Date.now() + 1000))
    expect((await messages(b)).map((m) => m.status)).toEqual(['sent'])
  })

  it('never widens consent', async () => {
    const b = await createBusiness()
    // Consent for an address that does not survive is not carried over.
    const [k1, o1] = await pair(b, { email: 'one@example.com' }, { email: 'two@example.com' })
    await grant(b, o1)
    await b.owner.ok('POST', `/customers/${k1}/merge`, { otherId: o1 })
    expect((await b.owner.ok('GET', `/customers/${k1}/export`)).consents).toEqual([])
    await b.owner.ok('DELETE', `/customers/${k1}`)
    // An opt-out on the profile that disappears wins over a consent on the one that stays.
    const c = await createBusiness()
    const [k2, o2] = await pair(c, { email: 'same@example.com' }, { email: 'same@example.com' })
    await grant(c, o2)
    await c.owner.ok('POST', `/customers/${o2}/consents`, { channel: 'email', purpose: 'marketing', action: 'withdrawn', evidence: 'Asked at the desk' })
    await env.DB.prepare(`INSERT INTO consents VALUES (?, ?, 'email', 'marketing', 'granted', ?)`).bind(c.id, k2, new Date().toISOString()).run()
    await c.owner.ok('POST', `/customers/${k2}/merge`, { otherId: o2 })
    expect((await c.owner.ok('GET', `/customers/${k2}/export`)).consents).toMatchObject([{ status: 'withdrawn' }])
  })

  it('sends a campaign once when both profiles were on the list', async () => {
    const b = await createBusiness()
    const [keep, other] = await pair(b, { email: 'z1@example.com' }, { email: 'z2@example.com' })
    await grant(b, keep)
    await grant(b, other)
    await approvedCampaign(b)
    // Creates the messages without sending them: the first attempt fails temporarily.
    await run(b, new Date(Date.now() + 1000), { key: 'x', send: async () => ({ ok: false, retryable: true, code: 'temporarily_unavailable' }) } as never)
    expect(await messages(b)).toHaveLength(2)
    await b.owner.ok('POST', `/customers/${keep}/merge`, { otherId: other })
    await run(b, new Date(Date.now() + 3_600_000))
    expect((await messages(b)).map((m) => `${m.status}:${m.reason}`).sort()).toEqual(['cancelled:merged', 'sent:null'])
  })

  it('refuses strangers, other businesses and staff', async () => {
    const [a, b] = [await createBusiness(), await createBusiness()]
    const [keep, other] = await pair(a)
    const stranger = await createCustomer(a)
    const foreign = await createCustomer(b)
    expectCode(await a.owner.post(`/customers/${keep}/merge`, { otherId: stranger.id }), 409, 'contact_mismatch')
    expectCode(await a.owner.post(`/customers/${keep}/merge`, { otherId: keep }), 409, 'contact_mismatch')
    expect((await a.owner.post(`/customers/${keep}/merge`, { otherId: foreign.id })).status).toBe(404)
    expect((await b.owner.post(`/customers/${keep}/merge`, { otherId: other })).status).toBe(404)
    expectCode(await (await addMember(a, 'staff')).post(`/customers/${keep}/merge`, { otherId: other }), 403, 'forbidden')
  })

  it('keeps erasure complete, and undoing an import leaves the merged profile alone', async () => {
    const b = await createBusiness()
    const imp = await b.owner.ok('POST', '/customers/imports', { kind: 'customers', filename: 'a.csv', csv: 'first_name,phone\nImported,+31612345678' })
    await b.owner.ok('POST', `/customers/imports/${imp.id}/commit`, { duplicateStrategy: 'skip' })
    const imported = (await b.owner.ok('GET', '/customers')).customers[0].id as string
    const { id: keep } = await b.owner.ok('POST', '/customers', { firstName: 'Main', phone: '+31612345678', allowDuplicate: true })
    await b.owner.ok('POST', `/customers/${keep}/merge`, { otherId: imported })
    await b.owner.ok('POST', `/customers/imports/${imp.id}/rollback`, {})
    expect((await b.owner.get(`/customers/${keep}`)).status).toBe(200)
    await b.owner.ok('DELETE', `/customers/${keep}`)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM import_rows WHERE tenant_id = ? AND data IS NOT NULL').bind(b.id).first('n')).toBe(0)
  })
})

describe('search', () => {
  it('finds names without accents and in any order', async () => {
    const b = await createBusiness()
    for (const [firstName, lastName] of [['Nguyễn', 'Đức'], ['Ľubica', 'Kováčová'], ['Noor', 'Bakker']]) await b.owner.ok('POST', '/customers', { firstName, lastName })
    const find = async (q: string) => (await b.owner.ok('GET', `/customers?q=${encodeURIComponent(q)}`)).customers.map((c: { firstName: string }) => c.firstName)
    expect(await find('nguyen')).toEqual(['Nguyễn'])
    expect(await find('duc nguyen')).toEqual(['Nguyễn'])
    expect(await find('ĐỨC')).toEqual(['Nguyễn'])
    expect(await find('kovacova')).toEqual(['Ľubica'])
    expect(await find('%')).toEqual([])
  })
})
