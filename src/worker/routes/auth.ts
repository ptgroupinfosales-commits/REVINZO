import { Hono, type Context } from 'hono'
import { normalizeEmail } from '../../shared/domain/phone'
import { ROLE_PERMISSIONS } from '../../shared/permissions'
import { DEFAULT_CAMPAIGN_TEMPLATES, DEFAULT_CARE, SERVICE_PRESETS } from '../../shared/presets'
import { acceptInviteSchema, loginSchema, passwordChangeSchema, passwordSchema, reauthSchema, signupSchema, totpEnableSchema } from '../../shared/schemas'
import { CARE_KINDS, type Role } from '../../shared/constants'
import { settingsSchema } from '../../shared/settings'
import type { AppContext } from '../env'
import { auditStatement } from '../lib/audit'
import { DAY, endSession, IDLE_DAYS, loadModules, loadTenant, requireUser, startSession } from '../lib/auth'
import { hashPassword, newId, randomToken, sha256, verifyPassword } from '../lib/crypto'
import { ApiError } from '../lib/errors'
import { newRecoveryCodes, newTotpSecret, openSecret, matchTotp, recoveryHash, sealSecret } from '../lib/totp'
import { limitByIp, rateLimit } from '../lib/rate-limit'
import { readBody } from '../lib/util'
import { ACCOUNT_COLUMNS, proveIdentity, reauthenticate, type AccountRow } from '../services/account'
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
  const account = await c.env.DB.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM users WHERE email = ?`).bind(email).first<AccountRow>()
  const user = await proveIdentity(c.env, account, body.password, body.code)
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
  await rateLimit(c, 'password', user.id, 10, 900)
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

// --- Devices and two-step sign-in ---

const getAccount = async (env: AppContext['Bindings'], userId: string) => (await env.DB.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM users WHERE id = ?`).bind(userId).first<AccountRow>())!

auth.get('/security', requireUser, async (c) => {
  const userId = c.get('user').id
  const now = Date.now()
  const { results: sessions } = await c.env.DB.prepare(
    'SELECT token_hash = ?1 AS current, created_at AS createdAt, last_seen_at AS lastSeenAt FROM sessions WHERE user_id = ?2 AND expires_at > ?3 AND last_seen_at > ?4 ORDER BY current DESC, last_seen_at DESC LIMIT 50',
  )
    .bind(c.get('tokenHash'), userId, new Date(now).toISOString(), new Date(now - IDLE_DAYS * DAY).toISOString())
    .all<{ current: number; createdAt: string; lastSeenAt: string }>()
  const recoveryCodes = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ?').bind(userId).first<number>('n')
  return c.json({ sessions: sessions.map((s) => ({ ...s, current: s.current === 1 })), twoStep: (await getAccount(c.env, userId)).totp_enabled_at !== null, recoveryCodes })
})

const endOtherSessions = (c: Context<AppContext>) => c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').bind(c.get('user').id, c.get('tokenHash'))

auth.post('/sessions/end-others', requireUser, async (c) => {
  await endOtherSessions(c).run()
  return c.json({ ok: true })
})

/** Asks for the password again: a computer left unlocked must not be enough to change how someone signs in. */
auth.post('/two-step/setup', requireUser, async (c) => {
  const body = await readBody(c, reauthSchema)
  const user = c.get('user')
  await rateLimit(c, 'password', user.id, 10, 900)
  const account = await getAccount(c.env, user.id)
  if (account.totp_enabled_at) throw new ApiError(409, 'two_step_already_on')
  if (!(await verifyPassword(body.password, account.password_hash))) throw new ApiError(403, 'invalid_credentials')
  const secret = newTotpSecret()
  await c.env.DB.prepare('UPDATE users SET totp_secret = ? WHERE id = ? AND totp_enabled_at IS NULL').bind(await sealSecret(c.env.APP_SECRET, user.id, secret), user.id).run()
  const label = encodeURIComponent(`REVINZO:${user.email}`)
  return c.json({ secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=REVINZO` })
})

/** Switched on only after a correct code, so nobody locks themselves out with a failed scan. */
auth.post('/two-step/enable', requireUser, async (c) => {
  const { code } = await readBody(c, totpEnableSchema)
  const user = c.get('user')
  await rateLimit(c, 'two-step', user.id, 10, 900)
  const account = await getAccount(c.env, user.id)
  if (account.totp_enabled_at) throw new ApiError(409, 'two_step_already_on')
  const step = account.totp_secret && (await matchTotp(await openSecret(c.env.APP_SECRET, user.id, account.totp_secret), code.replace(/\s/g, ''), 0, Date.now()))
  if (!step) throw new ApiError(422, 'validation_failed', [{ path: 'code', code: 'code_invalid' }])
  const codes = newRecoveryCodes()
  const at = new Date().toISOString()
  const [changed] = await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET totp_enabled_at = ?, totp_last_step = ?, updated_at = ? WHERE id = ? AND totp_enabled_at IS NULL AND totp_secret = ?').bind(at, step, at, user.id, account.totp_secret),
    c.env.DB.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(user.id),
    c.env.DB.prepare('INSERT INTO recovery_codes (user_id, code_hash) SELECT ?, value FROM json_each(?)').bind(user.id, JSON.stringify(await Promise.all(codes.map(recoveryHash)))),
    endOtherSessions(c),
    auditStatement(c.env.DB, { tenantId: null, actorId: user.id, action: 'user.two_step_on' }),
  ])
  if (changed!.meta.changes === 0) throw new ApiError(409, 'two_step_already_on')
  return c.json({ recoveryCodes: codes })
})

auth.post('/two-step/disable', requireUser, async (c) => {
  const body = await readBody(c, reauthSchema)
  const user = c.get('user')
  await rateLimit(c, 'password', user.id, 10, 900)
  await reauthenticate(c.env, user.id, body)
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = 0 WHERE id = ?').bind(user.id),
    c.env.DB.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(user.id),
    auditStatement(c.env.DB, { tenantId: null, actorId: user.id, action: 'user.two_step_off' }),
  ])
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
  const existing = await db.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM users WHERE email = ?`).bind(inv.email).first<AccountRow>()
  const userId = existing?.id ?? newId()
  const statements: D1PreparedStatement[] = []
  if (existing) {
    await proveIdentity(c.env, existing, body.password, body.code)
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
