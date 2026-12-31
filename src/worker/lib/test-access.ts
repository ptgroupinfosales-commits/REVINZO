import type { Context, MiddlewareHandler } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { AppContext } from '../env'
import { hmac, safeEqual } from './crypto'
import { ApiError } from './errors'

const COOKIE = '__Host-revinzo_test'
const DAYS = 30
const MIN_LENGTH = 16

/** Depends on the code, so a new code ends every earlier access. */
const passFor = (c: Context<AppContext>) => hmac(c.env.APP_SECRET, 'test-access', c.env.TEST_ACCESS_CODE!)

function required(c: Context<AppContext>): boolean {
  if (c.env.APP_ENV !== 'test') return false
  // TEST without a code would be open to everyone.
  if ((c.env.TEST_ACCESS_CODE ?? '').length < MIN_LENGTH) throw new ApiError(503, 'not_configured')
  return true
}

/** Keeps everyone but the testers out of TEST, public pages included. On top of signing in, not instead of it. */
export const requireTestAccess: MiddlewareHandler<AppContext> = async (c, next) => {
  if (required(c) && !safeEqual(getCookie(c, COOKIE) ?? '', await passFor(c))) throw new ApiError(403, 'test_access_required')
  await next()
}

export async function openTestAccess(c: Context<AppContext>, code: string): Promise<void> {
  if (!required(c)) return
  if (!safeEqual(await hmac(c.env.APP_SECRET, 'test-access', code.trim()), await passFor(c))) throw new ApiError(403, 'test_code_wrong')
  setCookie(c, COOKIE, await passFor(c), { path: '/', httpOnly: true, secure: true, sameSite: 'Lax', maxAge: DAYS * 86_400 })
}
