import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { app } from '../../src/worker/app'
import { requestUrl } from '../../src/worker/services/booking-requests'
import { content, createBusiness, createCustomer, daysFromNow, rules, serviceId, signUp, Client, unique, updateSettings } from './helpers'

/** A business with one of everything, and the ids of it all. */
async function complete() {
  const b = await createBusiness()
  await updateSettings(b.id, (s) => void (s.messaging.quietHoursEnabled = false))
  const o = b.owner
  const service = await serviceId(b)
  const { id: customer, email } = await createCustomer(b, { visits: [50, 100], tags: ['vip'] })
  const { id: other } = await createCustomer(b, { firstName: 'Robin' })
  const { id: staff } = await o.ok('POST', '/business/staff', { name: 'Sam' })
  const { id: appointment } = await o.ok('POST', `/customers/${customer}/appointments`, { serviceId: service, staffId: staff, startAt: daysFromNow(5), status: 'booked' })
  const { id: campaign } = await o.ok('POST', '/campaigns', { name: 'S', channel: 'email', rules: rules(), content })
  const { id: template } = await o.ok('POST', '/campaigns/templates', { name: 'T', kind: 'campaign', content })
  const { id: segment } = await o.ok('POST', '/growth/segments', { name: 'G', rules: rules({ excludeBooked: false }) })
  const { rules: care } = await o.ok('GET', '/care/rules')
  await o.ok('PUT', '/loyalty/program', { active: true, pointsPerVisit: 10, referralPoints: 5 })
  const { id: reward } = await o.ok('POST', '/loyalty/rewards', { name: 'R', points: 10 })
  const { id: list } = await o.ok('POST', '/customers/imports', { kind: 'customers', filename: 'f.csv', csv: 'first_name,email\nIda,ida@example.com' })
  await o.ok('POST', '/business/team/invitations', { email: `i.${unique()}@example.com`, role: 'staff' })
  const row = async (sql: string) => (await env.DB.prepare(sql).bind(b.id).first<string>('id'))!
  const invitation = await row('SELECT id FROM invitations WHERE tenant_id = ?')
  const code = await row('SELECT code AS id FROM qr_pages WHERE tenant_id = ?')
  await new Client().ok('POST', `/public/qr/${code}/checkin`, { firstName: 'Quinn', email: `q.${unique()}@example.com`, language: 'en' })
  const checkin = await row('SELECT id FROM checkins WHERE tenant_id = ?')
  const visit = await row(`SELECT id FROM appointments WHERE tenant_id = ? AND status = 'completed'`)
  const at = new Date().toISOString()
  await env.DB.prepare('INSERT INTO feedback (id, tenant_id, customer_id, appointment_id, rating, comment, created_at) VALUES (?1, ?2, ?3, ?4, 2, ?5, ?6)').bind(`f${b.id}`, b.id, customer, visit, 'x', at).run()
  const wish = async (who: string) => {
    const token = (await requestUrl(env, b.id, who)).split('/b/')[1]!
    await new Client().ok('POST', '/public/booking', { token, day: daysFromNow(3).slice(0, 10), part: 'any', serviceId: service, note: 'x' })
    return row(`SELECT id FROM booking_requests WHERE tenant_id = ? AND customer_id = '${who}'`)
  }
  const request = await wish(customer)
  const second = await wish(other)
  const user = (await env.DB.prepare('SELECT user_id AS id FROM memberships WHERE tenant_id = ?').bind(b.id).first<string>('id'))!
  return { b, email, code, ids: { customer, other, service, staff, appointment, campaign, template, segment, care: care[0].id as string, reward, list, invitation, checkin, feedback: `f${b.id}`, user, request, second } }
}
type Complete = Awaited<ReturnType<typeof complete>>

