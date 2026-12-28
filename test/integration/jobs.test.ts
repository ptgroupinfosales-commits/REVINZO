import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { QUERY_BUDGET, runScheduledJobs } from '../../src/worker/jobs'
import type { Env } from '../../src/worker/env'
import { MockMessageProvider } from '../../src/worker/providers/mock-message-provider'
import { approvedCampaign, content, createBusiness, createCustomer, deliveries, messages, type Business } from './helpers'

/** Counts every query, those of the provider included. */
function counted() {
  let n = 0
  const DB = new Proxy(env.DB, {
    get(db, key) {
      if (key === 'prepare') n++
      const value: unknown = Reflect.get(db, key, db)
      return typeof value === 'function' ? (value.bind(db) as unknown) : value
    },
  })
  return { env: { ...env, DB } as Env, queries: () => n }
}
async function tick(at = new Date()) {
  const c = counted()
  await runScheduledJobs(c.env, new MockMessageProvider(c.env.DB), at)
  return c.queries()
}
/** Fills a business directly: hundreds of people through the API would be slow. */
async function fill(b: Business, n: number) {
  await env.DB.batch([
    env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2)
       INSERT INTO customers (id, tenant_id, first_name, email, source, created_at, updated_at) SELECT ?1 || i, ?1, 'P' || i, 'p' || i || '@example.com', 'manual', ?3, ?3 FROM n`,
    ).bind(b.id, n, new Date().toISOString()),
    env.DB.prepare(`INSERT INTO consents SELECT tenant_id, id, 'email', 'marketing', 'granted', created_at FROM customers WHERE tenant_id = ?`).bind(b.id),
  ])
}

describe('scheduled job', () => {
  // The other tests of this file must not leave work behind.
  beforeEach(() => env.DB.prepare(`UPDATE tenants SET status = 'suspended'`).run())

  it('does nothing for businesses without work', async () => {
    for (let i = 0; i < 3; i++) await createBusiness()
    expect(await tick(new Date('2030-01-01T10:30:00Z'))).toBeLessThanOrEqual(2)
  })

  it('stays within its query budget, serves everyone and finishes over several runs', async () => {
    const big = await createBusiness('Big')
    const small = await createBusiness('Small')
    await fill(big, 400)
    await createCustomer(small)
    await approvedCampaign(big)
    await approvedCampaign(small)
    const start = Date.now() + 1000
    const queries = [await tick(new Date(start))]
    // The small business does not wait for the big one.
    expect(await deliveries(small)).toBe(1)
    expect(await deliveries(big)).toBeLessThan(400)
    for (let i = 1; i < 4; i++) queries.push(await tick(new Date(start + i * 60_000)))
    expect(await deliveries(big)).toBe(400)
    expect(Math.max(...queries)).toBeLessThan(1000)
    expect(Math.max(...queries)).toBeGreaterThan(QUERY_BUDGET)
    expect((await big.owner.ok('GET', '/campaigns')).campaigns[0].status).toBe('completed')
  })

  it('takes turns when many businesses have automatic messages', async () => {
    await env.DB.batch([
      env.DB.prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 250)
         INSERT INTO tenants (id, name, business_type, country, timezone, default_language, created_at, updated_at) SELECT 'many' || i, 'M', 'salon', 'NL', 'Europe/Amsterdam', 'en', ?1, ?1 FROM n`,
      ).bind(new Date().toISOString()),
      env.DB.prepare(
        `INSERT INTO care_rules (id, tenant_id, kind, channel, offset_hours, content, enabled, enabled_at, created_at, updated_at)
         SELECT 'rule-' || id, id, 'thank_you', 'email', 1, ?1, 1, ?2, ?2, ?2 FROM tenants WHERE id LIKE 'many%'`,
      ).bind(JSON.stringify(content), new Date().toISOString()),
    ])
    const start = Date.parse('2030-01-01T10:30:00Z')
    for (let i = 0; i < 4; i++) expect(await tick(new Date(start + i * 60_000))).toBeLessThan(1000)
    expect(await env.DB.prepare(`SELECT COUNT(*) AS n FROM tenants WHERE id LIKE 'many%' AND jobs_ran_at IS NULL`).first('n')).toBe(0)
  })

  it('plans automatic messages while a long campaign is going out', async () => {
    const b = await createBusiness()
    await fill(b, 900)
    await approvedCampaign(b)
    await env.DB.prepare(`UPDATE care_rules SET enabled = 1, enabled_at = '2020-01-01' WHERE tenant_id = ? AND kind = 'thank_you'`).bind(b.id).run()
    const start = Date.now() + 1000
    await tick(new Date(start))
    const planned = () => env.DB.prepare('SELECT planned_at FROM tenants WHERE id = ?').bind(b.id).first<string>('planned_at')
    const first = await planned()
    for (let i = 1; i <= 5; i++) await tick(new Date(start + i * 60_000))
    expect(first).not.toBeNull()
    expect(await planned()).not.toBe(first)
  })

  it('does not send while the business is stopped', async () => {
    const b = await createBusiness()
    await createCustomer(b)
    await approvedCampaign(b)
    await b.owner.ok('POST', '/business/sending/stop', {})
    await tick(new Date(Date.now() + 1000))
    expect(await deliveries(b)).toBe(0)
    await b.owner.ok('POST', '/business/sending/resume', {})
    await tick(new Date(Date.now() + 1000))
    expect((await messages(b)).map((m) => m.status)).toEqual(['sent'])
  })
})
