import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import type { MessageProvider } from '../../src/worker/providers/message-provider'
import { MockMessageProvider } from '../../src/worker/providers/mock-message-provider'
import {
  addMember,
  approvedCampaign,
  Client,
  content,
  createBusiness,
  createCampaign,
  createCustomer,
  DAY,
  daysFromNow,
  deliveries,
  expectCode,
  grant,
  linkFor,
  messages,
  plan,
  rules,
  run,
  serviceId,
  unique,
  updateSettings,
  type Business,
} from './helpers'

const statuses = async (b: Business) => (await messages(b)).map((m) => [m.status, m.reason])
const withdraw = (b: Business, id: string, purpose = 'marketing') => b.owner.ok('POST', `/customers/${id}/consents`, { channel: 'email', purpose, action: 'withdrawn', evidence: 'Asked by phone' })
/** Runs `hook` at the last moment before delivery. */
const provider = (over: Partial<MessageProvider> = {}): MessageProvider => {
  const mock = new MockMessageProvider(env.DB)
  return { key: 'mock', simulated: true, supportsIdempotency: true, send: (m) => mock.send(m), ...over }
}

describe('campaign flow', () => {
  it('previews who is included and why others are not', async () => {
    const b = await createBusiness('Bloom')
    await createCustomer(b, { firstName: 'Yes', visits: [50] })
    await createCustomer(b, { firstName: 'NoConsent', visits: [50], consent: false })
    const out = await createCustomer(b, { firstName: 'OptedOut', visits: [50] })
    await withdraw(b, out.id)
    await createCustomer(b, { firstName: 'Booked', visits: [50], booking: 3 })
    await createCustomer(b, { firstName: 'Recent', visits: [3] })
    const p = await b.owner.ok('POST', '/campaigns/preview', { channel: 'email', rules: rules({ retention: ['due'] }), content })
    expect(p).toMatchObject({ matched: 3, eligible: 1, excluded: { no_consent: 1, suppressed: 1 }, stale: false })
    expect(p.recipients.map((r: { name: string }) => r.name)).toEqual(['Yes'])
    expect(p.message.body).toContain('Hi Yes, see you at Bloom')
    expect(p.message.body).toContain('Unsubscribe:')
    expect(p.message.body).not.toMatch(/~/) // no live unsubscribe token
    expect(await messages(b)).toEqual([])
  })

  it('sends nothing before an owner approves, then simulates delivery once', async () => {
    const b = await createBusiness()
    await createCustomer(b)
    const manager = await addMember(b, 'manager')
    const id = await createCampaign(b)
    await run(b)
    expectCode(await b.owner.post(`/campaigns/${id}/approve`), 409, 'campaign_not_pending')
    await manager.ok('POST', `/campaigns/${id}/submit`, {})
    await run(b)
    expect(await messages(b)).toEqual([])
    expectCode(await manager.post(`/campaigns/${id}/approve`), 403, 'forbidden')
    expectCode(await b.owner.put(`/campaigns/${id}`, { name: 'Changed', channel: 'email', rules: {}, content }), 409, 'campaign_not_editable')
    await b.owner.ok('POST', `/campaigns/${id}/approve`, {})
    expect(await run(b)).toMatchObject({ sent: 1 })
    expect(await run(b)).toMatchObject({ sent: 0 })
    expect(await deliveries(b)).toBe(1)
    const detail = await b.owner.ok('GET', `/campaigns/${id}`)
    expect(detail.campaign.status).toBe('completed')
    expect(detail.statuses).toEqual([{ status: 'sent', reason: null, count: 1 }])
  })

  it('sends only to the approved list, even if more people match later', async () => {
    const b = await createBusiness()
    await createCustomer(b)
    const id = await createCampaign(b)
    await b.owner.ok('POST', `/campaigns/${id}/submit`, {})
    await createCustomer(b, { firstName: 'Late' })
    await b.owner.ok('POST', `/campaigns/${id}/approve`, {})
    await run(b)
    expect(await messages(b)).toHaveLength(1)
  })

  it('refuses to submit without recipients', async () => {
    const b = await createBusiness()
    await createCustomer(b, { consent: false })
    expectCode(await b.owner.post(`/campaigns/${await createCampaign(b)}/submit`), 409, 'no_recipients')
  })

  it('waits for the scheduled time', async () => {
    const b = await createBusiness()
    await createCustomer(b)
    await approvedCampaign(b, rules(), daysFromNow(2))
    await run(b)
    expect(await messages(b)).toEqual([])
    expect(await run(b, new Date(Date.now() + 2 * DAY + 60_000))).toMatchObject({ sent: 1 })
  })

  it('returns a campaign to draft', async () => {
    const b = await createBusiness()
    await createCustomer(b)
    const id = await createCampaign(b)
    await b.owner.ok('POST', `/campaigns/${id}/submit`, {})
    await b.owner.ok('POST', `/campaigns/${id}/reject`, {})
    expect(await b.owner.ok('GET', `/campaigns/${id}`)).toMatchObject({ campaign: { status: 'draft' }, recipientCount: 0 })
  })

  it('reports visits after a message as observed results', async () => {
    const b = await createBusiness()
    const { id: customer } = await createCustomer(b, { visits: [60] })
    const id = await approvedCampaign(b)
    await run(b)
    await b.owner.ok('POST', `/customers/${customer}/appointments`, { startAt: new Date().toISOString(), status: 'completed' })
    expect((await b.owner.ok('GET', `/campaigns/${id}`)).results).toEqual({ customersWithVisit: 1, windowDays: 30 })
  })
})