const requests = ({ ids: i, email }: Complete): [method: string, path: string, body?: unknown][] => [
  ['PUT', `/customers/${i.customer}`, { firstName: 'A', lastName: 'B', email, phone: '+31612345678', language: 'nl', preferredStaffId: i.staff, birthday: '05-17', notes: 'n', tags: ['a'], allowDuplicate: true }],
  ['POST', '/customers', { firstName: 'A', lastName: 'B', email: 'x@example.com', phone: '', language: 'nl', preferredStaffId: i.staff, birthday: '05-17', notes: 'n', tags: ['a'], allowDuplicate: true }],
  ['POST', `/customers/${i.customer}/appointments`, { serviceId: i.service, staffId: i.staff, startAt: daysFromNow(-3), status: 'completed' }],
  ['PUT', `/customers/${i.customer}/appointments/${i.appointment}`, { serviceId: i.service, staffId: i.staff, startAt: daysFromNow(6), status: 'booked' }],
  ['POST', `/customers/${i.customer}/consents`, { channel: 'email', purpose: 'marketing', action: 'granted', evidence: 'Paper form' }],
  ['POST', '/customers/imports', { kind: 'customers', filename: 'f.csv', csv: 'first_name,email\nIda,ida@example.com' }],
  ['POST', '/customers/imports', { kind: 'appointments', filename: 'f.csv', csv: 'customer_email,start,service,status\nida@example.com,2026-05-01 10:00,Haircut,completed' }],
  ['POST', `/customers/imports/${i.list}/commit`, { duplicateStrategy: 'skip' }],
  ['POST', `/customers/imports/${i.list}/rollback`, {}],
  ['POST', '/growth/segments', { name: 'G', rules: rules({ retention: ['due'], tagsAny: ['a'], minVisits: 1, lastVisitBeforeDays: 5 } as never) }],
  ['POST', '/campaigns', { name: 'S', channel: 'email', rules: rules(), content, scheduledAt: daysFromNow(2), controlPercent: 10 }],
  ['PUT', `/campaigns/${i.campaign}`, { name: 'S', channel: 'email', rules: rules(), content, scheduledAt: null, controlPercent: 10 }],
  ['POST', '/campaigns/preview', { channel: 'email', rules: rules({ minVisits: 1 }), content }],
  ['PUT', `/campaigns/templates/${i.template}`, { name: 'T', kind: 'campaign', content }],
  ['PUT', `/care/rules/${i.care}`, { kind: 'thank_you', serviceId: null, channel: 'email', offsetHours: 3, content }],
  ['PUT', `/care/feedback/${i.feedback}`, { assignedTo: i.user, note: 'n', handled: false }],
  ['POST', `/care/feedback/${i.feedback}/answer`, { channel: 'email', text: 'Sorry' }],
  ['PUT', `/business/services/${i.service}`, { name: 'Haircut', returnIntervalDays: 42, active: true }],
  ['PUT', `/business/staff/${i.staff}`, { name: 'Sam', active: true }],
  ['POST', '/business/suppressions', { channel: 'email', address: 'x@example.com' }],
  ['POST', '/business/plan/request', { plan: 'growth', period: 'year' }],
  ['PUT', '/loyalty/program', { active: true, pointsPerVisit: 10, referralPoints: 5, expireMonths: 12 }],
  ['PUT', `/loyalty/rewards/${i.reward}`, { name: 'R', points: 10, active: true }],
  ['POST', `/loyalty/customers/${i.customer}/adjust`, { points: 50, note: 'Sorry', requestId: crypto.randomUUID() }],
  ['POST', `/loyalty/customers/${i.customer}/redeem`, { rewardId: i.reward, requestId: crypto.randomUUID() }],
  ['POST', `/loyalty/customers/${i.customer}/card/replace`, {}],
  ['PUT', '/sync/mode', { mode: 'standalone' }],
  ['POST', '/lab', { type: 'inbox.reply', person: 'p5', text: 'x' }],
  ['POST', '/lab', { type: 'brand.set', name: 'x', color: '#0f5e4b' }],
  ['POST', `/campaigns/${i.campaign}/submit`, {}],
  ['POST', `/campaigns/${i.campaign}/approve`, {}],
  ['POST', `/campaigns/${i.campaign}/reject`, {}],
  ['POST', `/campaigns/${i.campaign}/cancel`, {}],
  ['POST', `/care/rules/${i.care}/enable`, {}],
  ['POST', `/care/rules/${i.care}/disable`, {}],
  ['POST', `/qr/checkins/${i.checkin}/confirm`, {}],
  ['POST', `/qr/checkins/${i.checkin}/dismiss`, {}],
  ['PUT', `/business/team/${i.user}`, { role: 'owner' }],
  ['POST', `/customers/${i.customer}/merge`, { otherId: i.other }],
  ['POST', `/customers/requests/${i.request}/plan`, { serviceId: i.service, staffId: i.staff, startAt: daysFromNow(4) }],
  ['POST', `/customers/requests/${i.second}/decline`, {}],
  ['DELETE', `/growth/segments/${i.segment}`],
  ['DELETE', `/campaigns/templates/${i.template}`],
  ['DELETE', `/care/rules/${i.care}`],
  ['DELETE', `/business/team/invitations/${i.invitation}`],
  ['DELETE', `/business/team/${i.user}`],
  ['DELETE', `/customers/${i.other}`],
]
const pages = ({ ids: i }: Complete) => ['/growth/overview', '/growth/recommendations', '/growth/segments', '/customers', '/customers?q=a', '/customers?status=due', '/customers?tag=a', `/customers/${i.customer}`, `/customers/${i.customer}/export`, '/customers/export.csv', '/customers/duplicates', '/customers/requests', '/customers/imports', `/customers/imports/${i.list}`, '/campaigns', `/campaigns/${i.campaign}`, '/campaigns/outbox', '/campaigns/templates', '/care/rules', `/care/rules/${i.care}/preview`, '/care/feedback', `/care/feedback/${i.feedback}/answer`, '/business/settings', '/business/catalog', '/business/team', '/business/audit', '/business/security', '/business/suppressions', '/business/plan', '/business/modules', '/business/privacy/preview', '/loyalty', `/loyalty/customers/${i.customer}`, '/qr', '/qr/checkins', '/reports', '/sync', '/lab', '/auth/me', '/auth/businesses']

