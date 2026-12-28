import type { Context } from 'hono'
import type { AppContext, Env } from '../env'
import { hmac } from './crypto'
import { ApiError } from './errors'

/** Local development has no Cloudflare edge, so every request shares one address. */
const LOCAL_FACTOR = 100

/** Fixed window, counted atomically in D1. Keys are hashed: no IP address or email is stored. */
export async function hit(env: Env, bucket: string, subject: string, windowSeconds: number): Promise<{ count: number; retryAfter: number }> {
  const t = Math.floor(Date.now() / 1000)
  const key = `${bucket}:${(await hmac(env.APP_SECRET, 'rate-limit', subject)).slice(0, 32)}`
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, count, resets_at) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN resets_at <= ?3 THEN 1 ELSE count + 1 END,
       resets_at = CASE WHEN resets_at <= ?3 THEN ?2 ELSE resets_at END
     RETURNING count, resets_at`,
  )
    .bind(key, t + windowSeconds, t)
    .first<{ count: number; resets_at: number }>()
  return { count: row!.count, retryAfter: Math.max(1, row!.resets_at - t) }
}

export async function rateLimit(c: Context<AppContext>, bucket: string, subject: string, max: number, windowSeconds: number): Promise<void> {
  const { count, retryAfter } = await hit(c.env, bucket, subject, windowSeconds)
  if (count > max) {
    c.header('Retry-After', String(retryAfter))
    throw new ApiError(429, 'rate_limited')
  }
}

export const clientIp = (c: Context<AppContext>): string => c.req.header('cf-connecting-ip') ?? 'unknown'

export const limitByIp = (c: Context<AppContext>, bucket: string, max: number, windowSeconds: number) =>
  rateLimit(c, bucket, clientIp(c), c.env.APP_ENV === 'local' ? max * LOCAL_FACTOR : max, windowSeconds)
