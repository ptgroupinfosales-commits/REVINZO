import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { confirmRequest, findRequest } from '../../src/worker/services/consent-requests'
import { Client, content, createBusiness, createCustomer, expectCode, grant, linkFor, mailTo, messages, rules, run, unique, updateSettings, type Business } from './helpers'

const confirming = async () => {
  const b = await createBusiness('Bloom')
  await updateSettings(b.id, (s) => (s.privacy.doubleOptIn = true))
  return b
}
const confirm = (token: string) => new Client().post('/public/consent', { token })
const customer = (b: Business, id: string) => b.owner.ok('GET', `/customers/${id}`)
const withdraw = (b: Business, id: string, channel = 'email') => b.owner.ok('POST', `/customers/${id}/consents`, { channel, purpose: 'marketing', action: 'withdrawn', evidence: 'Asked by phone' })
const eligible = async (b: Business, channel = 'email') => (await b.owner.ok('POST', '/campaigns/preview', { channel, rules: rules(), content })).eligible as number
const link = (email: string, n = 1) => linkFor(email, 'consent_confirm', 'c', n)

describe('confirmed consent', () => {
  it('counts only after the customer confirms from the mailbox', async () => {
    const b = await confirming()
    const { id, email } = await createCustomer(b, { consent: false, language: 'nl' })
    expect(await grant(b, id)).toMatchObject({ pending: true })
    const token = await link(email)
    expect((await mailTo(email))[0]).toMatchObject({ subject: 'Wil je aanbiedingen van Bloom?' })
    expect(JSON.stringify(await env.DB.prepare('SELECT * FROM consent_requests').all())).not.toContain(token)
    let c = await customer(b, id)
    expect(c).toMatchObject({ consents: [], consentEvents: [] })
    expect(c.consentRequest).not.toBeNull()
    expect(await eligible(b)).toBe(0)
    // Reading the page is not enough: mail programs open links by themselves.
    expect(await new Client().ok('GET', `/public/consent/${token}`)).toEqual({ businessName: 'Bloom', language: 'nl' })
    expect(await eligible(b)).toBe(0)

    expect((await confirm(token)).status).toBe(200)
    c = await customer(b, id)
    expect(c.consents).toMatchObject([{ channel: 'email', status: 'granted' }])
    expect(c.consentEvents).toMatchObject([{ action: 'granted', source: 'staff', evidence: 'Signed form at the desk', confirmedAt: expect.any(String) }])
    expect(c.consentRequest).toBeNull()
    expect(await eligible(b)).toBe(1)
    expectCode(await confirm(token), 404, 'link_invalid')
  })

  it('is needed for an email check-in too', async () => {
    const b = await confirming()
    const { code } = await b.owner.ok('GET', '/qr')
    await b.owner.ok('PUT', '/qr', { published: true, config: {} })
    const email = `q.${unique()}@example.com`
    await new Client().ok('POST', `/public/qr/${code}/checkin`, { firstName: 'Quin', email, phone: '0612345678', language: 'en', marketingChannels: ['email', 'sms'] })
    const [checkin] = (await b.owner.ok('GET', '/qr/checkins')).checkins
    const r = await b.owner.ok('POST', `/qr/checkins/${checkin.id}/confirm`, { customerId: null })
    expect(r).toMatchObject({ pending: ['email'], blocked: [] })
    expect((await customer(b, r.customerId)).consents).toMatchObject([{ channel: 'sms', status: 'granted' }])
    await confirm(await link(email))
    expect(await eligible(b)).toBe(1)
  })

  it('stops working when the address changes, the customer opts out or it is too old', async () => {
    const b = await confirming()
    const a = await createCustomer(b, { consent: false })
    await grant(b, a.id)
    const first = await link(a.email)
    const { customer: profile } = await customer(b, a.id)
    await b.owner.ok('PUT', `/customers/${a.id}`, { firstName: profile.firstName, email: `new.${unique()}@example.com` })
    expectCode(await confirm(first), 404, 'link_invalid')

    const c = await createCustomer(b, { consent: false })
    await grant(b, c.id)
    const second = await link(c.email)
    await withdraw(b, c.id)
    expectCode(await confirm(second), 404, 'link_invalid')

    const d = await createCustomer(b, { consent: false })
    await grant(b, d.id)
    const third = await link(d.email)
    await env.DB.prepare('UPDATE consent_requests SET expires_at = ? WHERE customer_id = ?').bind(new Date(Date.now() - 1000).toISOString(), d.id).run()
    expectCode(await confirm(third), 404, 'link_invalid')
    expect(await eligible(b)).toBe(0)
  })

  it('loses against an opt-out that arrives at the same moment', async () => {
    const b = await confirming()
    const { id, email } = await createCustomer(b, { consent: false })
    await grant(b, id)
    const request = (await findRequest(env, await link(email)))!
    await withdraw(b, id)
    await expect(confirmRequest(env, request, { email, phone: null })).rejects.toThrow()
    const c = await customer(b, id)
    expect(c.consents).toMatchObject([{ status: 'withdrawn' }])
    expect(c.consentEvents).toHaveLength(1)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM suppressions WHERE tenant_id = ?').bind(b.id).first('n')).toBe(1)
  })

  it('limits how often one address can be asked', async () => {
    const b = await confirming()
    const { id } = await createCustomer(b, { consent: false })
    for (let i = 0; i < 3; i++) await grant(b, id)
    expectCode(await b.owner.post(`/customers/${id}/consents`, { channel: 'email', purpose: 'marketing', action: 'granted', evidence: 'Again' }), 429, 'confirmation_limit')
  })

  it('is part of the download and disappears with the customer', async () => {
    const b = await confirming()
    const { id, email } = await createCustomer(b, { consent: false })
    await grant(b, id)
    await link(email)
    expect((await b.owner.ok('GET', `/customers/${id}/export`)).consentRequests).toMatchObject([{ source: 'staff' }])
    await b.owner.ok('DELETE', `/customers/${id}`)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM consent_requests WHERE customer_id = ?').bind(id).first('n')).toBe(0)
    expect(await mailTo(email)).toEqual([])
  })
})

