import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { addMember, Client, createBusiness, createCustomer, DAY, expectCode, serviceId, unique, type Business } from './helpers'

const requestId = () => crypto.randomUUID()
const points = async (b: Business, id: string) => (await b.owner.ok('GET', `/loyalty/customers/${id}`)).balance as number
const start = (b: Business, o: object = {}) => b.owner.ok('PUT', '/loyalty/program', { active: true, pointsPerVisit: 10, referralPoints: 0, ...o })
const reward = async (b: Business, cost = 20): Promise<string> => (await b.owner.ok('POST', '/loyalty/rewards', { name: 'Free styling', points: cost })).id
/** Points only count from the start, so tests move the start instead of waiting. */
const startEarlier = (b: Business, days: number) =>
  env.DB.prepare('UPDATE loyalty_programs SET started_at = ? WHERE tenant_id = ?').bind(new Date(Date.now() - days * DAY).toISOString(), b.id).run()
/** Only profiles that share an address can be merged. */
const samePerson = async (b: Business) => {
  const pair = [await createCustomer(b), await createCustomer(b)] as const
  await env.DB.prepare(`UPDATE customers SET phone = '+31612345678' WHERE tenant_id = ?`).bind(b.id).run()
  return pair
}
const visit = async (b: Business, id: string, daysAgo = 0): Promise<string> =>
  (await b.owner.ok('POST', `/customers/${id}/appointments`, { serviceId: await serviceId(b), startAt: new Date(Date.now() - daysAgo * DAY - 1000).toISOString(), status: 'completed' })).id

