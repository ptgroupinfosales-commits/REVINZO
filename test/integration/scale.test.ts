import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { segmentRulesSchema } from '../../src/shared/domain/segments'
import { loadTenant } from '../../src/worker/lib/auth'
import { buildAudience } from '../../src/worker/services/audience'
import { contactBlock, loadConsentState } from '../../src/worker/services/consent'
import { balanceOf } from '../../src/worker/services/loyalty'
import { loadSnapshots } from '../../src/worker/services/snapshots'
import { evaluateRetention, type RetentionInput } from '../reference/retention'
import { createBusiness, createCustomer, DAY, updateSettings } from './helpers'

/** Repeatable random numbers, so a failure can be looked at again. */
const randomFrom = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
  return seed / 2_147_483_648
}
const people = (tenantId: string, n: number) =>
  env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2) INSERT INTO customers (id, tenant_id, first_name, email, source, created_at, updated_at)
     SELECT ?1 || '-' || i, ?1, 'P' || i, 'p' || i || '@example.com', 'manual', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z' FROM n`,
  ).bind(tenantId, n).run()

describe('the return status computed by the database', () => {
  it('is the same as the written-out rules on 400 invented histories, also after changes and later on', async () => {
    const b = await createBusiness()
    const random = randomFrom(20261229)
    const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)]!
    await env.DB.prepare('UPDATE services SET return_interval_days = NULL WHERE tenant_id = ?1 AND id = (SELECT MIN(id) FROM services WHERE tenant_id = ?1)').bind(b.id).run()
    const { results: services } = await env.DB.prepare('SELECT id, return_interval_days AS days FROM services WHERE tenant_id = ?').bind(b.id).all<{ id: string; days: number | null }>()
    await people(b.id, 400)
    const start = Date.now()
    const visits: { id: string; customer: string; service: string | null; at: string; status: string }[] = []
    for (let i = 1; i <= 400; i++) {
      const rhythm = 5 + random() * 90
      let at = start - random() * 200 * DAY
      for (let v = Math.floor(random() * 11); v > 0; v--) {
        visits.push({ id: `${b.id}-${i}-${v}`, customer: `${b.id}-${i}`, service: random() < 0.15 ? pick([...services, { id: null }]).id : services[i % 3]!.id, at: new Date(at).toISOString(), status: random() < 0.92 ? 'completed' : pick(['no_show', 'cancelled', 'booked']) })
        // Exactly one day, twice on one day and equal gaps are the difficult cases.
        at -= pick([rhythm * DAY, rhythm * DAY, Math.round(rhythm) * DAY, DAY, DAY - 1, 3_600_000]) * (random() < 0.1 ? 4 : 1)
      }
      for (const days of [10, -3, -13.9, -14.1]) if (random() < 0.08) visits.push({ id: `${b.id}-${i}-b${days}`, customer: `${b.id}-${i}`, service: null, at: new Date(start + days * DAY).toISOString(), status: 'booked' })
    }
    const at = new Date().toISOString()
    await env.DB.prepare(
      `INSERT INTO appointments (id, tenant_id, customer_id, service_id, start_at, status, source, created_at, updated_at)
       SELECT value ->> 'id', ?1, value ->> 'customer', value ->> 'service', value ->> 'at', value ->> 'status', 'manual', ?2, ?2 FROM json_each(?3)`,
    ).bind(b.id, at, JSON.stringify(visits)).run()

    const intervals = new Map(services.map((s) => [s.id, s.days]))
    const compare = async (now: Date) => {
      const tenant = (await loadTenant(env, b.id))!
      const got = await loadSnapshots(env, tenant, now)
      expect(got).toHaveLength(400)
      const seen = new Set<string>()
      for (const c of got) {
        const mine = visits.filter((v) => v.customer === c.id)
        const input: RetentionInput = { visits: mine.filter((v) => v.status === 'completed').map((v) => ({ startAt: v.at, serviceId: v.service })), bookings: mine.filter((v) => v.status === 'booked').map((v) => ({ startAt: v.at })) }
        expect({ id: c.id, ...c.retention }).toEqual({ id: c.id, ...evaluateRetention(input, intervals, tenant.settings.retention, now) })
        seen.add(c.retention.status)
        if (c.retention.interval) seen.add(c.retention.interval.basis)
      }
      return seen
    }
    const seen = await compare(new Date(start))
    expect([...seen].toSorted()).toEqual(['active', 'booked', 'default', 'due', 'inactive', 'no_visits', 'personal', 'service', 'unresolved'])

    // Other settings need nothing to be computed again.
    await updateSettings(b.id, (s) => void Object.assign(s.retention, { personalMinGaps: 2, leadDays: 30, defaultIntervalDays: 21, inactiveAfterDays: 14, inactiveMultiplier: 1.3 }))
    await compare(new Date(start))

    for (const v of visits.filter((_, i) => i % 7 === 0)) {
      v.status = pick(['completed', 'booked', 'cancelled'])
      await env.DB.prepare('UPDATE appointments SET status = ? WHERE tenant_id = ? AND id = ?').bind(v.status, b.id, v.id).run()
    }
    for (const v of visits.splice(0, 40)) await env.DB.prepare('DELETE FROM appointments WHERE tenant_id = ? AND id = ?').bind(b.id, v.id).run()
    await compare(new Date(start))
    // Time passes and nothing else changes: bookings lie in the past now.
    await compare(new Date(start + 11 * DAY))
    await compare(new Date(start + 60 * DAY))
  })
})

