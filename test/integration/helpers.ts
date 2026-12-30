import { env, exports } from 'cloudflare:workers'
import { expect } from 'vitest'
import type { Role } from '../../src/shared/constants'
import { segmentRulesSchema } from '../../src/shared/domain/segments'
import { settingsSchema } from '../../src/shared/settings'
import { loadModules, loadTenant } from '../../src/worker/lib/auth'
import { openSecret, totpCode } from '../../src/worker/lib/totp'
import type { MessageProvider } from '../../src/worker/providers/message-provider'
import { MockMessageProvider } from '../../src/worker/providers/mock-message-provider'
import { planCare } from '../../src/worker/services/care'
import { processTenant, type RunSummary } from '../../src/worker/services/delivery'

export const ORIGIN = 'http://localhost'
export const DAY = 86_400_000
export const PASSWORD = 'correct-horse-battery'
export const daysFromNow = (n: number): string => new Date(Date.now() + n * DAY).toISOString()

let ip = 0
let seq = 0
export const unique = (): string => `${Date.now().toString(36)}${++seq}`

export interface Reply {
  status: number
  // Test assertions read arbitrary response shapes.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any
  headers: Headers
}

export class Client {
  cookie = ''
  csrf = ''
  /** Each client gets its own address, so rate limits of one test do not leak into another. */
  readonly address = `10.0.${Math.floor(++ip / 250)}.${ip % 250}`