describe('loyalty points', () => {
  it('gives nothing until an owner starts it, and nothing for earlier visits', async () => {
    const b = await createBusiness()
    const c = await createCustomer(b, { visits: [100, 50] })
    expect(await b.owner.ok('GET', `/loyalty/customers/${c.id}`)).toMatchObject({ active: false, balance: 0, cardUrl: null })
    await start(b)
    expect(await points(b, c.id)).toBe(0)
    await startEarlier(b, 60)
    expect(await points(b, c.id)).toBe(10)
    // Looking again adds nothing.
    expect(await points(b, c.id)).toBe(10)
  })

  it('takes points back when a visit is corrected and gives them again when it is restored', async () => {
    const b = await createBusiness()
    await start(b)
    await startEarlier(b, 5)
    const c = await createCustomer(b)
    const a = await visit(b, c.id, 1)
    expect(await points(b, c.id)).toBe(10)
    const set = async (status: string) => b.owner.ok('PUT', `/customers/${c.id}/appointments/${a}`, { serviceId: await serviceId(b), startAt: new Date(Date.now() - DAY).toISOString(), status })
    await set('no_show')
    expect(await points(b, c.id)).toBe(0)
    await set('completed')
    expect(await points(b, c.id)).toBe(10)
    const { entries } = await b.owner.ok('GET', `/loyalty/customers/${c.id}`)
    expect(entries.map((e: { kind: string }) => e.kind)).toEqual(['visit', 'visit_undone', 'visit'])
  })

  it('keeps the old number of points for earlier visits and pauses without losing anything', async () => {
    const b = await createBusiness()
    await start(b)
    await startEarlier(b, 5)
    const c = await createCustomer(b)
    await visit(b, c.id, 1)
    await start(b, { pointsPerVisit: 50 })
    expect(await points(b, c.id)).toBe(10)
    await start(b, { active: false })
    await visit(b, c.id)
    expect(await b.owner.ok('GET', `/loyalty/customers/${c.id}`)).toMatchObject({ active: false, balance: 10 })
    await start(b)
    expect(await points(b, c.id)).toBe(10)
  })

  it('spends points once, also when two desks press at the same time', async () => {
    const b = await createBusiness()
    await start(b)
    const c = await createCustomer(b)
    const r = await reward(b)
    const redeem = (id = requestId()) => b.owner.post(`/loyalty/customers/${c.id}/redeem`, { rewardId: r, requestId: id })
    expectCode(await redeem(), 409, 'not_enough_points')
    await b.owner.ok('POST', `/loyalty/customers/${c.id}/adjust`, { points: 30, note: 'Moved from paper card', requestId: requestId() })
    const statuses = (await Promise.all([redeem(), redeem(), redeem()])).map((x) => x.status)
    expect(statuses.toSorted()).toEqual([200, 409, 409])
    expect(await points(b, c.id)).toBe(10)

    // The same request again, for example after a lost connection, is the same reward.
    await b.owner.ok('POST', `/loyalty/customers/${c.id}/adjust`, { points: 40, note: 'Moved from paper card', requestId: requestId() })
    const id = requestId()
    await b.owner.ok('POST', `/loyalty/customers/${c.id}/redeem`, { rewardId: r, requestId: id })
    await b.owner.ok('POST', `/loyalty/customers/${c.id}/redeem`, { rewardId: r, requestId: id })
    expect(await points(b, c.id)).toBe(30)
    // A reward that is no longer offered cannot be given.
    await b.owner.ok('PUT', `/loyalty/rewards/${r}`, { name: 'Free styling', points: 20, active: false })
    expectCode(await redeem(), 409, 'not_enough_points')
    expectCode(await b.owner.post(`/loyalty/customers/${c.id}/adjust`, { points: -31, note: 'Too much', requestId: requestId() }), 409, 'not_enough_points')
  })

  it('follows the roles: staff give rewards, managers correct, owners set up', async () => {
    const b = await createBusiness()
    await start(b)
    const c = await createCustomer(b)
    const r = await reward(b)
    const [staff, manager] = [await addMember(b, 'staff'), await addMember(b, 'manager')]
    const adjust = { points: 20, note: 'Birthday present', requestId: requestId() }
    expectCode(await staff.post(`/loyalty/customers/${c.id}/adjust`, adjust), 403, 'forbidden')
    expectCode(await staff.get('/loyalty'), 403, 'forbidden')
    expect((await manager.post(`/loyalty/customers/${c.id}/adjust`, adjust)).status).toBe(200)
    expectCode(await manager.put('/loyalty/program', { active: false, pointsPerVisit: 1, referralPoints: 0 }), 403, 'forbidden')
    expectCode(await manager.post('/loyalty/rewards', { name: 'X', points: 1 }), 403, 'forbidden')
    expect((await staff.post(`/loyalty/customers/${c.id}/redeem`, { rewardId: r, requestId: requestId() })).status).toBe(200)
    const { results } = await env.DB.prepare(`SELECT action FROM audit_logs WHERE tenant_id = ? AND action LIKE 'loyalty.%'`).bind(b.id).all<{ action: string }>()
    expect(results.map((x) => x.action).toSorted()).toEqual(['loyalty.adjusted', 'loyalty.redeemed', 'loyalty.updated'])
  })

  it('refuses to rewrite the ledger', async () => {
    const b = await createBusiness()
    await start(b)
    const c = await createCustomer(b)
    await b.owner.ok('POST', `/loyalty/customers/${c.id}/adjust`, { points: 5, note: 'Start', requestId: requestId() })
    await expect(env.DB.prepare('UPDATE loyalty_entries SET points = 500 WHERE tenant_id = ?').bind(b.id).run()).rejects.toThrow(/append-only/)
  })

  it('moves the points when customers are merged and forgets them with the customer', async () => {
    const b = await createBusiness()
    await start(b)
    await startEarlier(b, 5)
    const [keep, other] = await samePerson(b)
    await visit(b, keep.id, 1)
    await visit(b, other.id, 2)
    const card = (await b.owner.ok('GET', `/loyalty/customers/${other.id}`)).cardUrl.split('/p/')[1]
    await b.owner.ok('POST', `/customers/${keep.id}/merge`, { otherId: other.id })
    expect(await points(b, keep.id)).toBe(20)
    // A card someone already had keeps working.
    expect((await new Client().ok('GET', `/public/card/${card}`)).balance).toBe(20)
    const data = await b.owner.ok('GET', `/customers/${keep.id}/export`)
    expect(data.loyalty).toHaveLength(2)
    await b.owner.ok('DELETE', `/customers/${keep.id}`)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM loyalty_entries WHERE tenant_id = ?').bind(b.id).first('n')).toBe(0)
    expect((await new Client().get(`/public/card/${card}`)).status).toBe(404)
  })
})

