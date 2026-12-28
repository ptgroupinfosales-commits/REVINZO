import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { app } from '../../src/worker/app'
import { unique } from './helpers'

const HOST = 'https://app.example.com'
const signup = (e: typeof env, email: string) =>
  app.request(
    `${HOST}/api/auth/signup`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: HOST, 'cf-connecting-ip': '192.0.2.1' },
      body: JSON.stringify({
        userName: 'Olivia',
        email,
        password: 'correct-horse-battery',
        language: 'en',
        business: { name: 'Hosted', businessType: 'salon', country: 'NL', timezone: 'Europe/Amsterdam', defaultLanguage: 'en' },
      }),
    },
    e,
  )

describe('settings of a hosted environment', () => {
  it('protects the session cookie', async () => {
    const res = await signup({ ...env, APP_ENV: 'test' }, `hosted.${unique()}@example.com`)
    expect(res.status).toBe(201)
    const cookie = res.headers.get('set-cookie')!
    expect(cookie).toMatch(/^__Host-revinzo_session=/)
    for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) expect(cookie).toContain(attribute)
  })

  it('refuses to run without a real secret, and to sign up when that is closed', async () => {
    expect((await signup({ ...env, APP_SECRET: 'short' }, 'a@example.com')).status).toBe(503)
    expect((await signup({ ...env, SIGNUP_ENABLED: 'false' }, 'a@example.com')).status).toBe(403)
  })
})
