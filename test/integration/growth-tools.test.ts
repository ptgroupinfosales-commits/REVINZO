import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { addMember, Client, content, createBusiness, createCustomer, DAY, deliveries, expectCode, messages, plan, rules, run, updateSettings, type Business } from './helpers'

const today = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(new Date(Date.now() + offset * DAY)).slice(5)
async function enable(b: Business, kind: string, change: object = {}): Promise<string> {
  const { rules: list } = await b.owner.ok('GET', '/care/rules')
  const rule = list.find((r: { kind: string }) => r.kind === kind)
  await b.owner.ok('PUT', `/care/rules/${rule.id}`, { ...rule, content, ...change })
  await b.owner.ok('POST', `/care/rules/${rule.id}/enable`)
  return rule.id
}

describe('come-back messages', () => {
  it('reach only inactive customers with consent, once per last visit', async () => {
    const b = await createBusiness()
    const away = await createCustomer(b, { visits: [300] })
    await createCustomer(b, { visits: [300], consent: false })
    await createCustomer(b, { visits: [45] })
    await createCustomer(b, { visits: [300], booking: 5 })
    const id = await enable(b, 'win_back')
    expect((await b.owner.ok('GET', `/care/rules/${id}/preview`)).matchingNow).toBe(2)
    await plan(b)
    await plan(b)
    await run(b)
    const list = await messages(b)
    expect(list.filter((m) => m.status === 'sent').map((m) => [m.customer_id, m.kind])).toEqual([[away.id, 'win_back']])
    expect(list.filter((m) => m.status !== 'sent').map((m) => m.reason)).toEqual(['no_consent'])
  })
  it('are not sent to someone who came back meanwhile', async () => {
    const b = await createBusiness()
    const c = await createCustomer(b, { visits: [300] })
    await enable(b, 'win_back')
    await plan(b)
    await b.owner.ok('POST', `/customers/${c.id}/appointments`, { serviceId: null, startAt: new Date(Date.now() - 1000).toISOString(), status: 'completed' })
    await run(b)
    expect((await messages(b)).map((m) => m.reason)).toEqual(['no_longer_due'])
  })
})

describe('birthday messages', () => {
  const withBirthday = async (b: Business, birthday: string | null, consent = true) => {
    const c = await createCustomer(b, { consent })
    const { customer } = await b.owner.ok('GET', `/customers/${c.id}`)
    await b.owner.ok('PUT', `/customers/${c.id}`, { ...customer, phone: '', birthday })
    return c
  }
  it('go out on the day, once a year, and only with consent', async () => {
    const b = await createBusiness()
    const c = await withBirthday(b, today())
    await withBirthday(b, today(1))
    await withBirthday(b, today(), false)
    await enable(b, 'birthday')
    await plan(b)
    await plan(b)
    await run(b)
    const list = await messages(b)
    expect(list).toHaveLength(2)
    expect(list.filter((m) => m.status === 'sent').map((m) => [m.customer_id, m.kind])).toEqual([[c.id, 'birthday']])
  })
  it('are dropped when the date was wrong', async () => {
    const b = await createBusiness()
    const c = await withBirthday(b, today())
    await enable(b, 'birthday')
    await plan(b)
    const { customer } = await b.owner.ok('GET', `/customers/${c.id}`)
    await b.owner.ok('PUT', `/customers/${c.id}`, { ...customer, phone: '', birthday: null })
    await run(b)
    expect((await messages(b)).map((m) => m.reason)).toEqual(['expired'])
  })
  it('refuses dates that do not exist, by hand and in a file', async () => {
    const b = await createBusiness()
    expect((await b.owner.post('/customers', { firstName: 'X', email: 'x@example.com', birthday: '02-30' })).status).toBe(422)
    const csv = 'first_name,email,birthday\nAda,ada@example.com,1990-12-10\nBen,ben@example.com,31-12\n'
    const { id } = await b.owner.ok('POST', '/customers/imports', { kind: 'customers', filename: 'a.csv', csv })
    const { rows } = await b.owner.ok('GET', `/customers/imports/${id}`)
    expect(rows.map((r: { errors: string[] }) => r.errors)).toEqual(expect.arrayContaining([['invalid_birthday']]))
    await b.owner.ok('POST', `/customers/imports/${id}/commit`, { duplicateStrategy: 'skip' })
    const saved = await env.DB.prepare('SELECT birthday FROM customers WHERE tenant_id = ?').bind(b.id).all()
    // The year is not kept.
    expect(saved.results).toEqual([{ birthday: '12-10' }])
  })
})

