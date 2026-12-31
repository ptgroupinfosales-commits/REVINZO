import type { SendResult } from '../providers/message-provider'
import type { EmailTransport, SystemEmail } from './transport'

const URL = 'https://api.brevo.com/v3/smtp/email'
const TIMEOUT_MS = 10_000

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>
export interface BrevoConfig {
  apiKey: string
  sender: { email: string; name: string }
  /** Without this Brevo validates the request, drops it and sends nothing. */
  live: boolean
}

/** Brevo's official transactional email API. Never logs or returns what Brevo answers: it can repeat the address. */
export class BrevoTransport implements EmailTransport {
  readonly mode: 'sandbox' | 'live'

  constructor(
    private readonly config: BrevoConfig,
    private readonly fetcher: Fetcher = (url, init) => fetch(url, init),
  ) {
    this.mode = config.live ? 'live' : 'sandbox'
  }

  async send(m: SystemEmail): Promise<SendResult> {
    const { apiKey, sender, live } = this.config
    let res: Response
    try {
      res = await this.fetcher(URL, {
        method: 'POST',
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { email: sender.email, name: sender.name.slice(0, 70) },
          to: [{ email: m.to }],
          subject: m.subject,
          textContent: m.text,
          htmlContent: m.html,
          // Brevo's papers name the first header in two ways. The last one comes back in every report about this email.
          headers: { 'Idempotency-Key': m.idempotencyKey, IdempotencyKey: m.idempotencyKey, 'X-Mailin-custom': m.idempotencyKey, ...(live ? {} : { 'X-Sib-Sandbox': 'drop' }) },
          tags: [m.kind],
        }),
        // A redirect counts as a refusal: the key must not travel elsewhere.
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      return { ok: false, permanent: false, code: 'provider_unreachable' }
    }
    if (res.ok) {
      const body = await res.json<{ messageId?: unknown }>().catch(() => null)
      return { ok: true, providerMessageId: typeof body?.messageId === 'string' ? body.messageId : '' }
    }
    await res.body?.cancel()
    if (res.status === 429) return { ok: false, permanent: false, code: 'provider_busy' }
    if (res.status >= 500) return { ok: false, permanent: false, code: 'provider_error' }
    // 401 and 403: key or address restriction. 402: no credits. 400: sender not verified or wrong data.
    const code = { 401: 'provider_key_refused', 402: 'provider_no_credit', 403: 'provider_key_refused' }[res.status] ?? 'provider_refused'
    return { ok: false, permanent: true, code }
  }
}
