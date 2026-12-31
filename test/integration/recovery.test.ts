import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../../src/worker/app'
import { runScheduledJobs } from '../../src/worker/jobs'
import type { MessageProvider } from '../../src/worker/providers/message-provider'
import { approvedCampaign, createBusiness, createCustomer, rules, type Business } from './helpers'

/** The database gives up at the n-th call and works again afterwards. `after` = the change was made, only the answer got lost. */
function failingDb(n: number, after: boolean) {
  let calls = 0
  const guard = async <T>(run: () => Promise<T>): Promise<T> => {
    if (++calls !== n) return run()
    if (after) await run()
    throw new Error('D1_ERROR: Network connection lost.')
  }
  const inner = new WeakMap<object, D1PreparedStatement>()
  const wrap = (s: D1PreparedStatement): D1PreparedStatement => {
    const w = { bind: (...v: unknown[]) => wrap(s.bind(...v)), all: () => guard(() => s.all()), run: () => guard(() => s.run()), first: (c?: string) => guard(() => (c ? s.first(c) : s.first())) } as unknown as D1PreparedStatement
    inner.set(w, s)
    return w
  }
  const db = { prepare: (sql: string) => wrap(env.DB.prepare(sql)), batch: (list: D1PreparedStatement[]) => guard(() => env.DB.batch(list.map((s) => inner.get(s)!))) } as unknown as D1Database
  return { db, calls: () => calls }
}

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined))

describe('sending while the database fails', () => {
  beforeEach(() => env.DB.prepare(`UPDATE tenants SET status = 'suspended'`).run())

  for (const supportsIdempotency of [true, false]) {
    it.each([false, true])(`at any moment never sends twice and loses nothing silently (provider recognises repeats: ${supportsIdempotency}, change made: %s)`, async (after) => {
      const b = await createBusiness()
      const start = Date.now() + 1000
      await Promise.all(Array.from({ length: 7 }, () => createCustomer(b)))
      const seen = new Set<string>()
      let last = 0
      for (let n = 1; n <= 60; n++) {
        const id = await approvedCampaign(b, rules())
        // Only this campaign; how often one person may be written to has tests of its own.
        await env.DB.prepare(`UPDATE messages SET dispatched_at = '2020-01-01' WHERE tenant_id = ?`).bind(b.id).run()
        const sent: string[] = []
        const provider: MessageProvider = { key: 'mock', simulated: true, supportsIdempotency, parallel: 3, send: (m) => (sent.push(m.messageId), Promise.resolve({ ok: true, providerMessageId: m.messageId })) }
        const { db, calls } = failingDb(n, after)
        const at = start + n * 3_600_000
        await runScheduledJobs({ ...env, DB: db }, provider, new Date(at)).catch(() => undefined)
        for (const minutes of [3, 6]) await runScheduledJobs(env, provider, new Date(at + minutes * 60_000))
        const mine = (await env.DB.prepare('SELECT id, status, reason FROM messages WHERE tenant_id = ? AND campaign_id = ?').bind(b.id, id).all<{ id: string; status: string; reason: string | null }>()).results
        expect(mine).toHaveLength(7)
        for (const m of mine) {
          const times = sent.filter((s) => s === m.id).length
          if (m.status === 'sent') expect(times, `${n}`).toBeGreaterThan(0)
          else expect([m.status, m.reason], `${n}`).toEqual(['failed', 'unknown_outcome'])
          if (!supportsIdempotency) expect(times, `${n}`).toBeLessThanOrEqual(1)
          seen.add(m.status)
        }
        expect(await env.DB.prepare('SELECT status FROM campaigns WHERE tenant_id = ? AND id = ?').bind(b.id, id).first('status')).toBe('completed')
        last = calls()
        if (n > last) break
      }
      // Every single call of a run was made to fail once.
      expect(last).toBeGreaterThan(15)
      expect(last).toBeLessThan(60)
      expect(seen.has('failed')).toBe(!supportsIdempotency)
    }, 60_000)
  }
})

describe('a request that the database interrupts', () => {
  const call = async (b: Business, db: D1Database, method: string, path: string, body?: unknown) => {
    const ctx = createExecutionContext()
    const res = await app.request(`http://localhost/api${path}`, { method, headers: { cookie: b.owner.cookie, origin: 'http://localhost', 'x-csrf-token': b.owner.csrf, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }, { ...env, DB: db }, ctx)
    await waitOnExecutionContext(ctx)
    return res.status
  }
  const TABLES = ['customers', 'customer_tags', 'customer_aliases', 'appointments', 'consents', 'consent_events', 'loyalty_entries', 'imports', 'campaigns', 'campaign_recipients', 'suppressions']
  const state = async (b: Business) => JSON.stringify(await Promise.all(TABLES.map(async (t) => (await env.DB.prepare(`SELECT * FROM ${t} WHERE tenant_id = ? ORDER BY 1, 2, 3`).bind(b.id).all()).results)))

  const cases: [name: string, prepare: (b: Business) => Promise<[method: string, path: string, body?: unknown]>][] = [
    ['new customer', () => Promise.resolve(['POST', '/customers', { firstName: 'New', email: 'new@example.com', tags: ['a', 'b'] }])],
    ['merging', async (b) => {
      const [x, y] = [await createCustomer(b, { visits: [5], tags: ['x'] }), await createCustomer(b, { visits: [9], tags: ['y'] })]
      // Profiles are only merged when they share an address.
      await env.DB.prepare(`UPDATE customers SET phone = '+31612345678' WHERE tenant_id = ?`).bind(b.id).run()
      return ['POST', `/customers/${x.id}/merge`, { otherId: y.id }]
    }],
    ['deleting a customer', async (b) => ['DELETE', `/customers/${(await createCustomer(b, { visits: [5, 50], tags: ['x'] })).id}`]],
    ['importing a list', async (b) => ['POST', `/customers/imports/${(await b.owner.ok('POST', '/customers/imports', { kind: 'customers', filename: 'f.csv', csv: 'first_name,email,tags\nIda,ida@example.com,a\nOle,ole@example.com,b' })).id}/commit`, { duplicateStrategy: 'skip' }]],
    ['submitting a campaign', async (b) => {
      await createCustomer(b)
      return ['POST', `/campaigns/${(await b.owner.ok('POST', '/campaigns', { name: 'C', channel: 'email', rules: rules(), content: { en: { subject: 'S', body: 'B' } } })).id}/submit`]
    }],
  ]
  it.each(cases)('leaves all or nothing: %s', async (_name, prepare) => {
    for (let n = 1; ; n++) {
      const b = await createBusiness()
      const [method, path, body] = await prepare(b)
      const before = await state(b)
      const { db, calls } = failingDb(n, false)
      const status = await call(b, db, method, path, body)
      if (calls() < n) {
        expect(status).toBeLessThan(300)
        expect(n).toBeGreaterThan(4)
        return
      }
      if (status < 300) continue // The failing step was not essential.
      const now = await state(b)
      const repeated = await b.owner.request(method, path, body)
      // Either nothing happened and the repeat works, or everything did and only a note about it is missing.
      if (now === before) expect(repeated.status, `call ${n}`).toBeLessThan(300)
      else expect([404, 409], `call ${n}`).toContain(repeated.status)
      expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
    }
  }, 60_000)
})
