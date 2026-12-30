import type { Language } from '../../shared/constants'
import { normalizeEmail } from '../../shared/domain/phone'
import { SYSTEM_EMAILS, type SystemEmailKind } from '../../shared/system-emails'
import type { Env } from '../env'
import { newId } from '../lib/crypto'
import { limitsOf } from '../lib/limits'
import { log } from '../lib/log'
import { hit } from '../lib/rate-limit'
import { BrevoTransport } from './brevo-transport'
import { MockEmailTransport } from './mock-transport'
import type { EmailTransport } from './transport'

const HOUR = 3600
const DAY = 24 * HOUR

/** Null when nothing can be sent. An incomplete Brevo setup never falls back to something else. */
export function emailTransport(env: Env): EmailTransport | null {
  if (env.EMAIL_PROVIDER === 'brevo') {
    const email = normalizeEmail(env.EMAIL_SENDER_ADDRESS ?? '')
    if (!env.BREVO_API_KEY || !email) return null
    return new BrevoTransport({ apiKey: env.BREVO_API_KEY, sender: { email, name: env.EMAIL_SENDER_NAME || 'REVINZO' }, live: env.EMAIL_LIVE === 'true' })
  }
  // The simulated mailbox holds working links, so it does not exist in production.
  return env.APP_ENV === 'production' ? null : new MockEmailTransport(env.DB)
}

/** Outside production the data is invented, so an address may belong to a stranger. */
function recipientAllowed(env: Env, transport: EmailTransport, to: string): boolean {
  if (env.APP_ENV === 'production' || transport.mode !== 'live') return true
  return (env.EMAIL_ALLOWED_RECIPIENTS ?? '').split(',').some((a) => normalizeEmail(a) === to)
}

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/** Businesses choose their own name. In an email it must not turn into a link to somewhere else. */
const plainName = (s: string) => s.replace(/https?:\/*|www\./gi, '').replace(/\.(?=\S)/g, '. ').slice(0, 80)

export function renderSystemEmail(origin: string, kind: SystemEmailKind, language: Language, vars: Record<string, string>) {
  const { subject, body } = SYSTEM_EMAILS[kind][language]
  // One pass, so a business name that looks like a placeholder is not filled in again.
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, key: string) => (key === 'business' ? plainName(vars[key] ?? '') : (vars[key] ?? '')))
  const text = `${fill(body)}\n\nREVINZO by PT-GROUP`
  const html = escape(text)
    .split('\n\n')
    .map((p) => `<p>${p.replace(/https?:\/\/\S+/g, (url) => (url.startsWith(`${origin}/`) ? `<a href="${url}">${url}</a>` : url)).replaceAll('\n', '<br>')}</p>`)
    .join('')
  return { subject: fill(subject).replace(/[\r\n]+/g, ' '), text, html: `<!doctype html><html lang="${language}"><body style="font-family:sans-serif;line-height:1.5;color:#1b1f23">${html}</body></html>` }
}

export interface SystemEmailRequest {
  kind: SystemEmailKind
  to: string
  language: Language
  vars?: Record<string, string>
}

/**
 * Sends one email and never throws: the caller must not behave differently, or the answer could show whether an account exists.
 * Account emails and consent confirmations have separate daily limits, so one cannot use up the other.
 */
export async function sendSystemEmail(env: Env, m: SystemEmailRequest): Promise<boolean> {
  const stream = m.kind === 'consent_confirm' ? 'consent' : 'account'
  try {
    const transport = emailTransport(env)
    if (!transport) return report(m.kind, 'email_not_configured')
    if (!recipientAllowed(env, transport, m.to)) return report(m.kind, 'recipient_not_allowed')
    // Warnings to the owner of an account always go out. Otherwise someone could use up the limit first and stay unnoticed.
    const warning = m.kind === 'password_changed' || m.kind === 'two_step_off' || m.kind === 'account_deleted'
    if (stream === 'account' && !warning && (await hit(env, 'email-address', m.to, HOUR)).count > 6) return report(m.kind, 'address_limit')
    if ((await hit(env, `email-day-${stream}`, 'all', DAY)).count > limitsOf(env).emailsPerDay[stream] && !warning) return report(m.kind, 'daily_limit')
    const email = { kind: m.kind, to: m.to, idempotencyKey: newId(), ...renderSystemEmail(env.PUBLIC_ORIGIN, m.kind, m.language, m.vars ?? {}) }
    let result = await transport.send(email)
    // Safe to repeat at once: the provider recognises the key.
    if (!result.ok && !result.permanent) result = await transport.send(email)
    return result.ok || report(m.kind, result.code)
  } catch (error) {
    return report(m.kind, 'email_failed', String(error))
  }
}

function report(kind: string, code: string, error?: string): false {
  log('error', 'system_email_not_sent', { kind, code, ...(error ? { error } : {}) })
  return false
}
