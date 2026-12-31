import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { secureHeaders } from 'hono/secure-headers'
import { routePath } from 'hono/route'
import { z } from 'zod'
import { readMailbox } from './email/mock-transport'
import { emailTransport } from './email/system-email'
import type { AppContext } from './env'
import { requireSameOrigin, requireTenant, requireUser } from './lib/auth'
import { ApiError, notFound } from './lib/errors'
import { log } from './lib/log'
import { limitByIp } from './lib/rate-limit'
import { openTestAccess, requireTestAccess } from './lib/test-access'
import { readBody } from './lib/util'
import { auth } from './routes/auth'
import { business } from './routes/business'
import { campaigns } from './routes/campaigns'
import { care } from './routes/care'
import { customers } from './routes/customers'
import { growth } from './routes/growth'
import { lab } from './routes/lab'
import { loyalty } from './routes/loyalty'
import { platform } from './routes/platform'
import { publicRoutes } from './routes/public'
import { reseller } from './routes/reseller'
import { qr } from './routes/qr'
import { reports } from './routes/reports'
import { sync } from './routes/sync'
import { webhooks } from './routes/webhooks'
import { limitError } from './services/plans'

const tooLarge = () => {
  throw new ApiError(413, 'body_too_large')
}

export const app = new Hono<AppContext>().basePath('/api')

app.use(
  secureHeaders({
    contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    referrerPolicy: 'no-referrer',
    xFrameOptions: 'DENY',
  }),
)
app.use(async (c, next) => {
  // Refuse to run with a missing or guessable signing key instead of producing forgeable links.
  if (!c.env.APP_SECRET || c.env.APP_SECRET.length < 32 || c.env.APP_SECRET.startsWith('replace-with')) {
    log('error', 'app_secret_missing')
    throw new ApiError(503, 'not_configured')
  }
  await next()
  c.header('Cache-Control', 'no-store')
})
const small = bodyLimit({ maxSize: 100 * 1024, onError: tooLarge })
const large = bodyLimit({ maxSize: 4 * 1024 * 1024, onError: tooLarge })
app.use((c, next) => (c.req.path === '/api/customers/imports' ? large(c, next) : small(c, next)))

app.get('/health', async (c) => {
  await c.env.DB.prepare('SELECT 1 FROM platform_state').first()
  return c.json({ ok: true, environment: c.env.APP_ENV })
})

app.post('/test-access', requireSameOrigin, async (c) => {
  await limitByIp(c, 'test-access', 10, 900)
  await openTestAccess(c, (await readBody(c, z.object({ code: z.string().max(200) }))).code)
  return c.json({ ok: true })
})
app.route('/webhooks', webhooks)
app.use(requireTestAccess)

/** What the sign-in pages need to say about email. */
app.get('/config', (c) => {
  const mode = emailTransport(c.env)?.mode ?? 'off'
  return c.json({ email: mode, mailbox: isOwnComputer(c) && mode === 'simulated', ownMail: c.env.APP_ENV !== 'production' && mode === 'simulated', signup: c.env.SIGNUP_ENABLED === 'true' })
})

/** The simulated mailbox holds working links, so without signing in it opens only on the developer's own computer. */
const isOwnComputer = (c: Context<AppContext>) => c.env.APP_ENV === 'local' && ['localhost', '127.0.0.1'].includes(new URL(c.req.url).hostname)
app.get('/dev/mailbox', async (c) => {
  if (!isOwnComputer(c)) throw notFound()
  return c.json({ emails: await readMailbox(c.env) })
})

// Mounted before the session middleware. Its write routes check Origin themselves, except one-click unsubscribe.
app.route('/public', publicRoutes)

app.use(requireSameOrigin)
app.route('/auth', auth)

app.use(requireUser)
app.route('/platform', platform)
app.route('/reseller', reseller)

// Everything below belongs to one business: requireTenant decides which, from the session.
app.use(requireTenant)
app.route('/business', business)
app.route('/customers', customers)
app.route('/growth', growth)
app.route('/campaigns', campaigns)
app.route('/care', care)
app.route('/qr', qr)
app.route('/loyalty', loyalty)
app.route('/lab', lab)
app.route('/reports', reports)
app.route('/sync', sync)

app.notFound((c) => c.json({ error: { code: 'not_found' } }, 404))
app.onError((thrown, c) => {
  const error = limitError(thrown) ?? thrown
  if (error instanceof ApiError) {
    return c.json({ error: { code: error.code, details: error.details } }, error.status)
  }
  log('error', 'unhandled_error', { path: routePath(c), method: c.req.method, error: String(error) })
  return c.json({ error: { code: 'internal_error' } }, 500)
})
