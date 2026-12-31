import { describe, expect, it } from 'vitest'
import { LANGUAGES } from '../../src/shared/constants'
import { SYSTEM_EMAIL_KINDS, SYSTEM_EMAILS } from '../../src/shared/system-emails'
import { BrevoTransport } from '../../src/worker/email/brevo-transport'
import { emailTransport, REAL_EMAIL_APPROVED, renderSystemEmail, sendSystemEmail } from '../../src/worker/email/system-email'
import type { Env } from '../../src/worker/env'
import { networkOf } from '../../src/worker/lib/rate-limit'

const email = { kind: 'signup', to: 'person@example.com', subject: 'Hi', text: 'Text', html: '<p>Text</p>', idempotencyKey: '0b5e6e0c-55f3-4c6e-9d0c-1c2d3e4f5a6b' }
const sender = { email: 'noreply@example.com', name: 'REVINZO' }
function brevo(answer: () => Response | Promise<Response>, live = false) {
  const calls: { url: string; init: RequestInit; body: Record<string, unknown> }[] = []
  const transport = new BrevoTransport({ apiKey: 'test-key', sender, live }, (url, init) => {
    calls.push({ url: String(url), init: init!, body: JSON.parse(init!.body as string) as Record<string, unknown> })
    return Promise.resolve(answer())
  })
  return { transport, calls }
}

describe('Brevo', () => {
  it('sends one email to the official address and keeps the key in the header', async () => {
    const { transport, calls } = brevo(() => Response.json({ messageId: '<1@brevo>' }, { status: 201 }), true)
    expect(await transport.send(email)).toEqual({ ok: true, providerMessageId: '<1@brevo>' })
    expect(calls[0]!.url).toBe('https://api.brevo.com/v3/smtp/email')
    expect(new Headers(calls[0]!.init.headers).get('api-key')).toBe('test-key')
    expect(calls[0]!.body).toMatchObject({ sender, to: [{ email: email.to }], subject: 'Hi', textContent: 'Text', headers: { 'Idempotency-Key': email.idempotencyKey } })
    expect(JSON.stringify(calls[0]!.body)).not.toContain('test-key')
  })

  it('reaches nobody unless it is live', async () => {
    const { transport, calls } = brevo(() => Response.json({}, { status: 201 }))
    await transport.send(email)
    expect(transport.mode).toBe('sandbox')
    expect(calls[0]!.body.headers).toMatchObject({ 'X-Sib-Sandbox': 'drop' })
  })

  it.each([
    [400, true, 'provider_refused'],
    [401, true, 'provider_key_refused'],
    [402, true, 'provider_no_credit'],
    [302, true, 'provider_refused'],
    [429, false, 'provider_busy'],
    [503, false, 'provider_error'],
  ])('turns status %i into a code without repeating the answer', async (status, permanent, code) => {
    const { transport } = brevo(() => new Response('{"message":"person@example.com is wrong"}', { status }))
    expect(await transport.send(email)).toEqual({ ok: false, permanent, code })
  })

  it('treats a lost connection as unknown', async () => {
    const { transport } = brevo(() => Promise.reject(new Error('timeout')))
    expect(await transport.send(email)).toEqual({ ok: false, permanent: false, code: 'provider_unreachable' })
  })
})

