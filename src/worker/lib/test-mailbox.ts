import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { emailTransport } from '../email/system-email'
import type { AppContext, Env } from '../env'
import { readToken, signToken } from './crypto'
import { notFound } from './errors'

/**
 * Lets testers finish what needs an email while emails are only simulated: signing up, and confirming the address after an invitation.
 * It shows a person nothing but their own links for those two steps. Never a link to a new password or a recovery: those would open
 * the account of someone else. Neither exists in production, where the simulated transport is refused as well.
 */
const HOUR_SECONDS = 3600

const available = (env: Env): boolean => env.APP_ENV !== 'production' && emailTransport(env)?.mode === 'simulated'

const cookieName = (c: Context<AppContext>) => (c.env.APP_ENV === 'local' ? 'revinzo_signup_mail' : '__Host-revinzo_signup_mail')
const encode = (s: string) => btoa(s).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_')
const decode = (s: string) => atob(s.replaceAll('-', '+').replaceAll('_', '/'))

/** Remembers in this browser which address it just signed up with. Set whether or not the address already has an account. */
export async function rememberSignup(c: Context<AppContext>, email: string): Promise<void> {
  if (!available(c.env)) return
  const token = await signToken(c.env.APP_SECRET, 'signup-mail', [encode(email), String(Date.now())])
  setCookie(c, cookieName(c), token, { path: '/', httpOnly: true, sameSite: 'Strict', secure: c.env.APP_ENV !== 'local', maxAge: HOUR_SECONDS })
}

const mails = async (env: Env, kind: 'signup' | 'verify_email', email: string, since: string) =>
  (
    await env.DB.prepare('SELECT id, kind, recipient, subject, body, created_at AS createdAt FROM mock_emails WHERE recipient = ? AND kind = ? AND created_at >= ? ORDER BY created_at DESC, rowid DESC LIMIT 5')
      .bind(email, kind, since)
      .all()
  ).results

/** Only messages from the sign-up of this browser on, not those someone else asked for earlier. */
export async function signupMails(c: Context<AppContext>) {
  if (!available(c.env)) throw notFound()
  const parts = await readToken(c.env.APP_SECRET, 'signup-mail', getCookie(c, cookieName(c)) ?? '')
  const at = Number(parts?.[1])
  if (!parts || !(Date.now() - at < HOUR_SECONDS * 1000)) return []
  return mails(c.env, 'signup', decode(parts[0]!), new Date(at).toISOString())
}

/** For someone who is signed in: the links to confirm their own address. */
export async function ownVerifyMails(c: Context<AppContext>) {
  if (!available(c.env)) throw notFound()
  return mails(c.env, 'verify_email', c.get('user').email, new Date(Date.now() - 24 * HOUR_SECONDS * 1000).toISOString())
}