const HOSTILE: unknown[] = [null, '', ' ', 'x'.repeat(5000), '\u0000', 'a\u0000b', '\ud800', '😀'.repeat(30), '%_\\\'";--', '=1+1', -1, 0, 1.5, 1e308, 2 ** 53, true, [], {}, ['\u0000'], '2026-02-30T00:00:00Z', '0000-01-01T00:00:00Z', '9999-12-31T23:59:59Z', '+275760-09-13T00:00:00.000Z', '__proto__', '{{first_name}}']
/** Every place in the body, one after the other, gets the value. */
function* variants(body: unknown, value: unknown): Generator<unknown> {
  if (body === null || typeof body !== 'object') return
  for (const key of Object.keys(body)) {
    const old = (body as Record<string, unknown>)[key]
    yield Array.isArray(body) ? body.map((v: unknown, n) => (String(n) === key ? value : v)) : { ...body, [key]: value }
    for (const inner of variants(old, value)) yield Array.isArray(body) ? body.map((v: unknown, n) => (String(n) === key ? inner : v)) : { ...body, [key]: inner }
  }
}

describe('strange input', () => {
  it.each([0, 1, 2, 3])('never ends in a server error, and what was accepted can be shown again (part %i)', async (part) => {
    const all = await complete()
    const o = all.b.owner
    const broken: string[] = []
    const send = async (method: string, path: string, body?: unknown) => {
      const r = await o.request(method, path, body)
      if (r.status >= 500) broken.push(`${method} ${path.replace(/[0-9a-f-]{32,}/g, 'ID')} ${JSON.stringify(body)?.slice(0, 160)} → ${JSON.stringify(r.body)}`)
    }
    for (const [n, [method, path, body]] of requests(all).entries()) {
      if (method === 'DELETE' || n % 4 !== part || /team|merge|\/lab|consents/.test(path)) continue
      await Promise.all(HOSTILE.map((v) => send(method, path, v)))
      for (const value of HOSTILE) await Promise.all([...variants(body, value)].map((v) => send(method, path, v)))
    }
    for (const page of pages(all)) await send('GET', page)
    await send('POST', '/campaigns/process', {})
    for (const v of ['%00', '%ed%a0%80', '%', "'", 'x'.repeat(3000), '-1', 'NaN', '1e9', '%F0%9F%98%80'.repeat(12)]) {
      for (const p of ['/customers?q=', '/customers?page=', '/customers?status=', '/customers?tag=', '/customers/', '/campaigns/', '/customers/imports/', '/public/qr/', '/public/card/', '/public/feedback/', '/public/preferences/', '/public/consent/', '/public/booking/', '/loyalty/customers/', '/sync/runs/']) await send('GET', p + v)
    }
    expect(broken).toEqual([])
  }, 60_000)
})

