import { describe, expect, it, vi } from 'vitest'
import type { Env } from '../../src/worker/env'
import { HttpBookingAdapter } from '../../src/worker/providers/http-booking-adapter'
import { BrevoCampaignProvider, LiveProvider, TwilioSmsProvider } from '../../src/worker/providers/live-providers'
import type { OutboundMessage } from '../../src/worker/providers/message-provider'
import { messageProvider, REAL_MESSAGES_APPROVED } from '../../src/worker/providers/registry'

const message = (o: Partial<OutboundMessage> = {}): OutboundMessage => ({ idempotencyKey: 'k', messageId: 'm1', tenantId: 't', channel: 'email', to: 'a@example.com', subject: 'Hi', body: 'Text', unsubscribeUrl: 'https://app.example.com/u/tok', attempt: 1, ...o })
const complete = { APP_ENV: 'production', PUBLIC_ORIGIN: 'https://app.example.com', MESSAGE_PROVIDER: 'live', MESSAGES_LIVE: 'true', BREVO_API_KEY: 'x', EMAIL_SENDER_ADDRESS: 'noreply@example.com' } as unknown as Env
const answering = (status: number, body: unknown = {}) => vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() => Promise.resolve(Response.json(body, { status })))

describe('the choice of a message provider', () => {
  it('stays closed whatever the settings say, until the code approves it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(REAL_MESSAGES_APPROVED).toBe(false)
    expect(messageProvider(complete)).toBeNull()
    expect(messageProvider({} as Env)).toMatchObject({ key: 'mock', simulated: true })
  })
  it('needs every other lock as well', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    for (const change of [{ MESSAGES_LIVE: undefined }, { MESSAGES_LIVE: 'yes' }, { MESSAGE_PROVIDER: 'brevo' }, { BREVO_API_KEY: '' }, { EMAIL_SENDER_ADDRESS: 'wrong' }]) expect(messageProvider({ ...complete, ...change } as Env, true), JSON.stringify(change)).toBeNull()
    expect(messageProvider(complete, true)).toMatchObject({ key: 'live', simulated: false, supportsIdempotency: false })
    // Outside production nobody is reached who is not on the list, and an empty list means nobody.
    expect(await messageProvider({ ...complete, APP_ENV: 'test' } as Env, true)!.send(message())).toMatchObject({ code: 'recipient_not_allowed' })
  })
  it('never replaces a missing channel by another', async () => {
    const send = vi.fn()
    expect(await new LiveProvider({ email: { send } }, null).send(message({ channel: 'whatsapp' }))).toEqual({ ok: false, permanent: true, code: 'channel_not_configured' })
    expect(send).not.toHaveBeenCalled()
  })
})

describe('the adapters', () => {
  it('Brevo: one email with one-click unsubscribing', async () => {
    const f = answering(201, { messageId: '1' })
    const p = new BrevoCampaignProvider({ apiKey: 'secret-key', sender: { email: 'n@example.com', name: 'R' }, origin: 'https://app.example.com' }, f)
    expect(await p.send(message())).toEqual({ ok: true, providerMessageId: '1' })
    const [url, init] = f.mock.calls[0]!
    expect(url).toBe('https://api.brevo.com/v3/smtp/email')
    expect(JSON.parse(init.body as string)).toMatchObject({ to: [{ email: 'a@example.com' }], headers: { 'List-Unsubscribe': '<https://app.example.com/api/public/unsubscribe/tok>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } })
    expect(init.body).not.toContain('secret-key')
  })
  it('Twilio: one SMS to the account of the platform', async () => {
    const config = { accountSid: 'AC1', keySid: 'SK1', keySecret: 's', serviceSid: 'MG1' }
    const f = answering(201, { sid: 'SM1' })
    expect(await new TwilioSmsProvider(config, f).send(message({ channel: 'sms', to: '+31612345678' }))).toEqual({ ok: true, providerMessageId: 'SM1' })
    expect(f.mock.calls[0]![0]).toBe('https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json')
    expect(Object.fromEntries(new URLSearchParams(f.mock.calls[0]![1].body as string))).toEqual({ To: '+31612345678', MessagingServiceSid: 'MG1', Body: 'Text' })
    expect(await new TwilioSmsProvider(config, answering(400, { code: 21610, message: '+31612345678' })).send(message())).toEqual({ ok: false, permanent: true, code: 'opted_out_at_provider' })
  })
  it.each([[429, false, 'provider_busy'], [401, true, 'provider_key_refused'], [302, true, 'provider_refused'], [503, true, 'unknown_outcome']])('turn status %i into a code, and never risk a second message', async (status, permanent, code) => {
    const p = new BrevoCampaignProvider({ apiKey: 'k', sender: { email: 'n@example.com', name: 'R' }, origin: 'https://app.example.com' }, answering(status, { message: 'a@example.com' }))
    expect(await p.send(message())).toEqual({ ok: false, permanent, code })
  })
  it('bookings: read page by page, strict about the format and silent about the answer', async () => {
    const config = { base: 'https://api.example.com', token: 'tok' }
    const page = { customers: [{ externalId: '1', firstName: 'A' }], appointments: [], nextCursor: 'n 2' }
    const f = answering(200, page)
    expect(await new HttpBookingAdapter(config, f).fetchPage('a&b')).toEqual(page)
    expect(f.mock.calls[0]![0]).toBe('https://api.example.com/v1/changes?cursor=a%26b')
    await expect(new HttpBookingAdapter(config, answering(200, { customers: 'private' })).fetchPage(null)).rejects.toThrow(/^booking_api_format$/)
    await expect(new HttpBookingAdapter(config, answering(500, page)).fetchPage(null)).rejects.toThrow(/^booking_api_unavailable$/)
    expect(() => new HttpBookingAdapter({ ...config, base: 'http://api.example.com' })).toThrow('booking_api_address')
  })
})