describe('stopping', () => {
  it('cancels a scheduled campaign', async () => {
    const b = await createBusiness()
    await createCustomer(b)
    const id = await approvedCampaign(b, rules(), daysFromNow(1))
    await b.owner.ok('POST', `/campaigns/${id}/cancel`, {})
    await run(b, new Date(Date.now() + 2 * DAY))
    expect(await messages(b)).toEqual([])
    expectCode(await b.owner.post(`/campaigns/${id}/cancel`), 409, 'campaign_finished')
  })

  it('cancels in the middle of sending', async () => {
    const b = await createBusiness()
    for (let i = 0; i < 3; i++) await createCustomer(b)
    const id = await approvedCampaign(b)
    let sent = 0
    const p = provider({
      send: async () => {
        sent++
        await b.owner.ok('POST', `/campaigns/${id}/cancel`, {})
        return { ok: true, providerMessageId: 'x' }
      },
    })
    await run(b, new Date(), p)
    await run(b)
    expect(sent).toBe(1)
    expect((await messages(b)).map((m) => m.status).sort()).toEqual(['cancelled', 'cancelled', 'sent'])
  })

  it('stops everything at once and lets only the owner resume', async () => {
    const b = await createBusiness()
    const manager = await addMember(b, 'manager')
    for (let i = 0; i < 3; i++) await createCustomer(b)
    await approvedCampaign(b)
    let sent = 0
    await run(
      b,
      new Date(),
      provider({
        send: async () => {
          sent++
          await manager.ok('POST', '/business/sending/stop', {})
          return { ok: true, providerMessageId: 'x' }
        },
      }),
    )
    expect(sent).toBe(1)
    expect(await run(b)).toMatchObject({ paused: true, sent: 0 })
    expect((await b.owner.ok('GET', '/auth/me')).business.sendingPaused).toBe(true)
    expectCode(await manager.post('/business/sending/resume'), 403, 'forbidden')
    await b.owner.ok('POST', '/business/sending/resume', {})
    expect(await run(b)).toMatchObject({ sent: 2 })
  })

  it('has a platform-wide stop', async () => {
    const b = await createBusiness()
    await createCustomer(b)
    await approvedCampaign(b)
    await env.DB.prepare('UPDATE platform_state SET sending_paused = 1').run()
    try {
      expect(await run(b)).toMatchObject({ paused: true })
      expect(await messages(b)).toEqual([])
    } finally {
      await env.DB.prepare('UPDATE platform_state SET sending_paused = 0').run()
    }
    expect(await run(b)).toMatchObject({ sent: 1 })
  })
})

