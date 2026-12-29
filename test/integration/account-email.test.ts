import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { totpCode } from '../../src/worker/lib/totp'
import { cleanUp } from '../../src/worker/jobs'
import { Client, createBusiness, emailOf, expectCode, linkFor, login, mailTo, PASSWORD, signUp, signupBody, step, unique, waitForMail, withTwoStep } from './helpers'

const NEW = 'another-long-password'
const settle = () => new Promise((r) => setTimeout(r, 300))
const address = () => `person.${unique()}@example.com`

describe('signing up', () => {
  it('creates nothing before the address is confirmed with the chosen password', async () => {
    const email = address()
    const c = new Client()
    expect(await c.post('/auth/signup', signupBody(email))).toMatchObject({ status: 202, body: { ok: true } })
    const token = await linkFor(email, 'signup', 'confirm-signup')
    expect(await env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()).toBeNull()
    expectCode(await login(email), 401, 'invalid_credentials')
    // Whoever owns the mailbox but did not choose the password cannot approve an account made by someone else.
    expectCode(await c.post('/auth/signup/confirm', { token, password: 'not-this-password' }), 401, 'password_wrong')
    expect(c.cookie).not.toContain('revinzo_session')
    await c.ok('POST', '/auth/signup/confirm', { token, password: PASSWORD })
    expect((await c.ok('GET', '/auth/me')).user).toMatchObject({ email, emailVerified: true })
    expectCode(await new Client().post('/auth/signup/confirm', { token, password: PASSWORD }), 404, 'link_invalid')
  })

  it('answers the same for a known address and tells only its owner', async () => {
    const email = address()
    await signUp(new Client(), email)
    const known = await new Client().post('/auth/signup', { ...signupBody(email), password: NEW })
    const unknown = await new Client().post('/auth/signup', signupBody(address()))
    expect([known.status, known.body]).toEqual([unknown.status, unknown.body])
    await waitForMail(email, 'already_registered')
    expectCode(await login(email, undefined, NEW), 401, 'invalid_credentials')
    expect((await login(email)).status).toBe(200)
  })

  it('stores only hashes, and the link expires', async () => {
    const email = address()
    await new Client().ok('POST', '/auth/signup', signupBody(email))
    const token = await linkFor(email, 'signup', 'confirm-signup')
    const row = JSON.stringify(await env.DB.prepare('SELECT * FROM pending_signups WHERE email = ?').bind(email).first())
    expect(row).not.toContain(token)
    expect(row).not.toContain(PASSWORD)
    await env.DB.prepare('UPDATE pending_signups SET expires_at = ? WHERE email = ?').bind(new Date(Date.now() - 1000).toISOString(), email).run()
    expectCode(await new Client().post('/auth/signup/confirm', { token, password: PASSWORD }), 404, 'link_invalid')
    await cleanUp(env, new Date())
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM pending_signups WHERE email = ?').bind(email).first('n')).toBe(0)
  })
})

describe('invited people', () => {
  it('must confirm their address before doing what only an owner may do', async () => {
    const b = await createBusiness()
    const email = address()
    const { url } = await b.owner.ok('POST', '/business/team/invitations', { email, role: 'owner' })
    const c = new Client()
    await c.ok('POST', '/auth/invitations/accept', { token: url.split('/invite/')[1], name: 'Second', password: PASSWORD })
    await c.loadCsrf()
    await c.ok('GET', '/customers')
    expectCode(await c.get('/customers/export.csv'), 403, 'email_not_verified')
    expectCode(await c.post('/business/team/invitations', { email: address(), role: 'owner' }), 403, 'email_not_verified')
    // A second step on somebody else's address would lock out its owner.
    expectCode(await c.post('/auth/two-step/setup', { password: PASSWORD }), 403, 'email_not_verified')
    const token = await linkFor(email, 'verify_email', 'verify-email')
    // The link only counts in the session of the same account.
    expectCode(await b.owner.post('/auth/email/confirm', { token }), 404, 'link_invalid')
    expectCode(await new Client().post('/auth/email/confirm', { token }), 401, 'not_signed_in')
    await c.ok('POST', '/auth/email/confirm', { token })
    expect((await c.get('/customers/export.csv')).status).toBe(200)
    expectCode(await c.post('/auth/email/confirm', { token }), 404, 'link_invalid')
  })
})