describe('choosing how email leaves', () => {
  const full = { EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'k', EMAIL_SENDER_ADDRESS: 'noreply@example.com' }
  const mode = (e: Partial<Env>, approved = true) => emailTransport(e as Env, { approved })?.mode ?? 'off'
  it('is simulated by default and never real by accident', () => {
    expect(mode({ APP_ENV: 'local' })).toBe('simulated')
    expect(mode({ APP_ENV: 'test', BREVO_API_KEY: 'k' })).toBe('simulated')
    expect(mode({ APP_ENV: 'production' })).toBe('off')
    expect(mode({ APP_ENV: 'test', ...full })).toBe('sandbox')
    for (const EMAIL_LIVE of ['TRUE', '1', 'yes', '']) expect(mode({ APP_ENV: 'test', ...full, EMAIL_LIVE })).toBe('sandbox')
    expect(mode({ APP_ENV: 'test', ...full, EMAIL_LIVE: 'true' })).toBe('live')
  })
  it('stays locked in the code whatever the settings say', () => {
    for (const APP_ENV of ['local', 'test', 'production'] as const) expect(emailTransport({ APP_ENV, ...full, EMAIL_LIVE: 'true' } as Env)?.mode).toBe('sandbox')
    expect(REAL_EMAIL_APPROVED).toBe(false)
  })
  it('sends nothing when the setup is incomplete', () => {
    expect(mode({ APP_ENV: 'test', ...full, BREVO_API_KEY: '' })).toBe('off')
    expect(mode({ APP_ENV: 'test', ...full, EMAIL_SENDER_ADDRESS: 'not an address' })).toBe('off')
  })
  it('reaches only listed addresses outside production', async () => {
    // Without a database the next step would fail, so this shows that it stops before.
    const e = { APP_ENV: 'test', ...full, EMAIL_LIVE: 'true', EMAIL_ALLOWED_RECIPIENTS: 'tester@example.com' } as Env
    const lines: string[] = []
    const { error } = console
    console.error = (line: string) => lines.push(line)
    try {
      expect(await sendSystemEmail(e, { kind: 'signup', to: 'stranger@example.com', language: 'en' }, { approved: true })).toBe(false)
    } finally {
      console.error = error
    }
    expect(lines.join()).toContain('recipient_not_allowed')
    expect(lines.join()).not.toContain('stranger')
  })
})

describe('texts', () => {
  const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
  it.each(SYSTEM_EMAIL_KINDS)('%s exists in every language with the same placeholders', (kind) => {
    for (const l of LANGUAGES) {
      const { subject, body, buttons } = SYSTEM_EMAILS[kind][l]
      expect(buttons).toHaveLength(body.match(/\{\w*link\}/gi)!.length)
      expect(subject.length).toBeGreaterThan(5)
      expect(placeholders(subject + body)).toEqual(placeholders(SYSTEM_EMAILS[kind].en.subject + SYSTEM_EMAILS[kind].en.body))
    }
  })
  it.each(SYSTEM_EMAIL_KINDS)('%s has a button with words and the same address to copy', (kind) => {
    const origin = 'https://app.example.com'
    for (const l of LANGUAGES) {
      const m = renderSystemEmail(origin, kind, l, { business: 'Salon Áno & Đẹp', date: '1', link: `${origin}/x/one`, resetLink: `${origin}/x/two` })
      const { buttons } = SYSTEM_EMAILS[kind][l]
      expect([...m.html.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((x) => x[2])).toEqual(buttons)
      // Once in the button, once as text for people who would rather copy it.
      expect(m.html.split(`${origin}/x/one`)).toHaveLength(3)
      expect(m.html).toContain(`lang="${l}"`)
      expect(m.html).not.toMatch(/\{\w+\}|<p><\/p>|undefined/)
      expect(m.html.match(/<p[ >]/g)).toHaveLength(m.html.match(/<\/p>/g)!.length)
    }
  })
  it('cannot be used to carry links or markup of a business', () => {
    const link = 'https://app.example.com/c/abc'
    const m = renderSystemEmail('https://app.example.com', 'consent_confirm', 'en', { business: '<b>Win</b> at https://evil.example/{link}\r\nBcc: x', link })
    expect(m.html.match(/<a /g)).toHaveLength(1)
    expect(m.html).toContain(`<a href="${link}" `)
    expect(m.html).not.toContain('<b>')
    expect(m.text).not.toContain('https://evil')
    expect(m.text).not.toContain('evil.example')
    expect(m.subject).not.toMatch(/[\r\n]/)
  })
})

describe('rate limits', () => {
  it('count a whole IPv6 network as one address', () => {
    expect(networkOf('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64')
    expect(networkOf('2001:0DB8:1:2::9')).toBe('2001:db8:1:2::/64')
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(networkOf('::1')).toBe('0:0:0:0::/64')
    expect(networkOf('192.0.2.7')).toBe('192.0.2.7')
    expect(networkOf('::ffff:192.0.2.7')).toBe('::ffff:192.0.2.7')
  })
})