describe('final permission check', () => {
  it('respects consent withdrawn after approval', async () => {
    const b = await createBusiness()
    const { id } = await createCustomer(b)
    await approvedCampaign(b)
    await withdraw(b, id)
    await run(b)
    expect(await statuses(b)).toEqual([['skipped', 'suppressed']])
    expect(await deliveries(b)).toBe(0)
  })

  it('respects a withdrawal in the instant before sending', async () => {
    const b = await createBusiness()
    const first = await createCustomer(b, { firstName: 'A' })
    const second = await createCustomer(b, { firstName: 'B' })
    await approvedCampaign(b)
    const p = provider({
      send: async (m) => {
        await withdraw(b, m.to === first.email ? second.id : first.id)
        return { ok: true, providerMessageId: 'x' }
      },
    })
    expect(await run(b, new Date(), p)).toMatchObject({ sent: 1 })
    expect((await messages(b)).map((m) => m.status).sort()).toEqual(['cancelled', 'sent'])
  })

  it('notices a booking, a new address or a deletion made while the batch is running', async () => {
    const b = await createBusiness()
    for (const firstName of ['A', 'B', 'C', 'D']) await createCustomer(b, { firstName, visits: [50] })
    await approvedCampaign(b, rules({ retention: ['due'] }))
    const p = provider({
      send: async (m) => {
        const others = (await messages(b)).filter((x) => x.id !== m.messageId).map((x) => x.customer_id)
        await b.owner.ok('POST', `/customers/${others[0]}/appointments`, { startAt: daysFromNow(2), status: 'booked' })
        await b.owner.ok('PUT', `/customers/${others[1]}`, { firstName: 'New', email: `new.${unique()}@example.com` })
        await b.owner.request('DELETE', `/customers/${others[2]}`)
        return { ok: true, providerMessageId: 'x' }
      },
    })
    expect(await run(b, new Date(Date.now() + 1000), p)).toMatchObject({ sent: 1 })
    expect((await messages(b)).filter((m) => m.status === 'sent')).toHaveLength(1)
  })

  it('skips people who booked or came back after approval', async () => {
    const b = await createBusiness()
    const booked = await createCustomer(b, { visits: [50] })
    const returned = await createCustomer(b, { visits: [50] })
    await approvedCampaign(b, rules({ retention: ['due'] }))
    await b.owner.ok('POST', `/customers/${booked.id}/appointments`, { startAt: daysFromNow(2), status: 'booked' })
    await b.owner.ok('POST', `/customers/${returned.id}/appointments`, { startAt: new Date().toISOString(), status: 'completed' })
    await run(b, new Date(Date.now() + 1000))
    const result = Object.fromEntries((await messages(b)).map((m) => [m.customer_id, m.reason]))
    expect(result).toEqual({ [booked.id]: 'already_booked', [returned.id]: 'visited_since' })
  })

  it('keeps the frequency limit across campaigns', async () => {
    const b = await createBusiness()
    await updateSettings(b.id, (s) => (s.messaging.marketingMax = 1))
    await createCustomer(b)
    await approvedCampaign(b)
    await approvedCampaign(b)
    expect(await run(b)).toMatchObject({ sent: 1, skipped: 1 })
    expect(await statuses(b)).toEqual(expect.arrayContaining([['sent', null], ['skipped', 'frequency_limit']]))
    await approvedCampaign(b)
    expect(await run(b, new Date(Date.now() + 31 * DAY))).toMatchObject({ skipped: 0, sent: 1 })
  })

  it('waits out quiet hours', async () => {
    const b = await createBusiness()
    await updateSettings(b.id, (s) => (s.messaging.quietHoursEnabled = true))
    await createCustomer(b)
    await approvedCampaign(b)
    const night = new Date(Math.floor(Date.now() / DAY) * DAY + DAY + 23.5 * 3_600_000)
    expect(await run(b, night)).toMatchObject({ deferred: 1, sent: 0 })
    const [m] = await messages(b)
    expect(m).toMatchObject({ status: 'queued', reason: 'quiet_hours', attempts: 0 })
    expect(await run(b, new Date(m!.next_attempt_at))).toMatchObject({ sent: 1 })
  })

  it('holds back visit-based messages while data is stale', async () => {
    const b = await createBusiness()
    await createCustomer(b, { visits: [50] })
    const waiting = await createCampaign(b, rules({ retention: ['due'] }))
    await approvedCampaign(b, rules({ retention: ['due'] }))
    await b.owner.ok('PUT', '/sync/mode', { mode: 'csv' })
    expect(await run(b)).toMatchObject({ deferred: 1, sent: 0 })
    expect(await statuses(b)).toEqual([['queued', 'data_stale']])
    expectCode(await b.owner.post(`/campaigns/${waiting}/submit`), 409, 'data_stale')
    expect(await b.owner.ok('GET', '/growth/recommendations')).toMatchObject({ actionable: false, freshness: { state: 'never' } })
  })

  it('applies a manual block to service messages too', async () => {
    const b = await createBusiness()
    const { email } = await createCustomer(b, { booking: 0.5 })
    await b.owner.ok('POST', '/business/suppressions', { channel: 'email', address: email })
    const rule = (await b.owner.ok('GET', '/care/rules')).rules.find((r: { kind: string }) => r.kind === 'pre_service')
    await b.owner.ok('POST', `/care/rules/${rule.id}/enable`, {})
    await plan(b)
    await run(b)
    expect(await statuses(b)).toEqual([['skipped', 'suppressed']])
  })
})