describe('a forgotten password', () => {
  const ask = (email: string) => new Client().post('/auth/password/forgot', { email })
  const reset = (token: string, password = NEW, code?: string) => new Client().post('/auth/password/reset', { token, password, code })

  it('answers the same whether the account exists or not', async () => {
    const b = await createBusiness()
    const known = await ask(await emailOf(b.owner))
    const nobody = address()
    const unknown = await ask(nobody)
    expect([known.status, known.body]).toEqual([unknown.status, unknown.body])
    await settle()
    expect(await mailTo(nobody)).toEqual([])
  })

  it('sets a new password once, ends every session and tells the owner', async () => {
    const b = await createBusiness()
    const email = await emailOf(b.owner)
    await ask(email)
    const token = await linkFor(email, 'reset_password', 'reset-password')
    expect(JSON.stringify(await env.DB.prepare('SELECT * FROM auth_tokens').all())).not.toContain(token)
    expect((await reset(token, 'short')).status).toBe(422)
    const twice = await Promise.all([reset(token), reset(token, 'yet-another-password')])
    expect(twice.map((r) => r.status).sort()).toEqual([200, 404])
    expectCode(await b.owner.get('/auth/me'), 401, 'not_signed_in')
    expectCode(await login(email), 401, 'invalid_credentials')
    expect((await login(email, undefined, twice[0]!.status === 200 ? NEW : 'yet-another-password')).status).toBe(200)
    expect(twice.every((r) => !r.headers.get('set-cookie'))).toBe(true)
    await waitForMail(email, 'password_changed')
  })

  it('replaces older links, and they expire', async () => {
    const b = await createBusiness()
    const email = await emailOf(b.owner)
    await ask(email)
    const first = await linkFor(email, 'reset_password', 'reset-password')
    await ask(email)
    const second = await linkFor(email, 'reset_password', 'reset-password', 2)
    expect(second).not.toBe(first)
    expectCode(await reset(first), 404, 'link_invalid')
    await env.DB.prepare(`UPDATE auth_tokens SET expires_at = ? WHERE user_id = (SELECT id FROM users WHERE email = ?)`).bind(new Date(Date.now() - 1000).toISOString(), email).run()
    expectCode(await reset(second), 404, 'link_invalid')
    // Changing the password also ends a link that is still open.
    await ask(email)
    const third = await linkFor(email, 'reset_password', 'reset-password', 3)
    await b.owner.ok('POST', '/auth/password', { current: PASSWORD, next: NEW })
    expectCode(await reset(third), 404, 'link_invalid')
  })

  it('does not replace the second step', async () => {
    const b = await createBusiness()
    const { email, secret } = await withTwoStep(b)
    await ask(email)
    const token = await linkFor(email, 'reset_password', 'reset-password')
    expectCode(await reset(token), 401, 'code_required')
    expectCode(await reset(token, NEW, '000000'), 401, 'code_invalid')
    expect((await reset(token, NEW, await totpCode(secret, step()))).status).toBe(200)
    expectCode(await login(email, undefined, NEW), 401, 'code_required')
  })

  it('is not usable for another purpose', async () => {
    const b = await createBusiness()
    const email = await emailOf(b.owner)
    await ask(email)
    const token = await linkFor(email, 'reset_password', 'reset-password')
    expectCode(await b.owner.post('/auth/email/confirm', { token }), 404, 'link_invalid')
    expectCode(await new Client().post('/auth/recovery/finish', { token, password: PASSWORD }), 404, 'link_invalid')
  })

  it('limits emails to one address without showing it', async () => {
    const b = await createBusiness()
    const email = await emailOf(b.owner)
    for (let i = 0; i < 10; i++) expect((await ask(email)).status).toBe(202)
    await settle()
    // Six per hour, and signing up already used one.
    expect((await mailTo(email)).filter((m) => m.kind === 'reset_password').length).toBeLessThanOrEqual(5)
    // A warning still arrives, so nobody can hide a change by using up the limit first.
    await b.owner.ok('POST', '/auth/password', { current: PASSWORD, next: NEW })
    await waitForMail(email, 'password_changed')
    const one = new Client()
    const statuses: number[] = []
    for (let i = 0; i < 1001; i++) {
      if (i > 0 && statuses.at(-1) === 429) break
      statuses.push((await one.post('/auth/password/forgot', { email: 'nobody@example.com' })).status)
    }
    expect(statuses.at(-1)).toBe(429)
  })
})

describe('a lost second step', () => {
  const start = (email: string, password = PASSWORD) => new Client().post('/auth/recovery/start', { email, password })
  const finish = (token: string, password = PASSWORD) => new Client().post('/auth/recovery/finish', { token, password })
  const waited = (email: string) =>
    env.DB.prepare(`UPDATE auth_tokens SET valid_from = ? WHERE purpose = 'recover_two_step' AND user_id = (SELECT id FROM users WHERE email = ?)`).bind(new Date(Date.now() - 1000).toISOString(), email).run()

  it('needs the password, the mailbox and three days', async () => {
    const b = await createBusiness()
    const { email } = await withTwoStep(b)
    expectCode(await start(email, 'wrong-password'), 401, 'invalid_credentials')
    expectCode(await start(address()), 401, 'invalid_credentials')
    const { validFrom } = (await start(email)).body
    expect(Date.parse(validFrom) - Date.now()).toBeGreaterThan(71 * 3_600_000)
    expect((await b.owner.ok('GET', '/auth/security')).recoveryFrom).toBe(validFrom)
    const token = await linkFor(email, 'recovery_started', 'recover')
    expectCode(await finish(token), 409, 'recovery_too_early')
    await waited(email)
    expectCode(await finish(token, 'wrong-password'), 401, 'password_wrong')
    expect((await finish(token)).status).toBe(200)
    expectCode(await b.owner.get('/auth/me'), 401, 'not_signed_in')
    expect((await login(email)).status).toBe(200)
    expectCode(await finish(token), 404, 'link_invalid')
  })

  it('stops when the owner signs in with a code or cancels it', async () => {
    const b = await createBusiness()
    const { email, recoveryCodes } = await withTwoStep(b)
    await start(email)
    const token = await linkFor(email, 'recovery_started', 'recover')
    await waited(email)
    expect((await login(email, recoveryCodes[0])).status).toBe(200)
    expectCode(await finish(token), 404, 'link_invalid')
    await start(email)
    const next = await linkFor(email, 'recovery_started', 'recover', 2)
    await waited(email)
    await b.owner.ok('POST', '/auth/recovery/cancel', {})
    expectCode(await finish(next), 404, 'link_invalid')
  })

  it('is refused for platform administrators and for accounts without a second step', async () => {
    const b = await createBusiness()
    expectCode(await start(await emailOf(b.owner)), 409, 'two_step_not_on')
    const { email } = await withTwoStep(b)
    await env.DB.prepare('UPDATE users SET is_platform_admin = 1 WHERE email = ?').bind(email).run()
    expectCode(await start(email), 403, 'recovery_not_available')
  })
})