  async request(method: string, path: string, body?: unknown, headers: Record<string, string | null> = {}): Promise<Reply> {
    const h = new Headers({ 'cf-connecting-ip': this.address })
    if (this.cookie) h.set('cookie', this.cookie)
    if (method !== 'GET') {
      h.set('origin', ORIGIN)
      if (this.csrf) h.set('x-csrf-token', this.csrf)
      if (body !== undefined) h.set('content-type', 'application/json')
    }
    for (const [k, v] of Object.entries(headers)) {
      if (v === null) h.delete(k)
      else h.set(k, v)
    }
    const res = await exports.default.fetch(
      new Request(`${ORIGIN}/api${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }),
    )
    const set = res.headers.get('set-cookie')
    if (set) this.cookie = set.split(';')[0]!
    const text = await res.text()
    let parsed: unknown = text
    try {
      parsed = JSON.parse(text)
    } catch {
      // CSV and other plain bodies stay text.
    }
    return { status: res.status, body: parsed, headers: res.headers }
  }
  get = (path: string) => this.request('GET', path)
  post = (path: string, body: unknown = {}) => this.request('POST', path, body)
  put = (path: string, body: unknown) => this.request('PUT', path, body)
  delete = (path: string) => this.request('DELETE', path)

  /** For arrange steps: fails loudly when the request does. */
  async ok(method: string, path: string, body?: unknown): Promise<Reply['body']> {
    const r = await this.request(method, path, body)
    if (r.status >= 300) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`)
    return r.body
  }
  async loadCsrf(): Promise<this> {
    this.csrf = (await this.ok('GET', '/auth/me')).csrfToken
    return this
  }
}

export interface Business {
  owner: Client
  id: string
}

interface Mail {
  id: string
  kind: string
  recipient: string
  subject: string
  body: string
}
/** Emails to one address in the simulated mailbox, newest first. */
export const mailTo = async (email: string): Promise<Mail[]> =>
  (await env.DB.prepare('SELECT * FROM mock_emails WHERE recipient = ? ORDER BY created_at DESC, rowid DESC').bind(email).all<Mail>()).results
/** Emails leave after the answer, so a test waits for them. */
export async function waitForMail(email: string, kind: string, count = 1): Promise<Mail> {
  for (let i = 0; i < 300; i++) {
    const mails = (await mailTo(email)).filter((m) => m.kind === kind)
    if (mails.length >= count) return mails[0]!
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error(`No ${kind} email to ${email}`)
}
/** The token in the link of the newest email. */
export const linkFor = async (email: string, kind: string, path: string, count = 1): Promise<string> =>
  (await waitForMail(email, kind, count)).body.match(new RegExp(`/${path}/([\\w-]+)`))![1]!

export const signupBody = (email: string, name = 'Test Salon') => ({
  userName: 'Olivia Owner',
  email,
  password: PASSWORD,
  language: 'en',
  business: { name, businessType: 'salon', country: 'NL', timezone: 'Europe/Amsterdam', defaultLanguage: 'en' },
})
export async function signUp(client: Client, email: string, name?: string): Promise<void> {
  await client.ok('POST', '/auth/signup', signupBody(email, name))
  await client.ok('POST', '/auth/signup/confirm', { token: await linkFor(email, 'signup', 'confirm-signup'), password: PASSWORD })
}

export async function createBusiness(name = 'Test Salon'): Promise<Business> {
  const owner = new Client()
  await signUp(owner, `owner.${unique()}@example.com`, name)
  await owner.loadCsrf()
  const id = (await owner.ok('GET', '/auth/me')).business.id as string
  // Quiet hours depend on the wall clock, and confirming by email has tests of its own. Those switch them on.
  await updateSettings(id, (s) => {
    s.messaging.quietHoursEnabled = false
    s.privacy.doubleOptIn = false
  })
  return { owner, id }
}

export async function updateSettings(tenantId: string, change: (s: ReturnType<typeof settingsSchema.parse>) => void): Promise<void> {
  const row = await env.DB.prepare('SELECT settings FROM tenants WHERE id = ?').bind(tenantId).first<{ settings: string }>()
  const settings = settingsSchema.parse(JSON.parse(row!.settings))
  change(settings)
  await env.DB.prepare('UPDATE tenants SET settings = ? WHERE id = ?').bind(JSON.stringify(settings), tenantId).run()
}

export async function addMember(b: Business, role: Role): Promise<Client> {
  const { url } = await b.owner.ok('POST', '/business/team/invitations', { email: `${role}.${unique()}@example.com`, role })
  const client = new Client()
  await client.ok('POST', '/auth/invitations/accept', { token: url.split('/invite/')[1], name: `Test ${role}`, password: PASSWORD })
  return client.loadCsrf()
}

/** The preset "Haircut" service with its 42-day interval. */
export async function serviceId(b: Business): Promise<string> {
  const { services } = await b.owner.ok('GET', '/business/catalog')
  return services.find((s: { name: string }) => s.name === 'Haircut').id
}

interface CustomerOptions {
  firstName?: string
  email?: string
  phone?: string
  /** Completed visits, in days before now. */
  visits?: number[]
  /** Booking, in days from now. */
  booking?: number
  consent?: boolean
  tags?: string[]
  language?: string
}

export async function createCustomer(b: Business, o: CustomerOptions = {}): Promise<{ id: string; email: string }> {
  const email = o.email ?? `c.${unique()}@example.com`
  const { id } = await b.owner.ok('POST', '/customers', { firstName: o.firstName ?? 'Casey', email, phone: o.phone ?? '', tags: o.tags ?? [], language: o.language ?? null })
  const service = o.visits?.length || o.booking ? await serviceId(b) : null
  for (const v of o.visits ?? []) await b.owner.ok('POST', `/customers/${id}/appointments`, { serviceId: service, startAt: daysFromNow(-v), status: 'completed' })
  if (o.booking) await b.owner.ok('POST', `/customers/${id}/appointments`, { serviceId: service, startAt: daysFromNow(o.booking), status: 'booked' })
  if (o.consent !== false) await grant(b, id)
  return { id, email }
}

export const grant = (b: Business, id: string, channel = 'email', purpose = 'marketing') =>
  b.owner.ok('POST', `/customers/${id}/consents`, { channel, purpose, action: 'granted', evidence: 'Signed form at the desk' })

export const content = { en: { subject: 'Hello', body: 'Hi {{first_name}}, see you at {{business_name}}' } }
export const rules = (r: Partial<ReturnType<typeof segmentRulesSchema.parse>> = {}) => segmentRulesSchema.parse(r)

export async function createCampaign(b: Business, r = rules(), scheduledAt: string | null = null): Promise<string> {
  return (await b.owner.ok('POST', '/campaigns', { name: 'Spring', channel: 'email', rules: r, content, scheduledAt })).id
}
export async function approvedCampaign(b: Business, r = rules(), scheduledAt: string | null = null): Promise<string> {
  const id = await createCampaign(b, r, scheduledAt)
  await b.owner.ok('POST', `/campaigns/${id}/submit`, {})
  await b.owner.ok('POST', `/campaigns/${id}/approve`, {})
  return id
}

export async function run(b: Business, at = new Date(), provider: MessageProvider = new MockMessageProvider(env.DB)): Promise<RunSummary> {
  const tenant = (await loadTenant(env, b.id))!
  return processTenant(env, tenant, await loadModules(env, b.id), provider, at)
}
export async function plan(b: Business, at = new Date()): Promise<void> {
  await planCare(env, (await loadTenant(env, b.id))!, at, true)
}

export interface MessageRecord {
  id: string
  status: string
  reason: string | null
  attempts: number
  body: string | null
  kind: string
  customer_id: string
  next_attempt_at: string
}
export const messages = async (b: Business): Promise<MessageRecord[]> =>
  (await env.DB.prepare('SELECT * FROM messages WHERE tenant_id = ? ORDER BY created_at, id').bind(b.id).all<MessageRecord>()).results
export const deliveries = async (b: Business): Promise<number> =>
  (await env.DB.prepare('SELECT COUNT(*) AS n FROM mock_deliveries WHERE tenant_id = ?').bind(b.id).first<number>('n')) ?? 0

export const expectCode = (r: Reply, status: number, code: string): void => {
  expect({ status: r.status, code: r.body?.error?.code }).toEqual({ status, code })
}

export const step = () => Math.floor(Date.now() / 30_000)
export const emailOf = async (c: Client) => (await c.ok('GET', '/auth/me')).user.email as string
export const login = (email: string, code?: string, password = PASSWORD) => new Client().post('/auth/login', { email, password, code })

export async function withTwoStep(b: Business) {
  const { secret, uri } = await b.owner.ok('POST', '/auth/two-step/setup', { password: PASSWORD })
  // An older code leaves the current one free for the test itself.
  // Just before the next half minute it would be too old on arrival, so wait for that.
  const left = 30_000 - (Date.now() % 30_000)
  if (left < 1500) await new Promise((r) => setTimeout(r, left))
  const { recoveryCodes } = await b.owner.ok('POST', '/auth/two-step/enable', { code: await totpCode(secret, step() - 1) })
  return { secret: secret as string, uri: uri as string, recoveryCodes: recoveryCodes as string[], email: await emailOf(b.owner) }
}

/** Password and a code, for what an administrator has to confirm. A test may need several codes within the same half minute. */
export async function adminProof(admin: Client): Promise<{ password: string; code: string }> {
  const email = await emailOf(admin)
  const { totp_secret, id } = (await env.DB.prepare('UPDATE users SET totp_last_step = 0 WHERE email = ? RETURNING id, totp_secret').bind(email).first<{ id: string; totp_secret: string }>())!
  return { password: PASSWORD, code: await totpCode(await openSecret(env.APP_SECRET, id, totp_secret), step()) }
}
export const addResellerUser = async (admin: Client, reseller: string, email: string) => admin.post(`/platform/resellers/${reseller}/users`, { email, ...(await adminProof(admin)) })

/** Someone who operates the platform: a separate person with two-step sign-in. */
export async function createAdmin(): Promise<Client> {
  const b = await createBusiness('PT')
  await withTwoStep(b)
  await env.DB.prepare('UPDATE users SET is_platform_admin = 1 WHERE email = ?').bind(await emailOf(b.owner)).run()
  return b.owner
}

/** The same database, counting the rows that Cloudflare would charge for. */
export function countedDb(db: D1Database) {
  const total = { read: 0, written: 0, statements: 0 }
  const count = <T extends D1Result>(r: T): T => {
    total.read += r.meta.rows_read ?? 0
    total.written += r.meta.rows_written ?? 0
    total.statements++
    return r
  }
  const inner = new WeakMap<object, D1PreparedStatement>()
  const wrap = (s: D1PreparedStatement): D1PreparedStatement => {
    const w = {
      bind: (...values: unknown[]) => wrap(s.bind(...values)),
      all: async () => count(await s.all()),
      run: async () => count(await s.run()),
      first: async (column?: string) => {
        const row = count(await s.all<Record<string, unknown>>()).results[0]
        return row === undefined ? null : column ? row[column] : row
      },
    } as unknown as D1PreparedStatement
    inner.set(w, s)
    return w
  }
  const counted = { prepare: (sql: string) => wrap(db.prepare(sql)), batch: async (list: D1PreparedStatement[]) => (await db.batch(list.map((s) => inner.get(s)!))).map(count) } as unknown as D1Database
  return { db: counted, total }
}
