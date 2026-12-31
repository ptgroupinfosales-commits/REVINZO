import type { Language } from '../../shared/constants'
import { sendSystemEmail } from '../email/system-email'
import type { Env } from '../env'
import { randomToken, sha256, verifyPassword } from '../lib/crypto'
import { ApiError } from '../lib/errors'
import { matchTotp, openSecret, recoveryHash } from '../lib/totp'

export interface AccountRow {
  id: string
  email: string
  language: Language
  is_platform_admin: number
  password_hash: string
  totp_secret: string | null
  totp_enabled_at: string | null
  totp_last_step: number
}
export const ACCOUNT_COLUMNS = 'id, email, language, is_platform_admin, password_hash, totp_secret, totp_enabled_at, totp_last_step'

/** Uses up a code from the app or a recovery code. The conditions in SQL make each work once, also when sent twice at once. */
export async function spendCode(env: Env, account: AccountRow, code: string): Promise<boolean> {
  if (/^\d{6}$/.test(code)) {
    const step = await matchTotp(await openSecret(env.APP_SECRET, account.id, account.totp_secret!), code, account.totp_last_step, Date.now())
    if (step === null) return false
    const r = await env.DB.prepare('UPDATE users SET totp_last_step = ?1 WHERE id = ?2 AND totp_last_step < ?1').bind(step, account.id).run()
    return r.meta.changes === 1
  }
  const r = await env.DB.prepare('DELETE FROM recovery_codes WHERE user_id = ? AND code_hash = ?').bind(account.id, await recoveryHash(code)).run()
  return r.meta.changes === 1
}

/** The one place that decides whether someone is who they say. Every way to sign in goes through it. */
export async function proveIdentity(env: Env, account: AccountRow | null, password: string, code: string | undefined): Promise<AccountRow> {
  if (!(await verifyPassword(password, account?.password_hash ?? null)) || !account) throw new ApiError(401, 'invalid_credentials')
  if (account.totp_enabled_at) {
    if (!code) throw new ApiError(401, 'code_required')
    if (!(await spendCode(env, account, code.replace(/\s/g, '')))) throw new ApiError(401, 'code_invalid')
  }
  return account
}

/** For someone who is already signed in and does something that cannot be undone. 403, so the app does not sign them out. */
export async function reauthenticate(env: Env, userId: string, body: { password: string; code?: string }): Promise<void> {
  const account = await env.DB.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM users WHERE id = ?`).bind(userId).first<AccountRow>()
  try {
    await proveIdentity(env, account, body.password, body.code)
  } catch (error) {
    if (error instanceof ApiError) throw new ApiError(403, error.code)
    throw error
  }
}

// --- Links sent by email ---

const MINUTE = 60_000
const HOUR = 60 * MINUTE
export const RECOVERY_WAIT_MS = 72 * HOUR
const TOKENS = {
  verify_email: { path: 'verify-email', waitMs: 0, lifeMs: 24 * HOUR },
  reset_password: { path: 'reset-password', waitMs: 0, lifeMs: 30 * MINUTE },
  recover_two_step: { path: 'recover', waitMs: RECOVERY_WAIT_MS, lifeMs: 7 * 24 * HOUR },
} as const
export type TokenPurpose = keyof typeof TOKENS

/** One link per person and purpose: a new one replaces the old one. Only the hash is stored. */
export async function createLink(env: Env, userId: string, purpose: TokenPurpose): Promise<{ link: string; validFrom: Date }> {
  const { path, waitMs, lifeMs } = TOKENS[purpose]
  const token = randomToken()
  const now = Date.now()
  const validFrom = new Date(now + waitMs)
  await env.DB.prepare(
    `INSERT INTO auth_tokens (token_hash, user_id, purpose, created_at, valid_from, expires_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, purpose) DO UPDATE SET token_hash = excluded.token_hash, created_at = excluded.created_at, valid_from = excluded.valid_from, expires_at = excluded.expires_at`,
  )
    .bind(await sha256(token), userId, purpose, new Date(now).toISOString(), validFrom.toISOString(), new Date(now + waitMs + lifeMs).toISOString())
    .run()
  return { link: `${env.PUBLIC_ORIGIN}/${path}/${token}`, validFrom }
}

export async function findLink(env: Env, token: string, purpose: TokenPurpose): Promise<{ hash: string; account: AccountRow; validFrom: string }> {
  const hash = await sha256(token)
  const row = await env.DB.prepare(
    `SELECT t.valid_from, ${ACCOUNT_COLUMNS.split(', ').map((c) => `u.${c}`).join(', ')} FROM auth_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND t.purpose = ? AND t.expires_at > ?`,
  )
    .bind(hash, purpose, new Date().toISOString())
    .first<AccountRow & { valid_from: string }>()
  if (!row) throw new ApiError(404, 'link_invalid')
  return { hash, account: row, validFrom: row.valid_from }
}

export async function sendVerification(env: Env, user: { id: string; email: string; language: Language }): Promise<boolean> {
  const { link } = await createLink(env, user.id, 'verify_email')
  return sendSystemEmail(env, { kind: 'verify_email', to: user.email, language: user.language, vars: { link } })
}
/** Tells the owner of the account about a change they may not have made. */
export const sendNotice = (env: Env, kind: 'password_changed' | 'two_step_off', user: { email: string; language: Language }): Promise<boolean> =>
  sendSystemEmail(env, { kind, to: user.email, language: user.language, vars: { link: `${env.PUBLIC_ORIGIN}/forgot-password` } })
