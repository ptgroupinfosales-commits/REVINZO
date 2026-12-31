import { normalizeEmail } from '../../shared/domain/phone'
import { DAY_MS } from '../../shared/constants'
import type { EmailStatus } from '../../shared/system-emails'
import type { Env } from '../env'
import { hmac } from '../lib/crypto'

/** A mailbox can work again later. After this many days one more try is allowed, so nobody is locked out for good. */
export const BOUNCE_DAYS = 30
export const EMAIL_LOG_DAYS = 30

export const emailHash = (env: Env, address: string) => hmac(env.APP_SECRET, 'system-email', address)

/** Reports arrive late and in any order, so a status only ever moves up. `failed` can be a lost answer: an email that arrived after all counts. */
const RANK: Record<EmailStatus, number> = { sending: 0, accepted: 1, delayed: 2, failed: 3, delivered: 4, blocked: 5, bounced: 6, complained: 7 }
const rankSql = `CASE status ${Object.entries(RANK).map(([s, n]) => `WHEN '${s}' THEN ${n}`).join(' ')} END`

export const startStatement = (env: Env, e: { id: string; kind: string; mode: string; hash: string }) => {
  const at = new Date().toISOString()
  return env.DB.prepare(`INSERT INTO system_emails (id, kind, mode, address_hash, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'sending', ?5, ?5)`).bind(e.id, e.kind, e.mode, e.hash, at)
}
/** A report can be faster than the answer to our own request. Then it wins. */
export const finishStatement = (env: Env, id: string, r: { ok: true; providerMessageId: string } | { ok: false; code: string }) =>
  env.DB.prepare(`UPDATE system_emails SET provider_message_id = ?2, status = CASE WHEN status = 'sending' THEN ?3 ELSE status END, code = COALESCE(code, ?4), updated_at = ?5 WHERE id = ?1`).bind(
    id, r.ok ? r.providerMessageId || null : null, r.ok ? 'accepted' : 'failed', r.ok ? null : r.code, new Date().toISOString(),
  )

/** A complaint stops confirmations of offers only: whoever asks for a new password still gets the link. */
export async function blockedReason(env: Env, hash: string, stream: 'account' | 'consent'): Promise<'address_bounced' | 'address_complained' | null> {
  const row = await env.DB.prepare('SELECT reason, created_at FROM email_blocks WHERE address_hash = ?').bind(hash).first<{ reason: string; created_at: string }>()
  if (!row) return null
  if (row.reason === 'complained') return stream === 'consent' ? 'address_complained' : null
  return row.created_at > new Date(Date.now() - BOUNCE_DAYS * DAY_MS).toISOString() ? 'address_bounced' : null
}

/** Names in the reports of Brevo. Everything else, such as opening an email, is not asked for and ignored. */
const EVENTS: Record<string, EmailStatus> = {
  delivered: 'delivered',
  deferred: 'delayed',
  soft_bounce: 'delayed',
  hard_bounce: 'bounced',
  invalid_email: 'bounced',
  blocked: 'blocked',
  error: 'failed',
  spam: 'complained',
  complaint: 'complained',
}

/** Changes something only for an email that we sent live to exactly this address. */
export async function applyReport(env: Env, report: unknown): Promise<boolean> {
  if (!report || typeof report !== 'object') return false
  const r = report as Record<string, unknown>
  const text = (key: string) => (typeof r[key] === 'string' ? r[key].slice(0, 300) : '')
  const event = text('event')
  const status = Object.hasOwn(EVENTS, event) ? EVENTS[event]! : null
  const address = normalizeEmail(text('email'))
  if (!status || !address || (!text('message-id') && !text('X-Mailin-custom'))) return false
  const at = new Date().toISOString()
  const hash = await emailHash(env, address)
  const statements = [
    env.DB.prepare(
      `UPDATE system_emails SET status = ?1, code = ?2, updated_at = ?3
       WHERE id = COALESCE((SELECT id FROM system_emails WHERE id = ?4), (SELECT id FROM system_emails WHERE provider_message_id = ?5 LIMIT 1)) AND address_hash = ?6 AND mode = 'live' AND ${rankSql} < ?7`,
    ).bind(status, event, at, text('X-Mailin-custom'), text('message-id'), hash, RANK[status]),
  ]
  // Only when the line above changed something: an old report that comes again must not undo what an administrator lifted.
  if (status === 'bounced' || status === 'complained') {
    statements.push(
      env.DB.prepare(`INSERT INTO email_blocks (address_hash, reason, created_at) SELECT ?1, ?2, ?3 WHERE changes() = 1 ON CONFLICT DO UPDATE SET reason = excluded.reason, created_at = excluded.created_at`).bind(hash, status, at),
    )
  }
  const [changed] = await env.DB.batch(statements)
  return changed!.meta.changes === 1
}

export const forgetEmailStatements = (env: Env, hash: string) => [env.DB.prepare('DELETE FROM system_emails WHERE address_hash = ?').bind(hash)]
export const cleanEmailStatements = (env: Env, now: Date) => [
  env.DB.prepare('DELETE FROM system_emails WHERE created_at < ?').bind(new Date(now.getTime() - EMAIL_LOG_DAYS * DAY_MS).toISOString()),
  env.DB.prepare(`DELETE FROM email_blocks WHERE reason = 'bounced' AND created_at < ?`).bind(new Date(now.getTime() - BOUNCE_DAYS * DAY_MS).toISOString()),
]
