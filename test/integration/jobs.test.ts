import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { runScheduledJobs } from '../../src/worker/jobs'
import type { Env } from '../../src/worker/env'
import { limitsOf } from '../../src/worker/lib/limits'
import { MockMessageProvider } from '../../src/worker/providers/mock-message-provider'
import { approvedCampaign, content, createBusiness, createCustomer, deliveries, messages, serviceId, type Business } from './helpers'

/** Counts every query, those of the provider included. */
function counted(plan = 'paid') {
  let n = 0
  const DB = new Proxy(env.DB, {
    get(db, key) {
      if (key === 'prepare') n++
      const value: unknown = Reflect.get(db, key, db)
      return typeof value === 'function' ? (value.bind(db) as unknown) : value
    },
  })
  return { env: { ...env, DB, WORKER_PLAN: plan } as Env, queries: () => n }
}
async function tick(at = new Date(), plan = 'paid') {
  const c = counted(plan)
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
    await fill(big, 800)
    await createCustomer(small)
    await approvedCampaign(big)
    await approvedCampaign(small)
    const start = Date.now() + 1000
    const queries = [await tick(new Date(start))]
    // The small business does not wait for the big one.
    expect(await deliveries(small)).toBe(1)
    expect(await deliveries(big)).toBeLessThan(800)
    for (let i = 1; i < 4; i++) queries.push(await tick(new Date(start + i * 60_000)))
    expect(await deliveries(big)).toBe(800)
    expect(Math.max(...queries)).toBeLessThan(1000)
    expect(Math.max(...queries)).toBeGreaterThan(limitsOf(env).queries)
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

  it('does little per run on the free plan, continues, and still serves everyone', async () => {
    const big = await createBusiness('Big')
    const small = await createBusiness('Small')
    await fill(big, 60)
    await createCustomer(small)
    await approvedCampaign(big)
    await approvedCampaign(small)
    const start = Date.now() + 1000
    const queries: number[] = []
    const after: number[] = []
    for (let i = 0; i < 8; i++) {
      queries.push(await tick(new Date(start + i * 60_000), 'free'))
      after.push(await deliveries(big))
      if (i === 1) expect(await deliveries(small)).toBe(1)
    }
    expect(Math.max(...queries)).toBeLessThan(150)
    expect(after[0]).toBeLessThanOrEqual(10)
    expect(after.at(-1)).toBe(60)
  })

  it('stops at the daily limit of the free plan and goes on the next day', async () => {
    const b = await createBusiness()
    await fill(b, 8)
    await approvedCampaign(b)
    const start = Date.now() + 1000
    const limit = limitsOf({ ...env, WORKER_PLAN: 'free' } as Env).messagesPerDay
    await env.DB.prepare('UPDATE platform_state SET message_day = ?, message_count = ?').bind(new Date(start).toISOString().slice(0, 10), limit - 5).run()
    await tick(new Date(start), 'free')
    expect(await deliveries(b)).toBe(5)
    await tick(new Date(start + 60_000), 'free')
    expect(await deliveries(b)).toBe(5)
    await tick(new Date(start + 86_400_000), 'free')
    expect(await deliveries(b)).toBe(8)
  })

  it('plans reminders to return for everyone in one run, and repeating it adds none', async () => {
    const b = await createBusiness()
    await fill(b, 320)
    const service = await serviceId(b)
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO appointments (id, tenant_id, customer_id, service_id, start_at, status, source, created_at, updated_at)
         SELECT 'v-' || id, tenant_id, id, ?2, ?3, 'completed', 'manual', ?3, ?3 FROM customers WHERE tenant_id = ?1`,
      ).bind(b.id, service, new Date(Date.now() - 45 * 86_400_000).toISOString()),
      env.DB.prepare(`UPDATE care_rules SET enabled = 1, enabled_at = '2020-01-01' WHERE tenant_id = ? AND kind = 'rebook_reminder'`).bind(b.id),
    ])
    const planned = () => env.DB.prepare('SELECT COUNT(*) AS n FROM messages WHERE tenant_id = ?').bind(b.id).first<number>('n')
    const start = Date.now() + 1000
    const seen: unknown[] = []
    for (let i = 0; i < 4; i++) {
      await tick(new Date(start + i * 60_000), 'free')
      seen.push(await planned())
    }
    expect(seen).toEqual([320, 320, 320, 320])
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
