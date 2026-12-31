import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { app } from '../../src/worker/app'
import type { Env } from '../../src/worker/env'
import { linkFor, PASSWORD, signupBody, unique } from './helpers'

const HOST = 'https://app.example.com'
const CODE = 'a-long-code-for-testers'
const TEST = { ...env, APP_ENV: 'test', TEST_ACCESS_CODE: CODE } as Env
async function call(e: Env, method: string, path: string, body?: unknown, cookie = '', csrf = '') {
  const ctx = createExecutionContext()
  const headers = { 'content-type': 'application/json', origin: HOST, cookie, 'x-csrf-token': csrf, 'cf-connecting-ip': `192.0.2.${unique().length}` }
  const res = await app.request(`${HOST}/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }, e, ctx)
  await waitOnExecutionContext(ctx)
  return res
}
const code = async (r: Response) => (await r.json<{ error: { code: string } }>()).error.code

describe('settings of a hosted environment', () => {
  it('lets only testers in, public pages included, and protects the cookies', async () => {
    for (const path of ['/auth/me', '/config', '/public/qr/x', '/dev/mailbox']) expect(await code(await call(TEST, 'GET', path)), path).toBe('test_access_required')
    expect((await call(TEST, 'GET', '/health')).status).toBe(200)
    expect(await code(await call(TEST, 'POST', '/test-access', { code: 'wrong' }))).toBe('test_code_wrong')
    const pass = (await call(TEST, 'POST', '/test-access', { code: CODE })).headers.get('set-cookie')!
    expect(pass).not.toContain(CODE)
    const gate = pass.split(';')[0]!

    const email = `hosted.${unique()}@example.com`
    expect((await call(TEST, 'POST', '/auth/signup', signupBody(email), gate)).status).toBe(202)
    const confirmed = await call(TEST, 'POST', '/auth/signup/confirm', { token: await linkFor(email, 'signup', 'confirm-signup'), password: PASSWORD }, gate)
    expect(confirmed.status).toBe(201)
    const session = confirmed.headers.get('set-cookie')!
    expect(session).toMatch(/^__Host-revinzo_session=/)
    for (const cookie of [pass, session]) for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) expect(cookie).toContain(attribute)
    // The simulated mailbox is open on a developer's own computer only.
    expect((await call(TEST, 'GET', '/dev/mailbox', undefined, gate)).status).toBe(404)
    // A new code ends every earlier access, a signed-in session included.
    expect(await code(await call({ ...TEST, TEST_ACCESS_CODE: 'another-code-for-testers' }, 'GET', '/auth/me', undefined, `${gate}; ${session.split(';')[0]}`))).toBe('test_access_required')
  })

  it('stays closed when TEST has no code or the secret is missing', async () => {
    expect((await call({ ...TEST, TEST_ACCESS_CODE: undefined }, 'GET', '/config')).status).toBe(503)
    expect((await call({ ...TEST, TEST_ACCESS_CODE: 'short' }, 'POST', '/test-access', { code: 'short' })).status).toBe(503)
    expect((await call({ ...env, APP_SECRET: 'short' } as Env, 'GET', '/config')).status).toBe(503)
    expect((await call({ ...env, SIGNUP_ENABLED: 'false' } as Env, 'POST', '/auth/signup', signupBody('a@example.com'))).status).toBe(403)
  })

  it('lets a tester finish signing up and confirm an invited address, and shows nobody else’s links', async () => {
    const gate = (await call(TEST, 'POST', '/test-access', { code: CODE })).headers.get('set-cookie')!.split(';')[0]!
    const mails = async (path: string, cookie: string) => (await (await call(TEST, 'GET', path, undefined, `${gate}; ${cookie}`)).json<{ emails: { recipient: string; kind: string; body: string }[] }>()).emails
    const email = `hosted.${unique()}@example.com`
    const signup = await call(TEST, 'POST', '/auth/signup', signupBody(email), gate)
    const mine = signup.headers.get('set-cookie')!
    expect(mine).toMatch(/^__Host-revinzo_signup_mail=.*HttpOnly.*Secure.*SameSite=Strict/)
    const [mail] = await mails('/auth/signup/mails', mine.split(';')[0]!)
    expect(mail).toMatchObject({ recipient: email, kind: 'signup' })
    // Another browser, a changed cookie, and one for an address that already has an account.
    expect(await mails('/auth/signup/mails', '')).toEqual([])
    expect(await mails('/auth/signup/mails', mine.split(';')[0]!.replace('=', '=x'))).toEqual([])
    const token = mail!.body.match(/confirm-signup\/([\w-]+)/)![1]
    const confirmed = await call(TEST, 'POST', '/auth/signup/confirm', { token, password: PASSWORD }, gate)
    const owner = confirmed.headers.get('set-cookie')!.split(';')[0]!
    const again = await call(TEST, 'POST', '/auth/signup', signupBody(email), gate)
    expect([again.status, await mails('/auth/signup/mails', again.headers.get('set-cookie')!.split(';')[0]!)]).toEqual([202, []])

    // Signed in: links to confirm the own address, never those for a new password.
    await call(TEST, 'POST', '/auth/password/forgot', { email }, gate)
    expect(await mails('/auth/email/mails', owner)).toEqual([])
    await env.DB.prepare('UPDATE users SET email_verified_at = NULL WHERE email = ?').bind(email).run()
    const { csrfToken } = await (await call(TEST, 'GET', '/auth/me', undefined, `${gate}; ${owner}`)).json<{ csrfToken: string }>()
    expect((await call(TEST, 'POST', '/auth/email/send', {}, `${gate}; ${owner}`, csrfToken)).status).toBe(200)
    expect(await mails('/auth/email/mails', owner)).toMatchObject([{ recipient: email, kind: 'verify_email' }])
    expect((await call(TEST, 'GET', '/auth/email/mails', undefined, gate)).status).toBe(401)

    // In production neither page exists, not even with a simulated provider in the settings or while real email is being tried out.
    for (const e of [{ ...env, APP_ENV: 'production' }, { ...env, APP_ENV: 'production', EMAIL_PROVIDER: 'mock' }, { ...TEST, EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'x', EMAIL_SENDER_ADDRESS: 'a@example.com' }] as Env[]) {
      expect((await call(e, 'GET', '/auth/signup/mails', undefined, `${gate}; ${mine.split(';')[0]}`)).status).toBe(404)
      expect((await call(e, 'GET', '/auth/email/mails', undefined, `${gate}; ${owner}`)).status).toBe(404)
      expect((await call(e, 'POST', '/auth/signup', signupBody(`x.${unique()}@example.com`), gate)).headers.get('set-cookie')).toBeNull()
    }
  })

  it('has no simulated mailbox in production', async () => {
    const production = { ...env, APP_ENV: 'production' } as Env
    expect(await (await call(production, 'GET', '/config')).json()).toMatchObject({ email: 'off', mailbox: false })
    const email = `prod.${unique()}@example.com`
    expect((await call(production, 'POST', '/auth/signup', signupBody(email))).status).toBe(202)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM mock_emails WHERE recipient = ?').bind(email).first('n')).toBe(0)
  })
})
