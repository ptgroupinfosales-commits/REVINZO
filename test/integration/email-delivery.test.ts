import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { BrevoAccount, WEBHOOK_HEADER, webhookToken } from '../../src/worker/email/brevo-account'
import { emailHash } from '../../src/worker/email/delivery'
import { sendSystemEmail } from '../../src/worker/email/system-email'
import type { Env } from '../../src/worker/env'
import { cleanUp } from '../../src/worker/jobs'
import { eraseCustomer } from '../../src/worker/services/customers'
import { loadTenant } from '../../src/worker/lib/auth'
import { Client, createAdmin, createBusiness, createCustomer, daysFromNow, emailOf, expectCode, unique } from './helpers'

const LIVE = { ...env, APP_ENV: 'production', EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'k', EMAIL_SENDER_ADDRESS: 'noreply@revinzo.example', EMAIL_LIVE: 'true' } as Env
const address = () => `person.${unique()}@example.com`

/** Brevo with invented answers. */
function brevo(answer: (n: number) => Response | Promise<Response> = (n) => Response.json({ messageId: `<${unique()}.${n}@smtp-relay>` }, { status: 201 })) {
  const sent: { to: { email: string }[]; headers: Record<string, string> }[] = []
  const fetcher = async (_: string, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string) as never)
    return answer(sent.length)
  }
  const send = (to: string, kind: 'reset_password' | 'consent_confirm' | 'password_changed' = 'reset_password', e = LIVE) =>
    sendSystemEmail(e, { kind, to, language: 'vi', vars: { link: `${env.PUBLIC_ORIGIN}/x`, business: 'Salon' } }, { approved: true, fetcher })
  return { sent, send }
}
const rowOf = async (to: string) => (await env.DB.prepare('SELECT * FROM system_emails WHERE address_hash = ? ORDER BY created_at DESC, rowid DESC').bind(await emailHash(env, to)).first<Record<string, string | null>>())!
const report = async (body: unknown, token?: string) => new Client().request('POST', '/webhooks/brevo', body, { [WEBHOOK_HEADER]: token ?? (await webhookToken(env)), origin: null })
const event = async (to: string, name: string, o: object = {}) => ({ event: name, email: to, 'message-id': (await rowOf(to)).provider_message_id, ts_epoch: Date.now(), reason: `mailbox of ${to}`, ...o })

describe('an email that Brevo carries', () => {
  it('is followed from handing over to arriving, without keeping the address', async () => {
    const to = address()
    const b = brevo()
    expect(await b.send(to)).toBe(true)
    const row = await rowOf(to)
    expect(row).toMatchObject({ status: 'accepted', mode: 'live', kind: 'reset_password', code: null })
    expect(b.sent[0]!.headers).toMatchObject({ 'X-Mailin-custom': row.id, 'Idempotency-Key': row.id })
    expect(b.sent[0]!.headers).not.toHaveProperty('X-Sib-Sandbox')
    expect((await report(await event(to, 'delivered'))).status).toBe(200)
    expect(await rowOf(to)).toMatchObject({ status: 'delivered' })
    const all = JSON.stringify([(await env.DB.prepare('SELECT * FROM system_emails').all()).results, (await env.DB.prepare('SELECT * FROM email_blocks').all()).results])
    expect(all).not.toContain('@example.com')
  })

  it('is tried once more after a fault, with the same key', async () => {
    const [to, other] = [address(), address()]
    const b = brevo((n) => (n === 1 ? new Response(null, { status: 503 }) : Response.json({ messageId: '<second@x>' }, { status: 201 })))
    expect(await b.send(to)).toBe(true)
    expect(b.sent).toHaveLength(2)
    expect(b.sent[0]!.headers['Idempotency-Key']).toBe(b.sent[1]!.headers['Idempotency-Key'])
    const down = brevo(() => new Response(null, { status: 402 }))
    expect(await down.send(other)).toBe(false)
    expect(down.sent).toHaveLength(1)
    expect(await rowOf(other)).toMatchObject({ status: 'failed', code: 'provider_no_credit' })
  })

  it('is recognised by our own number when the answer got lost', async () => {
    const to = address()
    expect(await brevo(() => Promise.reject(new Error('timeout'))).send(to)).toBe(false)
    const { id } = await rowOf(to)
    await report({ event: 'delivered', email: to, 'message-id': '<never-seen@x>', 'X-Mailin-custom': id })
    expect(await rowOf(to)).toMatchObject({ status: 'delivered' })
  })
})