describe('links in messages', () => {
  const save = (b: Business, body: string) => b.owner.ok('POST', '/campaigns', { name: 'Links', channel: 'email', rules: rules(), content: { en: { subject: 'Hi', body } }, scheduledAt: null })
  it('must lead somewhere before anyone can approve the text', async () => {
    const b = await createBusiness()
    const c = await createCustomer(b)
    const card = (await save(b, 'Your points: {{card_link}}')).id
    const review = (await save(b, 'Tell others: {{review_link}}')).id
    expectCode(await b.owner.post(`/campaigns/${card}/submit`), 409, 'loyalty_off')
    expectCode(await b.owner.post(`/campaigns/${review}/submit`), 409, 'review_link_missing')
    await updateSettings(b.id, (s) => void (s.contact.reviewUrl = 'https://reviews.example.com/salon'))
    await b.owner.ok('PUT', '/loyalty/program', { active: true, pointsPerVisit: 10, referralPoints: 0 })
    for (const id of [card, review]) {
      await b.owner.ok('POST', `/campaigns/${id}/submit`)
      await b.owner.ok('POST', `/campaigns/${id}/approve`)
    }
    await run(b)
    const bodies = (await messages(b)).map((m) => m.body)
    const token = bodies.join().match(/\/p\/(\S+)/)![1]!
    expect((await new Client().ok('GET', `/public/card/${token}`)).firstName).toBe('Casey')
    expect(bodies.join()).toContain('https://reviews.example.com/salon')
    // Colleagues reading the outbox do not get the personal link.
    const outbox = JSON.stringify(await b.owner.ok('GET', '/campaigns/outbox'))
    expect(outbox).not.toContain(token)
    expect(c.id).toBeTruthy()
  })
})

describe('comparison group', () => {
  it('is drawn at submission, never gets the message, and is compared by who was chosen', async () => {
    const b = await createBusiness()
    const people = []
    for (let i = 0; i < 10; i++) people.push(await createCustomer(b))
    const { id } = await b.owner.ok('POST', '/campaigns', { name: 'Test', channel: 'email', rules: rules(), content, scheduledAt: null, controlPercent: 30 })
    expect(await b.owner.ok('POST', `/campaigns/${id}/submit`)).toEqual({ recipients: 7, control: 3 })
    await b.owner.ok('POST', `/campaigns/${id}/approve`)
    await run(b)
    await run(b)
    expect(await deliveries(b)).toBe(7)
    const control = (await env.DB.prepare('SELECT customer_id AS id FROM campaign_recipients WHERE campaign_id = ? AND control = 1').bind(id).all<{ id: string }>()).results.map((r) => r.id)
    const reached = (await messages(b)).map((m) => m.customer_id)
    expect(control).toHaveLength(3)
    expect(reached.filter((x) => control.includes(x))).toEqual([])
    await b.owner.ok('POST', `/customers/${control[0]}/appointments`, { serviceId: null, startAt: new Date().toISOString(), status: 'completed' })
    const detail = await b.owner.ok('GET', `/campaigns/${id}`)
    expect(detail).toMatchObject({ recipientCount: 7, controlCount: 3 })
    expect(detail.comparison).toMatchObject({ messaged: { customers: 7, visited: 0 }, control: { customers: 3, visited: 1 }, verdict: 'too_few' })
    expect(detail.recipients.map((r: { id: string }) => r.id).some((x: string) => control.includes(x))).toBe(false)
  })
  it('is refused above half of the audience', async () => {
    const b = await createBusiness()
    expect((await b.owner.post('/campaigns', { name: 'Test', channel: 'email', rules: rules(), content, scheduledAt: null, controlPercent: 51 })).status).toBe(422)
  })
})

describe('new audience rules', () => {
  it('limit by number of visits, recent visit and points', async () => {
    const b = await createBusiness()
    const once = await createCustomer(b, { visits: [20] })
    const often = await createCustomer(b, { visits: [200, 150, 100] })
    await b.owner.ok('PUT', '/loyalty/program', { active: true, pointsPerVisit: 10, referralPoints: 0 })
    await b.owner.ok('POST', `/loyalty/customers/${often.id}/adjust`, { points: 60, note: 'Start', requestId: crypto.randomUUID() })
    const match = async (r: object) => ((await b.owner.ok('POST', '/campaigns/preview', { name: 'x', channel: 'email', rules: rules(r), content, scheduledAt: null })).recipients as { id: string }[]).map((x) => x.id)
    expect(await match({ minVisits: 1, maxVisits: 1 })).toEqual([once.id])
    expect(await match({ lastVisitWithinDays: 30 })).toEqual([once.id])
    expect(await match({ minPoints: 60 })).toEqual([often.id])
    expect(await match({ minPoints: 61 })).toEqual([])
    await b.owner.ok('POST', '/growth/segments', { name: 'Savers', rules: rules({ minPoints: 50 }) })
    expect((await b.owner.ok('GET', '/growth/segments')).segments[0].count).toBe(1)
  })
})