describe('loyalty card', () => {
  it('shows the first name and points, and nothing else about the customer', async () => {
    const b = await createBusiness('Salon Card')
    await start(b)
    await reward(b)
    const c = await createCustomer(b, { firstName: 'Carla' })
    const token = (await b.owner.ok('GET', `/loyalty/customers/${c.id}`)).cardUrl.split('/p/')[1]
    const card = await new Client().ok('GET', `/public/card/${token}`)
    expect(card).toMatchObject({ businessName: 'Salon Card', firstName: 'Carla', balance: 0, rewards: [{ name: 'Free styling', points: 20 }] })
    expect(JSON.stringify(card)).not.toContain(c.email)
    expect(JSON.stringify(card)).not.toContain(c.id)
    expect((await new Client().get(`/public/card/${token.slice(0, -2)}xx`)).status).toBe(404)
    // The card opens nothing else, and stops with the program.
    expect((await new Client().get(`/public/preferences/${token}`)).status).toBe(404)
    await start(b, { active: false })
    expect((await new Client().get(`/public/card/${token}`)).status).toBe(404)
  })
})

describe('referrals', () => {
  let b: Business
  let code: string
  let referrer: { id: string; email: string }
  let ref: string
  beforeAll(async () => {
    b = await createBusiness()
    await start(b, { referralPoints: 25 })
    await startEarlier(b, 1)
    referrer = await createCustomer(b, { firstName: 'Rosa' })
    const { referralUrl } = await b.owner.ok('GET', `/loyalty/customers/${referrer.id}`)
    ;[, code, ref] = /\/q\/([^?]+)\?r=(.+)$/.exec(referralUrl) as unknown as [string, string, string]
  })
  const checkin = (over: object = {}) => new Client().ok('POST', `/public/qr/${code}/checkin`, { firstName: 'New', email: `n.${unique()}@example.com`, language: 'en', referralCode: ref, ...over })
  const pending = async () => (await b.owner.ok('GET', '/qr/checkins')).checkins as { id: string; invitedBy: string | null; matches: { id: string }[] }[]

  it('pays both people after the first visit, not before, and takes it back when that visit is undone', async () => {
    const page = await new Client().ok('GET', `/public/qr/${code}?r=${ref}`)
    expect(page.referralPoints).toBe(25)
    expect(JSON.stringify(page)).not.toContain('Rosa')
    expect((await new Client().ok('GET', `/public/qr/${code}?r=unknown`)).referralPoints).toBe(0)

    await checkin()
    const [c] = await pending()
    expect(c!.invitedBy).toBe('Rosa')
    const { customerId: id } = await b.owner.ok('POST', `/qr/checkins/${c!.id}/confirm`, { customerId: null })
    expect([await points(b, referrer.id), await points(b, id)]).toEqual([0, 0])
    const a = await visit(b, id)
    expect([await points(b, referrer.id), await points(b, id)]).toEqual([25, 35])
    expect((await b.owner.ok('GET', '/loyalty')).referrals).toEqual({ invited: 1, referrers: 1, visited: 1 })
    await b.owner.ok('PUT', `/customers/${id}/appointments/${a}`, { serviceId: null, startAt: new Date().toISOString(), status: 'cancelled' })
    expect([await points(b, referrer.id), await points(b, id)]).toEqual([0, 0])
  })

  it('does not count people who were already a customer, nor the person themselves', async () => {
    await checkin({ email: referrer.email })
    const [c] = await pending()
    expect(c!.matches.map((m) => m.id)).toEqual([referrer.id])
    const count = () => env.DB.prepare('SELECT COUNT(*) AS n FROM referrals WHERE tenant_id = ?').bind(b.id).first('n')
    const before = await count()
    await b.owner.ok('POST', `/qr/checkins/${c!.id}/confirm`, { customerId: referrer.id })
    expect(await count()).toBe(before)
  })

  it('stops after ten new customers in a month', async () => {
    for (let i = 0; i < 12; i++) await checkin()
    for (const c of await pending()) await b.owner.ok('POST', `/qr/checkins/${c.id}/confirm`, { customerId: null })
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM referrals WHERE tenant_id = ? AND referrer_id = ?').bind(b.id, referrer.id).first('n')).toBe(10)
  })

  it('drops a referral between two profiles of the same person', async () => {
    const other = await createBusiness()
    await start(other, { referralPoints: 5 })
    const [x, y] = await samePerson(other)
    await env.DB.prepare('INSERT INTO referrals (id, tenant_id, referrer_id, customer_id, created_at) VALUES (?, ?, ?, ?, ?)').bind(unique(), other.id, x.id, y.id, new Date().toISOString()).run()
    await other.owner.ok('POST', `/customers/${x.id}/merge`, { otherId: y.id })
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM referrals WHERE tenant_id = ?').bind(other.id).first('n')).toBe(0)
  })
})

