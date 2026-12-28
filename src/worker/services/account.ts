import type { Env } from '../env'
import { ApiError } from '../lib/errors'
import { verifyPassword } from '../lib/crypto'
import { matchTotp, openSecret, recoveryHash } from '../lib/totp'

export interface AccountRow {
  id: string
  password_hash: string
  totp_secret: string | null
  totp_enabled_at: string | null
  totp_last_step: number
}
export const ACCOUNT_COLUMNS = 'id, password_hash, totp_secret, totp_enabled_at, totp_last_step'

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