describe('the requests used here', () => {
  it('are accepted when they are correct, so the refusals below mean something', async () => {
    const all = await complete()
    const refused: string[] = []
    for (const [method, path, body] of requests(all)) {
      const r = await all.b.owner.request(method, path, body)
      if (r.status >= 300) refused.push(`${method} ${path.replace(/[0-9a-f-]{32,}/g, 'ID')} ${r.body?.error?.code}`)
    }
    // Steps that no longer fit after the one before them.
    expect(refused).toEqual(['POST /campaigns/ID/reject campaign_not_pending', 'POST /qr/checkins/ID/dismiss not_found', 'POST /customers/ID/merge contact_mismatch', 'DELETE /business/team/ID last_owner'])
  })
  it('a segment without any rule can be counted', async () => {
    const { b } = await complete()
    expect((await b.owner.ok('GET', '/growth/segments')).segments).toMatchObject([{ name: 'G', count: 2 }])
  })
})

describe('another business', () => {
  it('cannot read or change anything with the ids of this one, on any route', async () => {
    const [mine, theirs] = [await complete(), await complete()]
    const tables = (await env.DB.prepare(`SELECT name FROM sqlite_schema WHERE type = 'table' AND sql LIKE '%tenant_id%'`).all<{ name: string }>()).results.map((r) => r.name).filter((n) => !['audit_logs', 'data_versions', 'cached_answers', 'customer_stats'].includes(n))
    const state = async () => JSON.stringify(await Promise.all(tables.map(async (t) => (await env.DB.prepare(`SELECT * FROM ${t} WHERE tenant_id = ? ORDER BY 1, 2, 3`).bind(mine.b.id).all()).results)))
    const before = await state()
    const o = theirs.b.owner
    const open: string[] = []
    // Their session, my ids in the address.
    for (const [method, path, body] of [...requests(mine), ...pages(mine).map((p) => ['GET', p] as [string, string])]) {
      if (!/[0-9a-f-]{32,}/.test(path)) continue
      const r = await o.request(method, path, body)
      if (r.status < 400) open.push(`${method} ${path}`)
    }
    // Their own ids in the address, one of mine inside.
    const own = requests(theirs)
    for (const [n, [method, path, body]] of requests(mine).entries()) {
      const theirBody = own[n]![2]
      for (const [key, value] of Object.entries((body ?? {}) as Record<string, unknown>)) {
        if (typeof value !== 'string' || !Object.values(mine.ids).includes(value)) continue
        const r = await o.request(method, own[n]![1], { ...(theirBody as object), [key]: value })
        if (r.status < 400) open.push(`${method} ${path} ${key}`)
      }
    }
    expect(open).toEqual([])
    expect(await state()).toBe(before)
  })

  it('and nobody without a session or a role gets an answer on a route of a business', async () => {
    const nobody = new Client()
    await signUp(nobody, `n.${unique()}@example.com`)
    const stranger = new Client()
    const routes = [...new Set(app.routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${r.path.replace('/api', '')}`))].filter((r) => !/ \/(public|auth|health|config|dev|test-access)/.test(r))
    expect(routes.length).toBeGreaterThan(80)
    for (const route of routes) {
      const [method, path] = route.split(' ') as [string, string]
      const r = await stranger.request(method, path.replace(/:(\w+)(\{[^}]*\})?/g, '0'), method === 'GET' ? undefined : {})
      expect(r.status, route).toBe(401)
    }
  })
})