describe('loyalty keeps businesses apart', () => {
  it('never shows or changes points, rewards or codes of another business', async () => {
    const [a, b] = [await createBusiness('A'), await createBusiness('B')]
    await start(a, { referralPoints: 5 })
    await start(b, { referralPoints: 5 })
    const [ca, cb] = [await createCustomer(a), await createCustomer(b)]
    const ra = await reward(a, 1)
    await b.owner.ok('POST', `/loyalty/customers/${cb.id}/adjust`, { points: 100, note: 'Start', requestId: requestId() })

    for (const [method, path, body] of [
      ['GET', `/loyalty/customers/${cb.id}`, undefined],
      ['POST', `/loyalty/customers/${cb.id}/redeem`, { rewardId: ra, requestId: requestId() }],
      ['POST', `/loyalty/customers/${cb.id}/adjust`, { points: 5, note: 'Mine', requestId: requestId() }],
    ] as const) expect((await a.owner.request(method, path, body)).status, path).toBe(404)
    expect((await b.owner.put(`/loyalty/rewards/${ra}`, { name: 'Taken', points: 1 })).status).toBe(404)
    // Someone else's reward cannot be bought with your own points.
    expectCode(await b.owner.post(`/loyalty/customers/${cb.id}/redeem`, { rewardId: ra, requestId: requestId() }), 409, 'not_enough_points')
    expect((await a.owner.ok('GET', '/loyalty')).totals).toMatchObject({ members: 0, open: 0 })

    // A referral code only works on the page of its own business.
    const refA = (await a.owner.ok('GET', `/loyalty/customers/${ca.id}`)).referralUrl.split('?r=')[1]
    const codeB = (await b.owner.ok('GET', `/loyalty/customers/${cb.id}`)).referralUrl.match(/\/q\/([^?]+)/)[1]
    expect((await new Client().ok('GET', `/public/qr/${codeB}?r=${refA}`)).referralPoints).toBe(0)
    await new Client().ok('POST', `/public/qr/${codeB}/checkin`, { firstName: 'New', email: `n.${unique()}@example.com`, language: 'en', referralCode: refA })
    expect((await b.owner.ok('GET', '/qr/checkins')).checkins[0].invitedBy).toBeNull()
  })
})

describe('loyalty card link', () => {
  const tokenOf = async (b: Business, id: string) => ((await b.owner.ok('GET', `/loyalty/customers/${id}`)).cardUrl as string).split('/p/')[1]!
  const open = async (token: string) => (await new Client().get(`/public/card/${token}`)).status

  it('stops working once it is replaced, and nobody can go back by changing the number', async () => {
    const [b, other] = [await createBusiness(), await createBusiness()]
    await start(b)
    const c = await createCustomer(b)
    const old = await tokenOf(b, c.id)
    expect(await open(old)).toBe(200)
    const staff = await addMember(b, 'staff')
    expectCode(await staff.post(`/loyalty/customers/${c.id}/card/replace`), 403, 'forbidden')
    expect((await other.owner.post(`/loyalty/customers/${c.id}/card/replace`)).status).toBe(404)
    expect(await open(old)).toBe(200)
    const { cardUrl } = await b.owner.ok('POST', `/loyalty/customers/${c.id}/card/replace`)
    const fresh = await tokenOf(b, c.id)
    expect(cardUrl).toContain(fresh)
    expect([await open(old), await open(fresh)]).toEqual([404, 200])
    expect(await open(fresh.replace('.1~', '.0~'))).toBe(404)
  })

  it('keeps a replaced link dead after merging, and replaces the links of both profiles', async () => {
    const b = await createBusiness()
    await start(b)
    const [keep, gone] = await samePerson(b)
    const leaked = await tokenOf(b, gone.id)
    await b.owner.ok('POST', `/loyalty/customers/${gone.id}/card/replace`)
    const [second, first] = [await tokenOf(b, gone.id), await tokenOf(b, keep.id)]
    await b.owner.ok('POST', `/customers/${keep.id}/merge`, { otherId: gone.id })
    expect([await open(leaked), await open(second), await open(first)]).toEqual([404, 200, 200])
    await b.owner.ok('POST', `/loyalty/customers/${keep.id}/card/replace`)
    expect([await open(leaked), await open(second), await open(first), await open(await tokenOf(b, keep.id))]).toEqual([404, 404, 404, 200])
  })
})

