import { Hono } from 'hono'
import { normalizeEmail } from '../../shared/domain/phone'
import { ROLE_PERMISSIONS } from '../../shared/permissions'
import { DEFAULT_CAMPAIGN_TEMPLATES, DEFAULT_CARE, SERVICE_PRESETS } from '../../shared/presets'
import { acceptInviteSchema, loginSchema, passwordChangeSchema, passwordSchema, signupSchema } from '../../shared/schemas'
import { CARE_KINDS, type Role } from '../../shared/constants'
import { settingsSchema } from '../../shared/settings'
import type { AppContext } from '../env'
import { auditStatement } from '../lib/audit'
import { endSession, loadModules, loadTenant, requireUser, startSession } from '../lib/auth'
import { hashPassword, newId, randomToken, sha256, verifyPassword } from '../lib/crypto'
import { ApiError } from '../lib/errors'
import { limitByIp, rateLimit } from '../lib/rate-limit'
import { readBody } from '../lib/util'
import { loadFreshness } from '../services/snapshots'
import { isSendingPaused } from '../services/delivery'

export const auth = new Hono<AppContext>()

const badEmail = () => new ApiError(422, 'validation_failed', [{ path: 'email', code: 'invalid_email' }])

auth.post('/signup', async (c) => {
  if (c.env.SIGNUP_ENABLED !== 'true') throw new ApiError(403, 'signup_disabled')
  await limitByIp(c, 'signup', 10, 3600)
  const body = await readBody(c, signupSchema)
  const email = normalizeEmail(body.email)
  if (!email) throw badEmail()
  if (await c.env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) throw new ApiError(409, 'email_in_use')

  const at = new Date().toISOString()
  const userId = newId()
  const tenantId = newId()
  const { business: b } = body
  const db = c.env.DB
  await db.batch([
    db.prepare('INSERT INTO users (id, email, name, password_hash, language, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(userId, email, body.userName, await hashPassword(body.password), body.language, at, at),
    db.prepare(
      'INSERT INTO tenants (id, name, business_type, country, timezone, default_language, settings, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(tenantId, b.name, b.businessType, b.country, b.timezone, b.defaultLanguage, JSON.stringify(settingsSchema.parse({})), at, at),
    db.prepare(`INSERT INTO memberships (tenant_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)`).bind(tenantId, userId, at),
    db.prepare('INSERT INTO qr_pages (tenant_id, code, config, updated_at) VALUES (?, ?, ?, ?)').bind(tenantId, randomToken(9), '{}', at),
    ...SERVICE_PRESETS[b.businessType][b.defaultLanguage].map(([name, days]) =>
      db.prepare('INSERT INTO services (id, tenant_id, name, return_interval_days, created_at) VALUES (?, ?, ?, ?, ?)').bind(newId(), tenantId, name, days, at),
    ),
    ...DEFAULT_CAMPAIGN_TEMPLATES.map((t) =>
      db.prepare(`INSERT INTO templates (id, tenant_id, name, kind, content, created_at, updated_at) VALUES (?, ?, ?, 'campaign', ?, ?, ?)`)
        .bind(newId(), tenantId, t.name[b.defaultLanguage], JSON.stringify(t.content), at, at),
    ),
    // Care rules exist from the start but stay off until the owner enables them.
    ...CARE_KINDS.map((kind) =>
      db.prepare('INSERT INTO care_rules (id, tenant_id, kind, channel, offset_hours, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(newId(), tenantId, kind, 'email', DEFAULT_CARE[kind].offsetHours, JSON.stringify(DEFAULT_CARE[kind].content), at, at),
    ),
    auditStatement(db, { tenantId, actorId: userId, action: 'business.created' }),
  ])
  await startSession(c, userId, tenantId)
  return c.json({ ok: true }, 201)
})

auth.post('/login', async (c) => {
  const body = await readBody(c, loginSchema)
  await limitByIp(c, 'login-ip', 30, 900)
  const email = normalizeEmail(body.email) ?? body.email.toLowerCase()
  // Counts per account as well, so many addresses cannot share one guessing campaign.
  await rateLimit(c, 'login-account', email, 10, 900)
  const user = await c.env.DB.prepare('SELECT id, password_hash FROM users WHERE email = ?').bind(email).first<{ id: string; password_hash: string }>()
  if (!(await verifyPassword(body.password, user?.password_hash ?? null)) || !user) throw new ApiError(401, 'invalid_credentials')
  const membership = await c.env.DB.prepare(
    `SELECT m.tenant_id FROM memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = ? ORDER BY t.status = 'active' DESC, m.created_at LIMIT 1`,
  )
    .bind(user.id)
    .first<{ tenant_id: string }>()
  await startSession(c, user.id, membership?.tenant_id ?? null)
  if (membership) await auditStatement(c.env.DB, { tenantId: membership.tenant_id, actorId: user.id, action: 'user.signed_in' }).run()
  return c.json({ ok: true })
})

auth.post('/logout', requireUser, async (c) => {
  await endSession(c)
  return c.json({ ok: true })
})

/** Everything the app shell needs. */
auth.get('/me', requireUser, async (c) => {
  const user = c.get('user')
  const { results: businesses } = await c.env.DB.prepare(
    `SELECT t.id, t.name, t.status, m.role, t.id = (SELECT tenant_id FROM sessions WHERE token_hash = ?) AS current
     FROM memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = ? ORDER BY t.name`,
  )
    .bind(c.get('tokenHash'), user.id)
    .all<{ id: string; name: string; status: string; role: Role; current: number | null }>()
  const active = businesses.find((b) => b.current === 1)
  const tenant = active ? await loadTenant(c.env, active.id) : null
  return c.json({
    user,
    csrfToken: c.get('csrfToken'),
    businesses: businesses.map((b) => ({ id: b.id, name: b.name, role: b.role, status: b.status })),
    business:
      tenant && active
        ? {
            id: tenant.id,
            name: tenant.name,
            businessType: tenant.businessType,
            country: tenant.country,
            timezone: tenant.timezone,
            defaultLanguage: tenant.defaultLanguage,
            status: tenant.status,
            onboarded: tenant.onboardedAt !== null,
            syncMode: tenant.syncMode,
            role: active.role,
            permissions: ROLE_PERMISSIONS[active.role],
            modules: await loadModules(c.env, tenant.id),
            sendingPaused: await isSendingPaused(c.env, tenant.id),
            sendingPausedByBusiness: tenant.sendingPaused,
            freshness: await loadFreshness(c.env, tenant, new Date()),
            messageProvider: { key: 'mock', simulated: true },
          }
        : null,
  })
})

auth.post('/switch', requireUser, async (c) => {
  const { tenantId } = await c.req.json<{ tenantId?: unknown }>().catch(() => ({ tenantId: null }))
  const result = await c.env.DB.prepare(
    `UPDATE sessions SET tenant_id = ?1 WHERE token_hash = ?2 AND EXISTS (SELECT 1 FROM memberships WHERE tenant_id = ?1 AND user_id = ?3)`,
  )
    .bind(String(tenantId), c.get('tokenHash'), c.get('user').id)
    .run()
  if (result.meta.changes === 0) throw new ApiError(404, 'not_found')
  return c.json({ ok: true })
})

auth.post('/password', requireUser, async (c) => {
  const body = await readBody(c, passwordChangeSchema)
  const user = c.get('user')
  await rateLimit(c, 'password', user.id, 5, 900)
  const row = await c.env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(user.id).first<{ password_hash: string }>()
  if (!(await verifyPassword(body.current, row?.password_hash ?? null))) throw new ApiError(403, 'invalid_credentials')
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(await hashPassword(body.next), new Date().toISOString(), user.id),
    // Whoever knew the old password is signed out everywhere.
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').bind(user.id, c.get('tokenHash')),
  ])
  return c.json({ ok: true })
})

auth.post('/language', requireUser, async (c) => {
  const { language } = await readBody(c, signupSchema.pick({ language: true }))
  await c.env.DB.prepare('UPDATE users SET language = ? WHERE id = ?').bind(language, c.get('user').id).run()
  return c.json({ ok: true })
})

interface InvitationRow {
  id: string
  tenant_id: string
  email: string
  role: Role
  business_name: string
  has_account: number
}

const findInvitation = async (env: AppContext['Bindings'], token: string) =>
  env.DB.prepare(
    `SELECT i.id, i.tenant_id, i.email, i.role, t.name AS business_name, EXISTS (SELECT 1 FROM users u WHERE u.email = i.email) AS has_account
     FROM invitations i JOIN tenants t ON t.id = i.tenant_id WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.expires_at > ? AND t.status = 'active'`,
  )
    .bind(await sha256(token), new Date().toISOString())
    .first<InvitationRow>()

auth.get('/invitations/:token', async (c) => {
  await limitByIp(c, 'invitation', 30, 900)
  const inv = await findInvitation(c.env, c.req.param('token'))
  if (!inv) throw new ApiError(404, 'invitation_invalid')
  return c.json({ email: inv.email, role: inv.role, businessName: inv.business_name, hasAccount: inv.has_account === 1 })
})

/** New people choose a password; existing accounts prove themselves with their current one. */
auth.post('/invitations/accept', async (c) => {
  await limitByIp(c, 'invitation', 30, 900)
  const body = await readBody(c, acceptInviteSchema)
  const inv = await findInvitation(c.env, body.token)
  if (!inv) throw new ApiError(404, 'invitation_invalid')
  await rateLimit(c, 'login-account', inv.email, 10, 900)
  const at = new Date().toISOString()
  const db = c.env.DB
  const existing = await db.prepare('SELECT id, password_hash FROM users WHERE email = ?').bind(inv.email).first<{ id: string; password_hash: string }>()
  const userId = existing?.id ?? newId()
  const statements: D1PreparedStatement[] = []
  if (existing) {
    if (!(await verifyPassword(body.password, existing.password_hash))) throw new ApiError(401, 'invalid_credentials')
  } else {
    if (!body.name || !passwordSchema.safeParse(body.password).success) {
      throw new ApiError(422, 'validation_failed', [{ path: body.name ? 'password' : 'name', code: 'too_small' }])
    }
    statements.push(
      db.prepare('INSERT INTO users (id, email, name, password_hash, language, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(userId, inv.email, body.name, await hashPassword(body.password), body.language, at, at),
    )
  }
  statements.push(
    db.prepare(
      `INSERT INTO memberships (tenant_id, user_id, role, created_at)
       SELECT tenant_id, ?1, role, ?2 FROM invitations WHERE id = ?3 AND accepted_at IS NULL ON CONFLICT DO NOTHING`,
    ).bind(userId, at, inv.id),
    db.prepare('UPDATE invitations SET accepted_at = ? WHERE id = ? AND accepted_at IS NULL').bind(at, inv.id),
    auditStatement(db, { tenantId: inv.tenant_id, actorId: userId, action: 'team.joined', metadata: { role: inv.role } }),
  )
  await db.batch(statements)
  await startSession(c, userId, inv.tenant_id)
  return c.json({ ok: true })
})
