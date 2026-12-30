import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { cleanUp } from '../../src/worker/jobs'
import { requestUrl } from '../../src/worker/services/booking-requests'
import { addMember, Client, createBusiness, createCustomer, daysFromNow, expectCode, messages, plan, run, serviceId, updateSettings, type Business } from './helpers'

const day = (n: number) => daysFromNow(n).slice(0, 10)
const tokenFor = async (b: Business, id: string) => (await requestUrl(env, b.id, id)).split('/b/')[1]!
const ask = (token: string, change: object = {}) => new Client().post('/public/booking', { token, day: day(5), part: 'morning', note: 'After ten', ...change })
const listed = async (b: Business) => (await b.owner.ok('GET', '/customers/requests')).requests

describe('requests for a visit', () => {
  it('go from the link of the customer to a planned visit', async () => {
    const b = await createBusiness('Bloom')
    const { id } = await createCustomer(b, { firstName: 'Mila', visits: [50] })
    const service = await serviceId(b)
    const token = await tokenFor(b, id)
    const page = await new Client().ok('GET', `/public/booking/${token}`)
    expect(page).toMatchObject({ businessName: 'Bloom', open: true, request: null })
    expect(JSON.stringify(page)).not.toContain('Mila')

    expect((await ask(token, { serviceId: service })).status).toBe(201)
    expect((await b.owner.ok('GET', '/growth/overview')).todo.bookingRequests).toBe(1)
    const [r] = await listed(b)
    expect(r).toMatchObject({ customerId: id, customerName: 'Mila', day: day(5), part: 'morning', note: 'After ten', serviceName: 'Haircut' })

    // The team member plans it. A second attempt finds nothing to do.
    const staff = await addMember(b, 'staff')
    expectCode(await staff.post(`/customers/requests/${r.id}/plan`, { startAt: daysFromNow(-1) }), 422, 'validation_failed')
    const both = await Promise.all([1, 2].map(() => staff.post(`/customers/requests/${r.id}/plan`, { startAt: daysFromNow(5), serviceId: service })))
    expect(both.map((x) => x.status).sort()).toEqual([201, 409])
    expect(await listed(b)).toEqual([])
    const { appointments, customer } = await b.owner.ok('GET', `/customers/${id}`)
    expect(appointments.filter((a: { status: string }) => a.status === 'booked')).toHaveLength(1)
    expect(customer.retention.status).toBe('booked')
    expect((await new Client().ok('GET', `/public/booking/${token}`)).request).toBeNull()
  })

  it('stay one per customer: a new one replaces it, and the customer can withdraw it', async () => {
    const b = await createBusiness()
    const { id } = await createCustomer(b)
    const token = await tokenFor(b, id)
    await ask(token)
    const [first] = await listed(b)
    await ask(token, { day: day(7), part: 'evening', note: '' })
    const [second, ...more] = await listed(b)
    expect(more).toEqual([])
    expect(second).toMatchObject({ day: day(7), part: 'evening' })
    // Somebody still looked at the old one.
    expectCode(await b.owner.post(`/customers/requests/${first.id}/plan`, { startAt: daysFromNow(5) }), 409, 'request_closed')
    await new Client().ok('POST', '/public/booking/withdraw', { token })
    expect(await listed(b)).toEqual([])
    expectCode(await b.owner.post(`/customers/requests/${second.id}/decline`), 409, 'request_closed')
  })

  it('refuse days out of range, services of others, wrong links and too many attempts', async () => {
    const [b, other] = [await createBusiness(), await createBusiness()]
    const { id } = await createCustomer(b)
    const token = await tokenFor(b, id)
    for (const d of [day(-2), day(95), '2026-02-30', '']) expectCode(await ask(token, { day: d }), 422, 'validation_failed')
    expectCode(await ask(token, { serviceId: await serviceId(other) }), 422, 'validation_failed')
    expectCode(await ask(token.slice(0, -1)), 404, 'not_found')
    // Signed for the other business, with a customer of this one.
    expectCode(await ask(await tokenFor(other, id)), 404, 'not_found')
    let last = 0
    for (let i = 0; i < 11; i++) last = (await ask(token)).status
    expect(last).toBe(429)
  })

  it('are closed with an own booking page, by the setting, or without the module', async () => {
    const b = await createBusiness()
    const { id } = await createCustomer(b)
    const token = await tokenFor(b, id)
    await updateSettings(b.id, (s) => void (s.contact.bookingUrl = 'https://book.example.com'))
    expect(await new Client().ok('GET', `/public/booking/${token}`)).toMatchObject({ open: false, bookingUrl: 'https://book.example.com' })
    expectCode(await ask(token), 409, 'requests_closed')
    await updateSettings(b.id, (s) => void ((s.contact.bookingUrl = ''), (s.contact.bookingRequests = false)))
    expectCode(await ask(token), 409, 'requests_closed')
  })

  it('open from the loyalty card, and stop with it when the card link is replaced', async () => {
    const b = await createBusiness()
    const { id } = await createCustomer(b)
    await b.owner.ok('PUT', '/loyalty/program', { active: true, pointsPerVisit: 10, referralPoints: 0 })
    const card = (await b.owner.ok('GET', `/loyalty/customers/${id}`)).cardUrl.split('/p/')[1]
    expect((await new Client().ok('GET', `/public/card/${card}`)).takesRequests).toBe(true)
    const old = await tokenFor(b, id)
    expect([(await ask(card)).status, (await ask(old)).status]).toEqual([201, 201])
    await b.owner.ok('POST', `/loyalty/customers/${id}/card/replace`)
    for (const t of [card, old]) expectCode(await ask(t), 404, 'not_found')
    expect((await ask(await tokenFor(b, id))).status).toBe(201)
  })

  it('follow a merged customer, and are deleted when old', async () => {
    const b = await createBusiness()
    const keep = await createCustomer(b, { phone: '+31612345678' })
    const { id: other } = await b.owner.ok('POST', '/customers', { firstName: 'Casey', email: '', phone: '+31612345678', allowDuplicate: true })
    const token = await tokenFor(b, other)
    await ask(token)
    await b.owner.ok('POST', `/customers/${keep.id}/merge`, { otherId: other })
    expect(await listed(b)).toMatchObject([{ customerId: keep.id }])
    expect((await new Client().ok('GET', `/public/booking/${token}`)).request).toMatchObject({ part: 'morning' })
    await env.DB.prepare('UPDATE booking_requests SET created_at = ? WHERE tenant_id = ?').bind(daysFromNow(-181), b.id).run()
    await cleanUp(env, new Date())
    expect(await listed(b)).toEqual([])
  })

  it('come from the link in a reminder, and stop the next reminder', async () => {
    const b = await createBusiness()
    const { rules } = await b.owner.ok('GET', '/care/rules')
    await b.owner.ok('POST', `/care/rules/${rules.find((r: { kind: string }) => r.kind === 'rebook_reminder').id}/enable`)
    const service = await serviceId(b)
    const open = await createCustomer(b, { visits: [45] })
    await plan(b)
    await run(b)
    const [sent] = await messages(b)
    const token = sent!.body!.match(/\/b\/([\w.~-]+)/)![1]!
    expect((await ask(token, { serviceId: service })).status).toBe(201)
    expect(await listed(b)).toMatchObject([{ customerId: open.id }])

    // Planned before the customer asked: the last check before sending notices it.
    const late = await createCustomer(b, { visits: [45] })
    await plan(b)
    await ask(await tokenFor(b, late.id))
    await run(b)
    expect((await messages(b)).find((m) => m.customer_id === late.id)).toMatchObject({ status: 'skipped', reason: 'visit_requested' })
  })
})
