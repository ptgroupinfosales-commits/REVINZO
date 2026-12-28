import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { app } from '../../src/worker/app'
import type { Env } from '../../src/worker/env'
import { linkFor, PASSWORD, signupBody, unique } from './helpers'

const HOST = 'https://app.example.com'
const CODE = 'a-long-code-for-testers'
const TEST = { ...env, APP_ENV: 'test', TEST_ACCESS_CODE: CODE } as Env
async function call(e: Env, method: string, path: string, body?: unknown, cookie = '') {
  const ctx = createExecutionContext()
  const headers = { 'content-type': 'application/json', origin: HOST, cookie, 'cf-connecting-ip': `192.0.2.${unique().length}` }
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

  it('has no simulated mailbox in production', async () => {
    const production = { ...env, APP_ENV: 'production' } as Env
    expect(await (await call(production, 'GET', '/config')).json()).toMatchObject({ email: 'off', mailbox: false })
    const email = `prod.${unique()}@example.com`
    expect((await call(production, 'POST', '/auth/signup', signupBody(email))).status).toBe(202)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM mock_emails WHERE recipient = ?').bind(email).first('n')).toBe(0)
  })
})
