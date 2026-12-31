import { normalizeEmail } from '../../shared/domain/phone'
import type { EmailCheck } from '../../shared/system-emails'
import type { Env } from '../env'
import { hmac, newId } from '../lib/crypto'
import { BrevoTransport, type Fetcher } from './brevo-transport'

const API = 'https://api.brevo.com/v3'
/** What we want to hear about. Not opening or clicking: nobody is watched. */
const EVENTS = ['delivered', 'deferred', 'softBounce', 'hardBounce', 'invalid', 'blocked', 'spam']
export const WEBHOOK_HEADER = 'x-revinzo-webhook'
export const WEBHOOK_PATH = '/api/webhooks/brevo'
/** Comes from the application secret, so there is no other secret to keep. */
export const webhookToken = (env: Env) => hmac(env.APP_SECRET, 'brevo-webhook', env.PUBLIC_ORIGIN)

interface Webhook { id: number; url: string; headers?: { key?: string; value?: string }[] }
type Answer<T> = { status: number; body: T | null }

/** Answers with states only. What Brevo says about the account, such as names and addresses, stays here. */
export class BrevoAccount {
  constructor(private readonly env: Env, private readonly fetcher: Fetcher = (url, init) => fetch(url, init)) {}

  private async call<T>(method: string, path: string, body?: object): Promise<Answer<T>> {
    try {
      const res = await this.fetcher(`${API}${path}`, {
        method,
        headers: { 'api-key': this.env.BREVO_API_KEY!, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body && JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      })
      return { status: res.status, body: (await res.json().catch(() => null)) as T | null }
    } catch {
      return { status: 0, body: null }
    }
  }

  private readonly address = () => normalizeEmail(this.env.EMAIL_SENDER_ADDRESS ?? '')
  private readonly url = () => `${this.env.PUBLIC_ORIGIN}${WEBHOOK_PATH}`
  private async webhook(): Promise<{ state: 'ok' | 'missing' | 'outdated' | 'unknown'; id?: number }> {
    const { status, body } = await this.call<{ webhooks?: Webhook[] }>('GET', '/webhooks?type=transactional')
    // Brevo answers 404 when there is none.
    if (status !== 200 && status !== 404) return { state: 'unknown' }
    const mine = body?.webhooks?.find((w) => w.url === this.url())
    if (!mine) return { state: 'missing' }
    const token = await webhookToken(this.env)
    // Brevo may keep the header to itself. Then the address has to be enough.
    const known = !mine.headers?.length || mine.headers.some((h) => h.key?.toLowerCase() === WEBHOOK_HEADER && h.value === token)
    return { state: known ? 'ok' : 'outdated', id: mine.id }
  }

  /** Reads the account and sends one request that Brevo checks and throws away. Reaches nobody. */
  async check(): Promise<EmailCheck[]> {
    const { BREVO_API_KEY: apiKey } = this.env
    const sender = this.address()
    const checks: EmailCheck[] = [
      { key: 'key', state: apiKey ? 'ok' : 'missing' },
      { key: 'sender_set', state: sender ? 'ok' : 'missing' },
    ]
    if (!apiKey) return checks
    const account = await this.call<{ relay?: { enabled?: boolean }; plan?: { type?: string; credits?: number }[] }>('GET', '/account')
    if (account.status !== 200) {
      checks[0] = { key: 'key', state: account.status === 401 || account.status === 403 ? 'refused' : 'unknown' }
      return checks
    }
    checks.push({ key: 'account', state: account.body?.relay?.enabled === true ? 'ok' : 'missing' })
    if (sender) {
      const [senders, domains, trial] = await Promise.all([
        this.call<{ senders?: { email: string; active: boolean }[] }>('GET', '/senders'),
        this.call<{ domains?: { domain_name: string; authenticated: boolean }[] }>('GET', '/senders/domains'),
        new BrevoTransport({ apiKey, sender: { email: sender, name: this.env.EMAIL_SENDER_NAME || 'REVINZO' }, live: false }, this.fetcher).send({
          kind: 'check', to: sender, subject: 'REVINZO', text: 'REVINZO', html: '<p>REVINZO</p>', idempotencyKey: newId(),
        }),
      ])
      const authenticated = domains.body?.domains?.some((d) => d.authenticated && d.domain_name.toLowerCase() === sender.split('@')[1]) ?? false
      const known = authenticated || (senders.body?.senders?.some((s) => s.active && s.email.toLowerCase() === sender) ?? false)
      checks.push(
        { key: 'domain', state: domains.status !== 200 ? 'unknown' : authenticated ? 'ok' : 'missing' },
        { key: 'sender', state: known ? 'ok' : senders.status !== 200 ? 'unknown' : 'missing' },
        { key: 'request', state: trial.ok ? 'ok' : 'refused' },
      )
    }
    checks.push({ key: 'webhook', state: (await this.webhook()).state })
    return checks
  }

  /** Asks Brevo to report what happened to each email. Can be repeated: there is one per address of REVINZO. */
  async connect(): Promise<boolean> {
    if (!this.env.BREVO_API_KEY) return false
    const { state, id } = await this.webhook()
    if (state === 'unknown') return false
    const body = { url: this.url(), description: 'REVINZO', events: EVENTS, headers: [{ key: WEBHOOK_HEADER, value: await webhookToken(this.env) }] }
    const { status } = id === undefined ? await this.call('POST', '/webhooks', { ...body, type: 'transactional' }) : await this.call('PUT', `/webhooks/${id}`, body)
    return status >= 200 && status < 300
  }
}