describe('audiences computed by the database', () => {
  it('leave out the same people for the same reason as the check before sending', async () => {
    const b = await createBusiness()
    const tenant = (await loadTenant(env, b.id))!
    const other = await createBusiness()
    const ids: string[] = []
    for (const kind of ['none', 'yes', 'yes', 'no', 'blocked', 'blocked without yes', 'no address']) {
      const { id } = await createCustomer(b, { consent: false })
      if (kind === 'no address') await env.DB.prepare('UPDATE customers SET email = NULL WHERE tenant_id = ? AND id = ?').bind(b.id, id).run()
      ids.push(id)
      const { email } = (await b.owner.ok('GET', `/customers/${id}`)).customer
      const consent = (action: string) => b.owner.ok('POST', `/customers/${id}/consents`, { channel: 'email', purpose: 'marketing', action, evidence: 'Told us at the desk' })
      if (kind === 'yes' || kind === 'blocked') await consent('granted')
      if (kind === 'no') await consent('withdrawn')
      if (kind.startsWith('blocked')) await b.owner.ok('POST', '/business/suppressions', { channel: 'email', address: email })
      // A block at one business means nothing at another.
      if (kind === 'yes') await other.owner.ok('POST', '/business/suppressions', { channel: 'email', address: email })
    }
    const everyone = segmentRulesSchema.parse({ excludeBooked: false })
    const check = async () => {
      const state = await loadConsentState(env, b.id, 'email')
      const expected: Record<string, number> = {}
      for (const c of await loadSnapshots(env, tenant, new Date())) {
        const block = (await contactBlock(env, b.id, c, 'email', 'marketing', state, false)) ?? 'eligible'
        expected[block] = (expected[block] ?? 0) + 1
      }
      const got = await buildAudience(env, tenant, everyone, 'email', new Date())
      expect({ ...got.excluded, eligible: got.eligible }).toEqual(expected)
      return expected
    }
    expect(await check()).toEqual({ no_address: 1, no_consent: 1, eligible: 2, suppressed: 3 })
    // A new address is not the blocked one any more, so its hash must not be the old one either.
    await env.DB.prepare('UPDATE customers SET email = ? WHERE tenant_id = ? AND id = ?').bind('fresh@example.com', b.id, ids[4]).run()
    expect(await check()).toMatchObject({ eligible: 3, suppressed: 2 })
  })
})

describe('stored balances', () => {
  it('follow the ledger wherever a change comes from', async () => {
    const b = await createBusiness()
    await b.owner.ok('PUT', '/loyalty/program', { active: true, pointsPerVisit: 10, referralPoints: 5 })
    await env.DB.prepare('UPDATE loyalty_programs SET started_at = ? WHERE tenant_id = ?').bind(new Date(Date.now() - 50 * DAY).toISOString(), b.id).run()
    const [a, friend] = [await createCustomer(b, { visits: [5, 3] }), await createCustomer(b)]
    const open = async () => (await b.owner.ok('GET', '/loyalty')).top.map((c: { id: string; points: number }) => [c.id, c.points])
    expect(await open()).toEqual([[a.id, 20]])
    await env.DB.prepare(`INSERT INTO referrals (id, tenant_id, referrer_id, customer_id, created_at) VALUES ('r' || ?1, ?1, ?2, ?3, ?4)`).bind(b.id, a.id, friend.id, new Date(Date.now() - 4 * DAY).toISOString()).run()
    expect(await open()).toEqual([[a.id, 20]])
    // The visit of the friend also pays the one who invited them.
    await b.owner.ok('POST', `/customers/${friend.id}/appointments`, { serviceId: null, staffId: null, startAt: new Date(Date.now() - DAY).toISOString(), status: 'completed' })
    expect(await open()).toEqual([[a.id, 25], [friend.id, 15]])
    await env.DB.prepare('DELETE FROM appointments WHERE tenant_id = ? AND customer_id = ?').bind(b.id, friend.id).run()
    expect(await open()).toEqual([[a.id, 20]])
    expect(await balanceOf(env, b.id, a.id)).toBe(20)
  })
})