describe('delivery reliability', () => {
  it('retries temporary failures with a delay and gives up on permanent ones', async () => {
    const b = await createBusiness()
    await createCustomer(b, { email: `x${unique()}+flaky@example.com` })
    await createCustomer(b, { email: `x${unique()}+fail@example.com` })
    await approvedCampaign(b)
    const t = Date.now() + 1000
    expect(await run(b, new Date(t))).toMatchObject({ retrying: 1, failed: 1 })
    expect(await run(b, new Date(t + 60_000))).toMatchObject({ sent: 0 })
    expect(await run(b, new Date(t + 6 * 60_000))).toMatchObject({ sent: 1 })
    expect(await statuses(b)).toEqual(expect.arrayContaining([['failed', 'invalid_recipient'], ['sent', null]]))
  })

  it('stops after four attempts', async () => {
    const b = await createBusiness()
    await createCustomer(b)
    await approvedCampaign(b)
    let calls = 0
    const down = provider({ send: async () => (calls++, { ok: false, permanent: false, code: 'down' }) })
    for (let i = 0; i < 8; i++) await run(b, new Date(Date.now() + 1000 + i * 3_600_000), down)
    expect(calls).toBe(4)
    expect(await statuses(b)).toEqual([['failed', 'down']])
  })

  it('does not duplicate with overlapping runs', async () => {
    const b = await createBusiness()
    for (let i = 0; i < 5; i++) await createCustomer(b)
    await approvedCampaign(b)
    const sent: string[] = []
    const p = provider({ send: async (m) => (sent.push(m.messageId), { ok: true, providerMessageId: m.messageId }) })
    await Promise.all([run(b, new Date(), p), run(b, new Date(), p), run(b, new Date(), p)])
    expect(sent).toHaveLength(5)
    expect(new Set(sent).size).toBe(5)
  })

  it('recovers from a crash after sending without a second message', async () => {
    const b = await createBusiness()
    await createCustomer(b)
    await approvedCampaign(b)
    const mock = new MockMessageProvider(env.DB)
    const crash = provider({
      send: async (m) => {
        await mock.send(m)
        throw new Error('connection lost')
      },
    })
    await run(b, new Date(), crash)
    expect((await messages(b))[0]!.status).toBe('dispatching')
    expect(await run(b, new Date(Date.now() + 5 * 60_000))).toMatchObject({ sent: 1 })
    expect(await deliveries(b)).toBe(1)
  })

  it('never repeats an unknown outcome when the provider cannot deduplicate', async () => {
    const b = await createBusiness()
    await createCustomer(b)
    await approvedCampaign(b)
    let calls = 0
    const risky = provider({
      supportsIdempotency: false,
      send: async () => {
        calls++
        throw new Error('timeout')
      },
    })
    await run(b, new Date(), risky)
    await run(b, new Date(Date.now() + 5 * 60_000), risky)
    expect(calls).toBe(1)
    expect(await statuses(b)).toEqual([['failed', 'unknown_outcome']])
  })
})