describe('feedback follow-up', () => {
  const answer = async (b: Business, rating: number) => {
    const c = await createCustomer(b)
    const { id } = await b.owner.ok('POST', `/customers/${c.id}/appointments`, { serviceId: null, startAt: new Date(Date.now() - 1000).toISOString(), status: 'completed' })
    const fid = crypto.randomUUID()
    await env.DB.prepare('INSERT INTO feedback (id, tenant_id, customer_id, appointment_id, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(fid, b.id, c.id, id, rating, '', new Date().toISOString()).run()
    return fid
  }
  it('has someone responsible from the own team, a note, and can be reopened', async () => {
    const [b, other] = [await createBusiness(), await createBusiness()]
    const id = await answer(b, 2)
    await answer(b, 5)
    const me = (await b.owner.ok('GET', '/auth/me')).user.id
    const stranger = (await other.owner.ok('GET', '/auth/me')).user.id
    const staff = await addMember(b, 'staff')
    const put = (c: Client, assignedTo: string | null, handled = false) => c.put(`/care/feedback/${id}`, { assignedTo, note: 'Called back', handled })
    expect((await put(b.owner, stranger)).status).toBe(422)
    expect((await put(b.owner, (await staff.ok('GET', '/auth/me')).user.id)).status).toBe(422)
    expect((await put(staff, me)).status).toBe(403)
    expect((await put(other.owner, null)).status).toBe(404)
    expect((await put(b.owner, me, true)).status).toBe(200)
    const list = await b.owner.ok('GET', '/care/feedback')
    expect(list.feedback.find((f: { id: string }) => f.id === id)).toMatchObject({ assignedTo: me, note: 'Called back', handledAt: expect.any(String) })
    expect(list.ratings).toEqual(expect.arrayContaining([{ rating: 2, n: 1 }, { rating: 5, n: 1 }]))
    await put(b.owner, me)
    expect((await b.owner.ok('GET', '/care/feedback')).feedback[0]).toMatchObject({ id, handledAt: null })
  })
  it('is answered once, by hand, and only where the customer may be contacted', async () => {
    const [b, other] = [await createBusiness(), await createBusiness()]
    await updateSettings(b.id, (s) => void (s.messaging.quietHoursEnabled = false))
    const id = await answer(b, 2)
    const path = `/care/feedback/${id}/answer`
    const staff = await addMember(b, 'staff')
    expectCode(await staff.get(path), 403, 'forbidden')
    expect((await other.owner.get(path)).status).toBe(404)
    expect((await other.owner.post(path, { channel: 'email', text: 'Hi' })).status).toBe(404)
    const { channels, draft } = await b.owner.ok('GET', path)
    expect(channels).toEqual([{ channel: 'email', block: null }, { channel: 'sms', block: 'no_address' }, { channel: 'whatsapp', block: 'no_address' }])
    expect(draft).toMatch(/sorry/)
    expect(draft).not.toContain('{{')
    expectCode(await b.owner.post(path, { channel: 'sms', text: 'Hi' }), 409, 'cannot_contact')

    // Two clicks at once, and a text that looks like a placeholder but was typed by a person.
    const text = 'Sorry! Code {{first_name}} stays as typed.'
    const replies = await Promise.all([1, 2].map(() => b.owner.post(path, { channel: 'email', text })))
    expect(replies.map((r) => r.status).toSorted()).toEqual([201, 409])
    expect(await run(b)).toMatchObject({ sent: 1 })
    expect(await messages(b)).toMatchObject([{ kind: 'feedback_answer', status: 'sent', body: text }])
    expect((await b.owner.ok('GET', '/care/feedback')).feedback[0]).toMatchObject({ id, handledAt: expect.any(String), answer: { status: 'sent', body: text, channel: 'email' } })
    expectCode(await b.owner.post(path, { channel: 'email', text }), 409, 'feedback_answered')
  })
  it('does not send an answer after an opt-out, and allows another try', async () => {
    const b = await createBusiness()
    await updateSettings(b.id, (s) => void (s.messaging.quietHoursEnabled = false))
    const id = await answer(b, 1)
    const path = `/care/feedback/${id}/answer`
    await b.owner.ok('POST', path, { channel: 'email', text: 'One' })
    const { customer_id: customer } = (await messages(b))[0]!
    const consent = (action: string) => b.owner.ok('POST', `/customers/${customer}/consents`, { channel: 'email', purpose: 'transactional', action, evidence: 'Told us at the desk' })
    await consent('withdrawn')
    // The opt-out withdraws what was waiting, before the next run.
    expect(await run(b)).toMatchObject({ claimed: 0, sent: 0 })
    expectCode(await b.owner.post(path, { channel: 'email', text: 'Two' }), 409, 'cannot_contact')
    expect((await b.owner.ok('GET', '/care/feedback')).feedback[0].answer).toMatchObject({ status: 'cancelled', reason: 'opted_out' })
    await env.DB.prepare('DELETE FROM consents WHERE tenant_id = ?').bind(b.id).run()
    await b.owner.ok('POST', path, { channel: 'email', text: 'Two' })
    expect(await run(b)).toMatchObject({ sent: 1 })
  })
  it.each([1, 5])('offers the public review link after a rating of %i', async (rating) => {
    const b = await createBusiness()
    await updateSettings(b.id, (s) => void (s.contact.reviewUrl = 'https://reviews.example.com/salon'))
    await createCustomer(b, { visits: [0.2] })
    const { rules: list } = await b.owner.ok('GET', '/care/rules')
    const rule = list.find((r: { kind: string }) => r.kind === 'feedback_request')
    await env.DB.prepare(`UPDATE care_rules SET enabled = 1, offset_hours = 1, enabled_at = ? WHERE tenant_id = ? AND id = ?`).bind(new Date(Date.now() - 2 * DAY).toISOString(), b.id, rule.id).run()
    await plan(b)
    await run(b)
    const token = (await messages(b))[0]!.body!.match(/\/f\/(\S+)/)![1]!
    expect((await new Client().ok('GET', `/public/feedback/${token}`)).reviewUrl).toBe('')
    expect((await new Client().ok('POST', '/public/feedback', { token, rating, comment: '' })).reviewUrl).toBe('https://reviews.example.com/salon')
  })
})

describe('reports', () => {
  it('count visits, new customers and returns, without counting visits that are too recent', async () => {
    const b = await createBusiness()
    await createCustomer(b, { visits: [200, 150] })
    await createCustomer(b, { visits: [200] })
    await createCustomer(b, { visits: [10] })
    await createCustomer(await createBusiness(), { visits: [100] })
    const r = await b.owner.ok('GET', '/reports')
    expect(r.months).toHaveLength(12)
    const sum = (k: string) => r.months.reduce((n: number, m: Record<string, number>) => n + m[k]!, 0)
    expect([sum('visits'), sum('newCustomers')]).toEqual([4, 3])
    expect(r.firstVisits).toEqual({ counted: 2, returned: 1 })
    expect(r.services).toEqual([{ name: 'Haircut', visits: 4, customers: 3, counted: 3, returned: 1 }])
    const staff = await addMember(b, 'staff')
    expectCode(await staff.get('/reports'), 403, 'forbidden')
  })
})

describe('several businesses of one person', () => {
  const second = { name: 'Second Salon', businessType: 'nails', country: 'SK', timezone: 'Europe/Bratislava', defaultLanguage: 'sk' }
  it('are created by an owner, start empty and stay apart', async () => {
    const b = await createBusiness('First Salon')
    const c = await createCustomer(b, { visits: [5] })
    const { id } = await b.owner.ok('POST', '/auth/businesses', second)
    await b.owner.loadCsrf()
    expect((await b.owner.ok('GET', '/auth/me')).business).toMatchObject({ id, name: 'Second Salon', role: 'owner', onboarded: false })
    expect((await b.owner.ok('GET', '/customers')).total).toBe(0)
    expect((await b.owner.get(`/customers/${c.id}`)).status).toBe(404)
    expect((await b.owner.ok('GET', '/care/rules')).rules.map((r: { kind: string; enabled: boolean }) => [r.kind, r.enabled])).toContainEqual(['birthday', false])
    const { businesses } = await b.owner.ok('GET', '/auth/businesses')
    expect(businesses.map((x: { name: string; figures: { customers: number; visits: number } }) => [x.name, x.figures.customers, x.figures.visits])).toEqual([['First Salon', 1, 1], ['Second Salon', 0, 0]])
    await b.owner.ok('POST', '/auth/switch', { tenantId: b.id })
    expect((await b.owner.ok('GET', '/customers')).total).toBe(1)
  })
  it('shows nobody a business they do not belong to, and staff no figures', async () => {
    const [a, b] = [await createBusiness('Alpha'), await createBusiness('Beta')]
    await createCustomer(b)
    expect((await a.owner.ok('GET', '/auth/businesses')).businesses.map((x: { name: string }) => x.name)).toEqual(['Alpha'])
    const [staff, manager] = [await addMember(a, 'staff'), await addMember(a, 'manager')]
    expect((await staff.ok('GET', '/auth/businesses')).businesses).toEqual([expect.objectContaining({ name: 'Alpha', figures: null })])
    expect((await manager.ok('GET', '/auth/businesses')).businesses[0].figures).toMatchObject({ customers: 0 })
    expectCode(await manager.post('/auth/businesses', second), 403, 'forbidden')
    expect((await new Client().get('/auth/businesses')).status).toBe(401)
  })
})