describe('an address that does not work', () => {
  it('gets nothing more for 30 days, unless an administrator allows it', async () => {
    const to = address()
    const b = brevo()
    await b.send(to)
    const bounce = await event(to, 'hard_bounce')
    await report(bounce)
    expect(await b.send(to)).toBe(false)
    expect(await b.send(to, 'password_changed')).toBe(false)
    expect(b.sent).toHaveLength(1)

    const admin = await createAdmin()
    const found = await admin.ok('POST', '/platform/email/address', { email: to.toUpperCase() })
    expect(found).toMatchObject({ blocked: 'address_bounced', emails: [{ status: 'bounced', code: 'hard_bounce' }] })
    const view = await admin.ok('GET', '/platform/email')
    expect(view.problems.length).toBeGreaterThan(0)
    expect(JSON.stringify(view)).not.toContain('@')
    await admin.ok('POST', '/platform/email/address/unblock', { email: to })
    expectCode(await admin.post('/platform/email/address/unblock', { email: to }), 404, 'not_found')
    // The same report again must not block the address again.
    await report(bounce)
    expect(await b.send(to)).toBe(true)
    expect(JSON.stringify(await admin.ok('GET', '/platform/audit'))).not.toContain(to)
  })

  it('is tried again after 30 days, and old entries go', async () => {
    const [to, spam] = [address(), address()]
    const b = brevo()
    await b.send(to)
    await report(await event(to, 'invalid_email'))
    await b.send(spam)
    await report(await event(spam, 'spam'))
    await env.DB.prepare('UPDATE email_blocks SET created_at = ?').bind(daysFromNow(-31)).run()
    await env.DB.prepare('UPDATE system_emails SET created_at = ? WHERE address_hash = ?').bind(daysFromNow(-31), await emailHash(env, spam)).run()
    expect(await b.send(to)).toBe(true)
    await cleanUp(env, new Date())
    const left = async (table: string, a: string) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE address_hash = ?`).bind(await emailHash(env, a)).first('n')
    expect([await left('email_blocks', to), await left('email_blocks', spam), await left('system_emails', spam)]).toEqual([0, 1, 0])
  })

  it('after a complaint gets emails about the account, but no question about offers', async () => {
    const to = address()
    const b = brevo()
    await b.send(to)
    await report(await event(to, 'spam'))
    expect(await b.send(to, 'consent_confirm')).toBe(false)
    expect(await b.send(to)).toBe(true)
  })

  it('that is only full for now is not blocked, and arriving later counts', async () => {
    const to = address()
    const b = brevo()
    await b.send(to)
    await report(await event(to, 'soft_bounce'))
    expect(await rowOf(to)).toMatchObject({ status: 'delayed', code: 'soft_bounce' })
    await report([await event(to, 'delivered'), await event(to, 'deferred')])
    expect(await rowOf(to)).toMatchObject({ status: 'delivered' })
    expect(await b.send(to)).toBe(true)
  })
})

describe('reports about emails', () => {
  it('count only with the secret of this environment', async () => {
    const to = address()
    await brevo().send(to)
    const body = await event(to, 'hard_bounce')
    for (const token of ['', 'x'.repeat(64), await webhookToken({ ...env, PUBLIC_ORIGIN: 'https://other.example' } as Env)]) expectCode(await report(body, token), 401, 'not_signed_in')
    expect(await rowOf(to)).toMatchObject({ status: 'accepted' })
  })

  it('cannot block somebody else, and nothing strange breaks them', async () => {
    const [to, victim] = [address(), address()]
    await brevo().send(to)
    const row = await rowOf(to)
    const blocks = () => env.DB.prepare('SELECT COUNT(*) AS n FROM email_blocks').first('n')
    const before = await blocks()
    await report({ event: 'hard_bounce', email: victim, 'message-id': row.provider_message_id, 'X-Mailin-custom': row.id })
    await report({ event: 'hard_bounce', email: to, 'message-id': '<unknown@x>' })
    for (const odd of [null, 1, 'x', {}, [], [null, []], { event: 'toString', email: to }, { event: ['hard_bounce'], email: {} }, { event: 'opened', email: to, 'message-id': row.provider_message_id }]) expect((await report(odd)).status).toBe(200)
    expect((await report(Array(101).fill({}))).status).toBe(413)
    expect([await blocks(), (await rowOf(to)).status]).toEqual([before, 'accepted'])
  })

  it('about simulated emails change nothing', async () => {
    const b = await createBusiness()
    const to = await emailOf(b.owner)
    await sendSystemEmail(env, { kind: 'password_changed', to, language: 'en', vars: { link: 'x' } })
    const { id } = await rowOf(to)
    await report({ event: 'hard_bounce', email: to, 'X-Mailin-custom': id })
    expect(await rowOf(to)).toMatchObject({ mode: 'simulated', status: 'accepted' })
  })
})

describe('limits and privacy', () => {
  it('stop too many emails to one address, but never a warning', async () => {
    const to = address()
    const b = brevo()
    const results = []
    for (let i = 0; i < 8; i++) results.push(await b.send(to))
    expect(results).toEqual([true, true, true, true, true, true, false, false])
    expect(await b.send(to, 'password_changed')).toBe(true)
  })

  it('forget a customer who is erased', async () => {
    const b = await createBusiness()
    const c = await createCustomer(b)
    await brevo().send(c.email, 'consent_confirm')
    expect(await rowOf(c.email)).not.toBeNull()
    await eraseCustomer(env, (await loadTenant(env, b.id))!, c.id, { id: null, type: 'system', reason: 'request' })
    expect(await rowOf(c.email)).toBeNull()
  })

  it('tell a signed-in person when the email to their own address could not go', async () => {
    const b = await createBusiness()
    const to = await emailOf(b.owner)
    await env.DB.prepare('UPDATE users SET email_verified_at = NULL WHERE email = ?').bind(to).run()
    expect((await b.owner.ok('POST', '/auth/email/send')).sent).toBe(true)
    await env.DB.prepare(`INSERT INTO email_blocks VALUES (?, 'bounced', ?)`).bind(await emailHash(env, to), new Date().toISOString()).run()
    expect((await b.owner.ok('POST', '/auth/email/send')).sent).toBe(false)
    // Without signing in the answer stays the same for every address.
    const [known, unknown] = [await new Client().post('/auth/password/forgot', { email: to }), await new Client().post('/auth/password/forgot', { email: address() })]
    expect([known.status, known.body]).toEqual([unknown.status, unknown.body])
  })
})

describe('the check of the Brevo account', () => {
  const account = (o: { status?: number; hooks?: object[]; domain?: boolean; email?: string } = {}) => {
    const calls: string[] = []
    const bodies: Record<string, unknown>[] = []
    const b = new BrevoAccount({ ...LIVE, ...(o.email === undefined ? {} : { EMAIL_SENDER_ADDRESS: o.email }) }, (url, init) => {
      const path = url.replace('https://api.brevo.com/v3', '')
      calls.push(`${init.method} ${path}`)
      if (init.body) bodies.push(JSON.parse(init.body as string) as Record<string, unknown>)
      const answers: Record<string, object> = {
        '/account': { email: 'private@owner.example', relay: { enabled: true }, plan: [{ type: 'free', credits: 300 }] },
        '/senders': { senders: [{ email: 'noreply@revinzo.example', active: true }] },
        '/senders/domains': { domains: [{ domain_name: 'revinzo.example', authenticated: o.domain ?? true }] },
        '/smtp/email': { messageId: '<x>' },
        '/webhooks?type=transactional': { webhooks: o.hooks ?? [] },
      }
      return Promise.resolve(Response.json(answers[path] ?? {}, { status: o.status ?? 200 }))
    })
    return { b, calls, bodies }
  }
  const states = async (b: BrevoAccount) => Object.fromEntries((await b.check()).map((c) => [c.key, c.state]))

  it('names what is missing, delivers nothing and gives nothing away', async () => {
    const a = account()
    expect(await states(a.b)).toEqual({ key: 'ok', sender_set: 'ok', account: 'ok', domain: 'ok', sender: 'ok', request: 'ok', webhook: 'missing' })
    expect(JSON.stringify(a.bodies)).toContain('"X-Sib-Sandbox":"drop"')
    expect(JSON.stringify(await a.b.check())).not.toContain('@')
    expect(await states(account({ domain: false }).b)).toMatchObject({ domain: 'missing', sender: 'ok' })
    expect(await states(account({ status: 401 }).b)).toEqual({ key: 'refused', sender_set: 'ok' })
    expect(await states(account({ email: '' }).b)).toMatchObject({ key: 'ok', sender_set: 'missing' })
    expect(await states(new BrevoAccount(env))).toEqual({ key: 'missing', sender_set: 'missing' })
  })

  it('asks for reports once, and repairs an old one', async () => {
    const token = await webhookToken(LIVE)
    const url = `${env.PUBLIC_ORIGIN}/api/webhooks/brevo`
    const fresh = account()
    expect(await fresh.b.connect()).toBe(true)
    expect(fresh.calls.at(-1)).toBe('POST /webhooks')
    expect(fresh.bodies[0]).toMatchObject({ url, type: 'transactional', headers: [{ key: WEBHOOK_HEADER, value: token }] })
    expect(fresh.bodies[0]!.events).not.toContain('opened')
    const old = account({ hooks: [{ id: 7, url, headers: [{ key: WEBHOOK_HEADER, value: 'old' }] }, { id: 8, url: 'https://elsewhere.example' }] })
    expect(await states(old.b)).toMatchObject({ webhook: 'outdated' })
    expect(await old.b.connect()).toBe(true)
    expect(old.calls.at(-1)).toBe('PUT /webhooks/7')
    expect(await account({ status: 500 }).b.connect()).toBe(false)
  })

  it('is for administrators, and says so when no key is there', async () => {
    const admin = await createAdmin()
    expect((await admin.ok('POST', '/platform/email/check')).checks).toEqual([{ key: 'key', state: 'missing' }, { key: 'sender_set', state: 'missing' }])
    expectCode(await admin.post('/platform/email/connect'), 409, 'email_connect_failed')
    expect(await admin.ok('GET', '/platform/email')).toMatchObject({ mode: 'simulated', approved: false, limits: { account: 150, consent: 120 } })
  })
})