describe('unsubscribe and preferences', () => {
  const token = async (b: Business) => /\/u\/(\S+)/.exec((await messages(b))[0]!.body!)![1]!

  it('unsubscribes with one click, without a session, but not on opening the link', async () => {
    const b = await createBusiness()
    const { id } = await createCustomer(b)
    await approvedCampaign(b)
    await run(b)
    const t = await token(b)
    const anyone = new Client()
    expect(await anyone.ok('GET', `/public/preferences/${t}`)).toMatchObject({ marketing: { email: true } })
    expect((await b.owner.ok('GET', `/customers/${id}`)).consents[0].status).toBe('granted')
    // Mail clients send no Origin header.
    expect((await anyone.request('POST', `/public/unsubscribe/${t}`, undefined, { origin: null })).status).toBe(200)
    const c = await b.owner.ok('GET', `/customers/${id}`)
    expect(c.consents[0].status).toBe('withdrawn')
    expect(c.consentEvents[0]).toMatchObject({ source: 'unsubscribe', action: 'withdrawn' })
    expectCode(await b.owner.post(`/campaigns/${await createCampaign(b)}/submit`), 409, 'no_recipients')
  })

  it('survives deleting and re-importing the customer', async () => {
    const b = await createBusiness()
    const { id, email } = await createCustomer(b)
    await withdraw(b, id)
    await b.owner.ok('DELETE', `/customers/${id}`)
    const { id: imp } = await b.owner.ok('POST', '/customers/imports', { kind: 'customers', filename: 'f', csv: `first_name,email,email_marketing_consent,consent_source\nBack,${email},yes,Old list` })
    await b.owner.ok('POST', `/customers/imports/${imp}/commit`, { duplicateStrategy: 'skip' })
    expectCode(await b.owner.post(`/campaigns/${await createCampaign(b)}/submit`), 409, 'no_recipients')
    // The team cannot end it. Only the customer can, from the mailbox.
    const back = (await b.owner.ok('GET', '/customers')).customers[0].id
    expect(await grant(b, back)).toMatchObject({ pending: true })
    expectCode(await b.owner.post(`/campaigns/${await createCampaign(b)}/submit`), 409, 'no_recipients')
    await new Client().ok('POST', '/public/consent', { token: await linkFor(email, 'consent_confirm', 'c') })
    expect((await b.owner.post(`/campaigns/${await createCampaign(b)}/submit`)).status).toBe(200)
  })

  it('rejects forged tokens', async () => {
    const b = await createBusiness()
    const { id } = await createCustomer(b)
    await approvedCampaign(b)
    await run(b)
    const t = await token(b)
    const [payload, sig] = t.split('~') as [string, string]
    for (const bad of [`${payload}~${sig.slice(0, -1)}x`, `${payload.replace(id, '0'.repeat(36))}~${sig}`, payload, 'x']) {
      expect((await new Client().post(`/public/unsubscribe/${bad}`)).status).toBe(404)
    }
    // A feedback link is signed for another purpose.
    expect((await new Client().get(`/public/feedback/${t}`)).status).toBe(404)
  })
})

