import type { Env } from '../env'

/** Brevo's free plan sends 300 emails per day. Raise this together with the Brevo plan. */
const EMAILS = { account: 150, consent: 120 }

/**
 * What one run may do. Cloudflare Free allows 10 ms of processor time per run and 100,000 written database rows per day
 * for the whole account; both were measured, see docs/CLOUDFLARE_LIMITS.md. Unfinished work continues in the next minute.
 */
const LIMITS = {
  free: { queries: 300, businesses: 10, messages: 20, batch: 10, manual: 10, messagesPerDay: 2000, customers: 150, erase: 10, careEveryMs: 15 * 60_000, rebookEveryMs: 6 * 3_600_000 - 5 * 60_000, emailsPerDay: EMAILS },
  paid: { queries: 600, businesses: 500, messages: 1000, batch: 30, manual: 100, messagesPerDay: 1_000_000, customers: 2000, erase: 25, careEveryMs: 5 * 60_000, rebookEveryMs: 55 * 60_000, emailsPerDay: EMAILS },
}

export type Limits = (typeof LIMITS)['free']
/** Anything else than "paid" gets the careful limits. */
export const limitsOf = (env: Env): Limits => (env.WORKER_PLAN === 'paid' ? LIMITS.paid : LIMITS.free)

export async function messagesLeftToday(env: Env, now: Date): Promise<number> {
  const row = await env.DB.prepare('SELECT message_day AS day, message_count AS count FROM platform_state WHERE id = 1').first<{ day: string | null; count: number }>()
  return Math.max(0, limitsOf(env).messagesPerDay - (row?.day === now.toISOString().slice(0, 10) ? row.count : 0))
}

export async function countMessages(env: Env, now: Date, n: number): Promise<void> {
  await env.DB.prepare('UPDATE platform_state SET message_count = CASE WHEN message_day = ?1 THEN message_count ELSE 0 END + ?2, message_day = ?1 WHERE id = 1').bind(now.toISOString().slice(0, 10), n).run()
}
