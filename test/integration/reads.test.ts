import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { app } from '../../src/worker/app'
import { runScheduledJobs } from '../../src/worker/jobs'
import { MockMessageProvider } from '../../src/worker/providers/mock-message-provider'
import { approvedCampaign, countedDb, createBusiness, createCustomer, rules, serviceId, type Business } from './helpers'

async function fill(b: Business, n: number) {
  const service = await serviceId(b)
  const list = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${n})`
  await env.DB.batch([
    env.DB.prepare(`${list} INSERT INTO customers (id, tenant_id, first_name, last_name, email, source, created_at, updated_at) SELECT ?1 || i, ?1, 'N' || (i % 50), 'E' || i, ?1 || i || '@example.com', 'manual', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z' FROM n`).bind(b.id),
    env.DB.prepare(`INSERT INTO consents (tenant_id, customer_id, channel, purpose, status, updated_at) SELECT tenant_id, id, 'email', 'marketing', 'granted', created_at FROM customers WHERE tenant_id = ?1`).bind(b.id),
    env.DB.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 6) INSERT INTO appointments (id, tenant_id, customer_id, service_id, start_at, status, source, created_at, updated_at)
      SELECT c.id || '-' || i, ?1, c.id, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || (i * 40 - 39 + substr(c.id, length(?1) + 1) % 90) || ' days'), 'completed', 'manual', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z' FROM customers c, n WHERE c.tenant_id = ?1`).bind(b.id, service),
  ])
}
async function cost(b: Business, method: string, path: string, body?: unknown) {
  const { db, total } = countedDb(env.DB)
  const ctx = createExecutionContext()
  const res = await app.request(`http://localhost/api${path}`, { method, headers: { cookie: b.owner.cookie, origin: 'http://localhost', 'x-csrf-token': b.owner.csrf, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, { ...env, DB: db }, ctx)
  await waitOnExecutionContext(ctx)
  expect(res.status, path).toBeLessThan(300)
  return { ...total, body: (await res.json()) as never }
}

const job = async (minute: number) => {
  const { db, total } = countedDb(env.DB)
  await runScheduledJobs({ ...env, DB: db }, new MockMessageProvider(db), new Date(Date.now() + minute * 60_000))
  return total
}

// Cloudflare Free allows 5 million rows per day. These budgets keep a page from quietly reading every customer again.
it('pages of a business with 1,000 customers read few rows, apart from the first count', async () => {
  const b = await createBusiness()
  await fill(b, 1000)
  const pages: [path: string, budget: number][] = [['/growth/overview', 40], ['/reports', 20], ['/growth/recommendations', 4000], ['/customers', 400], [`/customers/${b.id}5`, 60], ['/campaigns', 20], ['/business/plan', 20], ['/auth/me', 20]]
  for (const [path] of pages) await cost(b, 'GET', path)
  for (const [path, budget] of pages) expect((await cost(b, 'GET', path)).read, path).toBeLessThan(budget)
})

it('a stored answer is replaced as soon as a visit, a customer, a service or a rule changes', async () => {
  const [a, b] = [await createBusiness(), await createBusiness()]
  await fill(a, 30)
  await fill(b, 10)
  const overview = async (x: Business) => x.owner.ok('GET', '/growth/overview')
  const report = async (x: Business) => (await x.owner.ok('GET', '/reports')).months.reduce((n: number, m: { visits: number }) => n + m.visits, 0) as number
  const [first, visits] = [await overview(a), await report(a)]
  expect((await overview(a)).generatedAt).toBe(first.generatedAt)
  const { id } = await createCustomer(a, { visits: [3] })
  expect(await overview(a)).toMatchObject({ totalCustomers: 31, completedVisits: first.completedVisits + 1 })
  expect(await report(a)).toBe(visits + 1)
  expect(await overview(b)).toMatchObject({ totalCustomers: 10 })
  await a.owner.ok('POST', `/customers/${id}/appointments`, { serviceId: await serviceId(a), startAt: new Date(Date.now() + 86_400_000).toISOString(), status: 'booked' })
  expect((await overview(a)).booked).toBe(first.booked + 1)
  // Rules of the business are part of the question, not of the data.
  const { settings } = await a.owner.ok('GET', '/business/settings')
  await a.owner.ok('PUT', '/business/settings', { ...settings, retention: { ...settings.retention, inactiveAfterDays: 1000, inactiveMultiplier: 10 } })
  expect((await overview(a)).inactive).toBe(0)
  await a.owner.ok('DELETE', `/customers/${id}`)
  expect((await overview(a)).totalCustomers).toBe(30)
  // The kept number of customers never drifts from the real one.
  const { results } = await env.DB.prepare('SELECT v.customers, (SELECT COUNT(*) FROM customers c WHERE c.tenant_id = v.tenant_id) AS real FROM data_versions v').all<{ customers: number; real: number }>()
  for (const r of results) expect(r.customers).toBe(r.real)
})

it('a change during the count is not hidden by the older result', async () => {
  const b = await createBusiness()
  await fill(b, 5)
  let once = true
  const slow = { ...env, DB: new Proxy(env.DB, { get: (db, key) => (key === 'batch' ? async (list: D1PreparedStatement[]) => {
    const r = await db.batch(list)
    if (r.length === 5 && once) {
      once = false
      await createCustomer(b)
    }
    return r
  } : (Reflect.get(db, key, db) as () => unknown).bind(db)) }) }
  const res = await app.request('http://localhost/api/growth/overview', { headers: { cookie: b.owner.cookie } }, slow, createExecutionContext())
  expect(((await res.json()) as { totalCustomers: number }).totalCustomers).toBe(5)
  expect((await b.owner.ok('GET', '/growth/overview')).totalCustomers).toBe(6)
})

it('stores no personal data with the answers', async () => {
  const b = await createBusiness()
  await createCustomer(b, { firstName: 'Zerlina', visits: [60, 100] })
  for (const path of ['/growth/overview', '/reports', '/growth/recommendations']) await b.owner.ok('GET', path)
  const { results } = await env.DB.prepare('SELECT value FROM cached_answers WHERE tenant_id = ?').bind(b.id).all<{ value: string }>()
  expect(results).toHaveLength(3)
  expect(JSON.stringify(results)).not.toMatch(/Zerlina|@example/)
})

it('the schedule reads no messages of businesses that have to wait', async () => {
  const [a, b] = [await createBusiness(), await createBusiness()]
  await fill(a, 1000)
  await approvedCampaign(a, rules())
  await job(1)
  // Everything of `a` waits for tomorrow; `b` sends one message.
  await env.DB.prepare(`UPDATE messages SET status = 'queued', next_attempt_at = '2099-01-01T00:00:00.000Z' WHERE tenant_id = ?`).bind(a.id).run()
  await createCustomer(b)
  await approvedCampaign(b, rules())
  expect((await job(2)).read).toBeLessThan(400)
  expect((await job(3)).read).toBeLessThan(100)
})