describe('an opt-out', () => {
  // The business accepts first consent on paper here. Bringing consent back always needs the customer.
  it('cannot be undone by the team, only from the mailbox', async () => {
    const b = await createBusiness()
    const { id, email } = await createCustomer(b)
    expect(await eligible(b)).toBe(1)
    await withdraw(b, id)
    expect(await grant(b, id)).toMatchObject({ pending: true })
    expect((await customer(b, id)).consents).toMatchObject([{ status: 'withdrawn' }])
    expect(await eligible(b)).toBe(0)
    await confirm(await link(email))
    expect(await eligible(b)).toBe(1)
  })

  it('cannot be undone through a second profile with the same address', async () => {
    const b = await createBusiness()
    const { id, email } = await createCustomer(b)
    await withdraw(b, id)
    const twin = await b.owner.ok('POST', '/customers', { firstName: 'Twin', email, allowDuplicate: true })
    expect(await grant(b, twin.id)).toMatchObject({ pending: true })
    expect(await eligible(b)).toBe(0)
  })

  it('by phone can only be undone by the customer, through a link sent to that number', async () => {
    const b = await createBusiness()
    const { id, email } = await createCustomer(b, { phone: '0612345678', consent: false })
    await grant(b, id, 'sms')
    const campaign = (await b.owner.ok('POST', '/campaigns', { name: 'S', channel: 'sms', rules: rules(), content, scheduledAt: null })).id
    await b.owner.ok('POST', `/campaigns/${campaign}/submit`, {})
    await b.owner.ok('POST', `/campaigns/${campaign}/approve`, {})
    await run(b)
    const token = (await messages(b))[0]!.body!.match(/\/u\/(\S+)/)![1]!
    await withdraw(b, id, 'sms')
    expectCode(await b.owner.post(`/customers/${id}/consents`, { channel: 'sms', purpose: 'marketing', action: 'granted', evidence: 'Asked again' }), 409, 'opted_out_by_customer')
    expect(await mailTo(email)).toEqual([])
    const change = (sms: boolean) => new Client().ok('POST', '/public/preferences', { token, marketing: { sms } })
    expect(await change(true)).toMatchObject({ pending: [], blocked: [] })
    expect(await eligible(b, 'sms')).toBe(1)
    // Someone else has the old number after a change, and the link with it.
    await change(false)
    await b.owner.ok('PUT', `/customers/${id}`, { firstName: 'Casey', email, phone: '0687654321' })
    await env.DB.prepare(`INSERT INTO consents VALUES (?, ?, 'sms', 'marketing', 'withdrawn', ?) ON CONFLICT DO NOTHING`).bind(b.id, id, new Date().toISOString()).run()
    expect(await change(true)).toMatchObject({ blocked: ['sms'] })
  })

  it('on the preference page asks for a confirmation by email', async () => {
    const b = await createBusiness()
    const { id, email } = await createCustomer(b)
    const campaign = (await b.owner.ok('POST', '/campaigns', { name: 'S', channel: 'email', rules: rules(), content, scheduledAt: null })).id
    await b.owner.ok('POST', `/campaigns/${campaign}/submit`, {})
    await b.owner.ok('POST', `/campaigns/${campaign}/approve`, {})
    await run(b)
    const token = (await messages(b))[0]!.body!.match(/\/u\/(\S+)/)![1]!
    const change = (on: boolean) => new Client().ok('POST', '/public/preferences', { token, marketing: { email: on } })
    await change(false)
    // A forwarded message must not be enough to sign somebody up again.
    expect(await change(true)).toMatchObject({ pending: ['email'] })
    expect((await customer(b, id)).consents).toMatchObject([{ status: 'withdrawn' }])
    await confirm(await link(email))
    expect((await customer(b, id)).consents).toMatchObject([{ status: 'granted' }])
  })

  it('set by the business itself is never lifted by a link', async () => {
    const b = await createBusiness()
    const { id, email } = await createCustomer(b)
    await withdraw(b, id)
    await grant(b, id)
    const token = await link(email)
    await b.owner.ok('POST', '/business/suppressions', { channel: 'email', address: email })
    await confirm(token)
    expect(await eligible(b)).toBe(0)
    expectCode(await b.owner.post(`/customers/${id}/consents`, { channel: 'email', purpose: 'marketing', action: 'granted', evidence: 'Asked again' }), 409, 'opted_out_by_customer')
  })

  it('still works from an old message after the profile was merged', async () => {
    const b = await createBusiness()
    const { id, email } = await createCustomer(b)
    const campaign = (await b.owner.ok('POST', '/campaigns', { name: 'S', channel: 'email', rules: rules(), content, scheduledAt: null })).id
    await b.owner.ok('POST', `/campaigns/${campaign}/submit`, {})
    await b.owner.ok('POST', `/campaigns/${campaign}/approve`, {})
    await run(b)
    const token = (await messages(b))[0]!.body!.match(/\/u\/(\S+)/)![1]!
    const keep = async (removed: string) => {
      const { id: next } = await b.owner.ok('POST', '/customers', { firstName: 'Kept', email, allowDuplicate: true })
      await b.owner.ok('POST', `/customers/${next}/merge`, { otherId: removed })
      return next as string
    }
    const last = await keep(await keep(id))
    expect((await customer(b, last)).consents).toMatchObject([{ status: 'granted' }])
    expect((await new Client().post(`/public/unsubscribe/${token}`)).status).toBe(200)
    expect((await customer(b, last)).consents).toMatchObject([{ status: 'withdrawn' }])
  })
})
