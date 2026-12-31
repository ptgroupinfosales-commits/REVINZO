import type { Channel } from '../../shared/constants'
import type { MessageProvider, OutboundMessage, SendResult } from './message-provider'

/**
 * Adapters for official APIs. Finished and tested against invented answers only: nobody has used them with a real account.
 * `registry.ts` decides whether they are used, and today it never does.
 */
type Fetcher = (url: string, init: RequestInit) => Promise<Response>
const TIMEOUT_MS = 10_000

/** Never returns or logs what the provider answers: it can repeat the address. */
async function call(fetcher: Fetcher, url: string, init: RequestInit): Promise<{ status: number; body: Record<string, unknown> } | null> {
  try {
    // A redirect counts as a refusal: the key must not travel elsewhere.
    const res = await fetcher(url, { ...init, method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
    return { status: res.status, body: ((await res.json().catch(() => null)) as Record<string, unknown> | null) ?? {} }
  } catch {
    return null
  }
}
/**
 * After a timeout or a broken answer nobody knows whether the message went out. Then it ends as failed: one message too few is better
 * than two. Only a clear "not now" is tried again.
 */
function failure(answer: { status: number } | null): SendResult {
  if (!answer || answer.status >= 500) return { ok: false, permanent: true, code: 'unknown_outcome' }
  if (answer.status === 429) return { ok: false, permanent: false, code: 'provider_busy' }
  if (answer.status === 401 || answer.status === 403) return { ok: false, permanent: true, code: 'provider_key_refused' }
  return { ok: false, permanent: true, code: 'provider_refused' }
}
const id = (v: unknown) => (typeof v === 'string' ? v : '')

export interface ChannelProvider {
  send(message: OutboundMessage): Promise<SendResult>
}

/** Brevo's transactional email API, with the header that lets mail programs show "unsubscribe". */
export class BrevoCampaignProvider implements ChannelProvider {
  constructor(
    private readonly config: { apiKey: string; sender: { email: string; name: string }; origin: string },
    private readonly fetcher: Fetcher = (url, init) => fetch(url, init),
  ) {}

  async send(m: OutboundMessage): Promise<SendResult> {
    const { apiKey, sender, origin } = this.config
    const token = m.unsubscribeUrl?.split('/u/')[1]
    const answer = await call(this.fetcher, 'https://api.brevo.com/v3/smtp/email', {
      headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender,
        to: [{ email: m.to }],
        subject: m.subject,
        textContent: m.body,
        headers: {
          'Idempotency-Key': m.messageId,
          ...(token ? { 'List-Unsubscribe': `<${origin}/api/public/unsubscribe/${token}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {}),
        },
      }),
    })
    return answer && answer.status >= 200 && answer.status < 300 ? { ok: true, providerMessageId: id(answer.body.messageId) } : failure(answer)
  }
}

/** Twilio's Messages API, through a messaging service. Costs money per message. */
export class TwilioSmsProvider implements ChannelProvider {
  constructor(
    private readonly config: { accountSid: string; keySid: string; keySecret: string; serviceSid: string },
    private readonly fetcher: Fetcher = (url, init) => fetch(url, init),
  ) {}

  async send(m: OutboundMessage): Promise<SendResult> {
    const { accountSid, keySid, keySecret, serviceSid } = this.config
    const answer = await call(this.fetcher, `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`, {
      headers: { authorization: `Basic ${btoa(`${keySid}:${keySecret}`)}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: m.to, MessagingServiceSid: serviceSid, Body: m.body }).toString(),
    })
    if (answer && answer.status >= 200 && answer.status < 300) return { ok: true, providerMessageId: id(answer.body.sid) }
    // Twilio's own codes: not a phone number, and somebody who answered STOP.
    if (answer?.body.code === 21211) return { ok: false, permanent: true, code: 'invalid_recipient' }
    if (answer?.body.code === 21610) return { ok: false, permanent: true, code: 'opted_out_at_provider' }
    return failure(answer)
  }
}

/** Chooses by channel. A channel without a provider refuses; it never falls back to another one. */
export class LiveProvider implements MessageProvider {
  readonly key = 'live'
  readonly simulated = false
  readonly supportsIdempotency = false
  readonly parallel = 5

  constructor(
    private readonly channels: Partial<Record<Channel, ChannelProvider>>,
    /** Null in production. Elsewhere the data is invented, so an address may belong to a stranger. */
    private readonly allowed: ReadonlySet<string> | null,
  ) {}

  async send(m: OutboundMessage): Promise<SendResult> {
    if (this.allowed && !this.allowed.has(m.to)) return { ok: false, permanent: true, code: 'recipient_not_allowed' }
    return (await this.channels[m.channel]?.send(m)) ?? { ok: false, permanent: true, code: 'channel_not_configured' }
  }
}