describe('customer care', () => {
  const enable = async (b: Business, kind: string, change: Record<string, unknown> = {}) => {
    const rule = (await b.owner.ok('GET', '/care/rules')).rules.find((r: { kind: string }) => r.kind === kind)
    if (Object.keys(change).length) await b.owner.ok('PUT', `/care/rules/${rule.id}`, { ...rule, ...change })
    await b.owner.ok('POST', `/care/rules/${rule.id}/enable`, {})
    return rule.id as string
  }

  it('is off by default', async () => {
    const b = await createBusiness()
    await createCustomer(b, { visits: [45, 1], booking: 0.5 })
    await plan(b)
    expect(await messages(b)).toEqual([])
  })

  it('sends pre-service instructions once, without marketing consent', async () => {
    const b = await createBusiness()
    await createCustomer(b, { booking: 0.5, consent: false })
    await createCustomer(b, { booking: 5, consent: false })
    await enable(b, 'pre_service')
    await plan(b)
    await plan(b)
    expect(await run(b)).toMatchObject({ sent: 1 })
    const [m] = await messages(b)
    expect(m!.body).toContain('Haircut')
    expect(m!.body).not.toContain('{{')
    expect(m!.body).not.toContain('Unsubscribe')
  })

  it('drops the message when the appointment is cancelled', async () => {
    const b = await createBusiness()
    const { id } = await createCustomer(b, { booking: 0.5 })
    await enable(b, 'pre_service')
    await plan(b)
    const a = (await b.owner.ok('GET', `/customers/${id}`)).appointments[0]
    await b.owner.ok('PUT', `/customers/${id}/appointments/${a.id}`, { startAt: a.startAt, status: 'cancelled' })
    await run(b)
    expect(await statuses(b)).toEqual([['skipped', 'appointment_changed']])
  })

  it('never messages visits from before the rule was enabled', async () => {
    const b = await createBusiness()
    await createCustomer(b, { visits: [1.2] })
    await enable(b, 'thank_you', { offsetHours: 1 })
    await plan(b)
    expect(await messages(b)).toEqual([])
    const { id } = await createCustomer(b)
    await b.owner.ok('POST', `/customers/${id}/appointments`, { serviceId: await serviceId(b), startAt: new Date().toISOString(), status: 'completed' })
    await plan(b, new Date(Date.now() + 2 * 3_600_000))
    expect(await messages(b)).toHaveLength(1)
  })

  it('reminds due customers once per visit and skips those who booked', async () => {
    const b = await createBusiness()
    await createCustomer(b, { visits: [45] })
    const { id } = await createCustomer(b, { visits: [45] })
    await enable(b, 'rebook_reminder')
    await plan(b)
    await plan(b, new Date(Date.now() + DAY))
    await b.owner.ok('POST', `/customers/${id}/appointments`, { startAt: daysFromNow(3), status: 'booked' })
    expect(await run(b)).toMatchObject({ sent: 1, skipped: 1 })
    expect(await messages(b)).toHaveLength(2)
  })

  it('needs a new approval after a change, and withdraws queued messages', async () => {
    const b = await createBusiness()
    const manager = await addMember(b, 'manager')
    await createCustomer(b, { booking: 0.5 })
    const id = await enable(b, 'pre_service')
    await plan(b)
    const rule = (await b.owner.ok('GET', '/care/rules')).rules.find((r: { id: string }) => r.id === id)
    await manager.ok('PUT', `/care/rules/${id}`, { ...rule, offsetHours: 12 })
    expect((await b.owner.ok('GET', '/care/rules')).rules.find((r: { id: string }) => r.id === id).enabled).toBe(false)
    expect(await statuses(b)).toEqual([['cancelled', 'rule_disabled']])
  })

  it('collects private feedback once', async () => {
    const b = await createBusiness()
    await enable(b, 'feedback_request', { offsetHours: 1 })
    const { id } = await createCustomer(b, { firstName: 'Fay' })
    await b.owner.ok('POST', `/customers/${id}/appointments`, { startAt: new Date().toISOString(), status: 'completed' })
    const later = new Date(Date.now() + 2 * 3_600_000)
    await plan(b, later)
    await run(b, later)
    const token = /\/f\/(\S+)/.exec((await messages(b))[0]!.body!)![1]
    const anyone = new Client()
    expect(await anyone.ok('GET', `/public/feedback/${token}`)).toMatchObject({ answered: false })
    await anyone.ok('POST', '/public/feedback', { token, rating: 2, comment: 'Too long a wait' })
    expectCode(await anyone.post('/public/feedback', { token, rating: 5 }), 409, 'already_answered')
    const { feedback } = await b.owner.ok('GET', '/care/feedback')
    expect(feedback).toEqual([expect.objectContaining({ rating: 2, customerName: 'Fay' })])
    expect((await b.owner.ok('GET', '/growth/overview')).todo.openComplaints).toBe(1)
  })
})
