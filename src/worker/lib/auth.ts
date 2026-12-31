import type { Context, MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { Role } from '../../shared/constants'
import { resolveModules, type ModuleKey } from '../../shared/modules'
import { can, type Permission } from '../../shared/permissions'
import { parseSettings } from '../../shared/settings'
import type { AppContext, Env, Tenant } from '../env'
import { subscriptionStatement, toSubscription } from '../services/plans'
import { randomToken, safeEqual, sha256 } from './crypto'
import { ApiError } from './errors'

const ABSOLUTE_DAYS = 30
export const IDLE_DAYS = 7
export const DAY = 86_400_000
/** Administrators sign in again after this, whatever they did meanwhile. */
const ADMIN_HOURS = 12
/** Addresses that belong to nobody. The demo accounts use them, with a password that is public. */
const DEMO_ADDRESS = /@(.+\.)?(example\.(com|net|org)|example|test|invalid|localhost)$/
/** Such an account never gets the rights of an administrator on a hosted environment, whatever the database says. */
export const mayBeAdmin = (env: Env, email: string): boolean => env.APP_ENV === 'local' || !DEMO_ADDRESS.test(email)

const isLocal = (c: Context<AppContext>) => c.env.APP_ENV === 'local'
/** The __Host- prefix stops sibling subdomains from planting a cookie; it needs HTTPS. */
const cookieName = (c: Context<AppContext>) => (isLocal(c) ? 'revinzo_session' : '__Host-revinzo_session')

export async function startSession(
  c: Context<AppContext>,
  userId: string,
  tenantId: string | null,
): Promise<string> {
  const token = randomToken()
  const csrf = randomToken()
  const t = Date.now()
  const iso = new Date(t).toISOString()
  await c.env.DB.prepare(
    `INSERT INTO sessions (token_hash, user_id, tenant_id, csrf_token, created_at, last_seen_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(await sha256(token), userId, tenantId, csrf, iso, iso, new Date(t + ABSOLUTE_DAYS * DAY).toISOString())
    .run()
  setCookie(c, cookieName(c), token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: !isLocal(c),
    maxAge: ABSOLUTE_DAYS * 86400,
  })
  return csrf
}

export async function endSession(c: Context<AppContext>): Promise<void> {
  await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(c.get('tokenHash')).run()
  deleteCookie(c, cookieName(c), { path: '/', secure: !isLocal(c) })
}

/** Browsers always send Origin on cross-origin writes, so a mismatch or absence is refused. */
export const requireSameOrigin: MiddlewareHandler<AppContext> = async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    if (c.req.header('origin') !== new URL(c.req.url).origin) throw new ApiError(403, 'bad_origin')
  }
  await next()
}

interface SessionRow {
  user_id: string
  tenant_id: string | null
  csrf_token: string
  last_seen_at: string
  email: string
  name: string
  language: AppContext['Variables']['user']['language']
  is_platform_admin: number
  two_step: number
  email_verified: number
}

export const requireUser: MiddlewareHandler<AppContext> = async (c, next) => {
  const token = getCookie(c, cookieName(c))
  if (!token) throw new ApiError(401, 'not_signed_in')
  const tokenHash = await sha256(token)
  const t = Date.now()
  const row = await c.env.DB.prepare(
    `SELECT s.user_id, s.tenant_id, s.csrf_token, s.last_seen_at, u.email, u.name, u.language, u.is_platform_admin, u.totp_enabled_at IS NOT NULL AS two_step, u.email_verified_at IS NOT NULL AS email_verified
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND s.last_seen_at > ? AND (u.is_platform_admin = 0 OR s.created_at > ?)`,
  )
    .bind(tokenHash, new Date(t).toISOString(), new Date(t - IDLE_DAYS * DAY).toISOString(), new Date(t - ADMIN_HOURS * 3_600_000).toISOString())
    .first<SessionRow>()
  if (!row) throw new ApiError(401, 'not_signed_in')

  if (!['GET', 'HEAD'].includes(c.req.method) && !safeEqual(c.req.header('x-csrf-token') ?? '', row.csrf_token)) {
    throw new ApiError(403, 'bad_csrf_token')
  }
  // Written at most hourly to keep D1 writes cheap.
  if (t - Date.parse(row.last_seen_at) > 3_600_000) {
    await c.env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?')
      .bind(new Date(t).toISOString(), tokenHash)
      .run()
  }
  c.set('tokenHash', tokenHash)
  c.set('csrfToken', row.csrf_token)
  c.set('user', {
    id: row.user_id,
    email: row.email,
    name: row.name,
    language: row.language,
    isPlatformAdmin: row.is_platform_admin === 1 && mayBeAdmin(c.env, row.email),
    twoStep: row.two_step === 1,
    emailVerified: row.email_verified === 1,
  })
  await next()
}

interface TenantRow {
  id: string
  name: string
  business_type: Tenant['businessType']
  country: Tenant['country']
  timezone: string
  default_language: Tenant['defaultLanguage']
  status: Tenant['status']
  onboarded_at: string | null
  sending_paused: number
  sync_mode: Tenant['syncMode']
  settings: string
}

export const toTenant = (r: TenantRow): Tenant => ({
  id: r.id,
  name: r.name,
  businessType: r.business_type,
  country: r.country,
  timezone: r.timezone,
  defaultLanguage: r.default_language,
  status: r.status,
  onboardedAt: r.onboarded_at,
  sendingPaused: r.sending_paused === 1,
  syncMode: r.sync_mode,
  settings: parseSettings(r.settings),
})

export async function loadTenant(env: Env, id: string): Promise<Tenant | null> {
  const row = await env.DB.prepare('SELECT * FROM tenants WHERE id = ?').bind(id).first<TenantRow>()
  return row && toTenant(row)
}

export async function loadModules(env: Env, tenantId: string): Promise<Record<ModuleKey, boolean>> {
  const [flags, subscription] = (await env.DB.batch([
    env.DB.prepare('SELECT module_key, enabled FROM feature_flags WHERE tenant_id = ?').bind(tenantId),
    subscriptionStatement(env, tenantId),
  ])) as [D1Result<{ module_key: string; enabled: number }>, D1Result]
  return resolveModules(Object.fromEntries(flags.results.map((r) => [r.module_key, r.enabled === 1])), toSubscription(subscription.results[0] as never).plan.modules)
}

/**
 * The only source of the tenant id for business routes. It comes from the session and the membership is
 * re-checked on every request, so a removed member loses access immediately. Ids in URLs or bodies are
 * always combined with this tenant id in queries.
 */
export const requireTenant: MiddlewareHandler<AppContext> = async (c, next) => {
  const row = await c.env.DB.prepare(
    `SELECT t.*, m.role FROM sessions s
     JOIN memberships m ON m.tenant_id = s.tenant_id AND m.user_id = s.user_id
     JOIN tenants t ON t.id = s.tenant_id
     WHERE s.token_hash = ?`,
  )
    .bind(c.get('tokenHash'))
    .first<TenantRow & { role: Role }>()
  if (!row) throw new ApiError(403, 'no_business')
  if (row.status !== 'active') throw new ApiError(403, 'business_suspended')
  const tenant = toTenant(row)
  if (tenant.settings.security.requireTwoStep && !c.get('user').twoStep) throw new ApiError(403, 'two_step_needed')
  c.set('tenant', tenant)
  c.set('role', row.role)
  c.set('modules', await loadModules(c.env, row.id))
  await next()
}

export const allow =
  (permission: Permission): MiddlewareHandler<AppContext> =>
  async (c, next) => {
    if (!can(c.get('role'), permission)) throw new ApiError(403, 'forbidden')
    // What only an owner may do also needs a confirmed mailbox.
    if (!can('manager', permission) && !c.get('user').emailVerified) throw new ApiError(403, 'email_not_verified')
    await next()
  }

export const requireModule =
  (key: ModuleKey): MiddlewareHandler<AppContext> =>
  async (c, next) => {
    if (!c.get('modules')[key]) throw new ApiError(403, 'module_disabled')
    await next()
  }

export const requirePlatformAdmin: MiddlewareHandler<AppContext> = async (c, next) => {
  // 404 instead of 403: ordinary users should not learn that the area exists.
  if (!c.get('user').isPlatformAdmin) throw new ApiError(404, 'not_found')
  if (!c.get('user').twoStep) throw new ApiError(403, 'two_step_required')
  await next()
}

/** The reseller comes from the account, never from the request. Their area shows several businesses, so it needs two-step sign-in. */
export const requireReseller: MiddlewareHandler<AppContext> = async (c, next) => {
  const row = await c.env.DB.prepare(
    `SELECT r.id, r.name, r.code, r.commission_percent AS percent, r.commission_months AS months FROM reseller_users u JOIN resellers r ON r.id = u.reseller_id WHERE u.user_id = ? AND r.status = 'active'`,
  ).bind(c.get('user').id).first<AppContext['Variables']['reseller']>()
  if (!row) throw new ApiError(404, 'not_found')
  if (!c.get('user').twoStep) throw new ApiError(403, 'reseller_two_step')
  c.set('reseller', row)
  await next()
}