describe('expiry of points', () => {
  /** As if the program and the rule had been there for that long. */
  const age = (b: Business, days: number) => env.DB.prepare('UPDATE loyalty_programs SET started_at = ?1, expire_since = ?1 WHERE tenant_id = ?2').bind(new Date(Date.now() - days * DAY).toISOString(), b.id).run()
  const card = (b: Business, id: string) => b.owner.ok('GET', `/loyalty/customers/${id}`)

  it('takes points only from customers who stayed away long enough', async () => {
    const [b, other] = [await createBusiness(), await createBusiness()]
    await start(b, { expireMonths: 6 })
    await start(other)
    await age(b, 400)
    await age(other, 400)
    const [away, back, elsewhere] = [await createCustomer(b, { visits: [390, 300] }), await createCustomer(b, { visits: [390, 100] }), await createCustomer(other, { visits: [390] })]
    expect(await card(b, away.id)).toMatchObject({ balance: 0, expiresAt: null })
    expect((await card(b, away.id)).entries.map((e: { kind: string; points: number }) => [e.kind, e.points])).toContainEqual(['expired', -20])
    expect(await card(b, back.id)).toMatchObject({ balance: 20, expiresAt: expect.any(String) })
    expect(await card(other, elsewhere.id)).toMatchObject({ balance: 10, expiresAt: null })
    // Looking at everyone gives the same, and once is enough.
    expect((await b.owner.ok('GET', '/loyalty')).totals).toMatchObject({ open: 20, members: 2 })
    // A new visit earns again, and the old points stay gone.
    await visit(b, away.id)
    expect(await points(b, away.id)).toBe(10)
  })

  it('gives everyone the full time after the rule is set or changed', async () => {
    const b = await createBusiness()
    await start(b)
    await startEarlier(b, 400)
    const c = await createCustomer(b, { visits: [390] })
    expect(await points(b, c.id)).toBe(10)
    await start(b, { expireMonths: 1 })
    const { balance, expiresAt } = await card(b, c.id)
    expect(balance).toBe(10)
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now() + 27 * DAY)
    // Saving something else does not start the time again.
    await env.DB.prepare('UPDATE loyalty_programs SET expire_since = ? WHERE tenant_id = ?').bind(new Date(Date.now() - 40 * DAY).toISOString(), b.id).run()
    await start(b, { expireMonths: 1, pointsPerVisit: 12 })
    expect(await points(b, c.id)).toBe(0)
    expect((await b.owner.put('/loyalty/program', { active: true, pointsPerVisit: 10, referralPoints: 0, expireMonths: 61 })).status).toBe(422)
  })

  it('never happens while the program is paused', async () => {
    const b = await createBusiness()
    await start(b, { expireMonths: 1 })
    await age(b, 100)
    const c = await createCustomer(b, { visits: [20] })
    expect(await points(b, c.id)).toBe(10)
    await start(b, { active: false, expireMonths: 1 })
    await env.DB.prepare('UPDATE appointments SET start_at = ? WHERE tenant_id = ?').bind(new Date(Date.now() - 90 * DAY).toISOString(), b.id).run()
    expect(await card(b, c.id)).toMatchObject({ balance: 10, expiresAt: null })
    // Starting again gives the full time once more.
    await start(b, { expireMonths: 1 })
    expect(await points(b, c.id)).toBe(10)
  })
})
