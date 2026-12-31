import { Hono, type Context } from 'hono'
import { routePath } from 'hono/route'
import { normalizeEmail } from '../../shared/domain/phone'
import { ROLE_PERMISSIONS } from '../../shared/permissions'
import { acceptInviteSchema, adminSetupSchema, businessSchema, forgotSchema, linkPasswordSchema, linkSchema, loginSchema, passwordChangeSchema, passwordSchema, pendingSignupSchema, reauthSchema, resetSchema, signupSchema, totpEnableSchema } from '../../shared/schemas'
import { ADMIN_PASSWORD_MIN, DAY_MS, LOCALES, type Language, type Role } from '../../shared/constants'
import { sendSystemEmail } from '../email/system-email'
import type { AppContext, Env } from '../env'
import { auditStatement } from '../lib/audit'
import { DAY, endSession, IDLE_DAYS, loadModules, loadTenant, mayBeAdmin, requireUser, startSession } from '../lib/auth'
import { hashPassword, newId, randomToken, sha256, verifyPassword } from '../lib/crypto'
import { ApiError } from '../lib/errors'
import { log } from '../lib/log'
import { newRecoveryCodes, newTotpSecret, openSecret, matchTotp, recoveryHash, sealSecret } from '../lib/totp'
import { limitByIp, rateLimit } from '../lib/rate-limit'
import { ownVerifyMails, rememberSignup, signupMails } from '../lib/test-mailbox'
import { readBody } from '../lib/util'
import { ACCOUNT_COLUMNS, createLink, findLink, proveIdentity, reauthenticate, sendNotice, sendVerification, spendCode, type AccountRow } from '../services/account'
import { createBusinessStatements } from '../services/businesses'
import { assertMemberLeft } from '../services/plans'
import { findReseller, linkStatement } from '../services/resellers'
import { loadFreshness } from '../services/snapshots'
import { isSendingPaused } from '../services/delivery'

export const auth = new Hono<AppContext>()

const badEmail = () => new ApiError(422, 'validation_failed', [{ path: 'email', code: 'invalid_email' }])

/** Work that depends on whether an account exists runs after the answer, so neither text nor timing gives it away. */
const inBackground = (c: Context<AppContext>, work: () => Promise<unknown>) =>
  c.executionCtx.waitUntil(work().catch((error: unknown) => log('error', 'background_failed', { path: routePath(c), error: String(error) })))

/**
 * Creates nothing yet. The account starts when someone opens the emailed link *and* knows the password chosen here, so
 * nobody can prepare an account for somebody else's address.
 */
auth.post('/signup', async (c) => {
  if (c.env.SIGNUP_ENABLED !== 'true') throw new ApiError(403, 'signup_disabled')
  await limitByIp(c, 'signup', 10, 3600)
  const { email: rawEmail, password, ...data } = await readBody(c, signupSchema)
  const email = normalizeEmail(rawEmail)
  if (!email) throw badEmail()
  // The same answer for every address: the code belongs to the reseller.
  if (data.resellerCode && !(await findReseller(c.env, data.resellerCode))) throw new ApiError(422, 'validation_failed', [{ path: 'resellerCode', code: 'reseller_unknown' }])
  const passwordHash = await hashPassword(password)
  const { env } = c
  await rememberSignup(c, email)
  inBackground(c, async () => {
    if (await env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) {
      return sendSystemEmail(env, { kind: 'already_registered', to: email, language: data.language, vars: { link: `${env.PUBLIC_ORIGIN}/login`, resetLink: `${env.PUBLIC_ORIGIN}/forgot-password` } })
    }
    const token = randomToken()
    const now = Date.now()
    await env.DB.prepare('INSERT INTO pending_signups (token_hash, email, data, password_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(await sha256(token), email, JSON.stringify(data), passwordHash, new Date(now).toISOString(), new Date(now + DAY).toISOString())
      .run()
    return sendSystemEmail(env, { kind: 'signup', to: email, language: data.language, vars: { link: `${env.PUBLIC_ORIGIN}/confirm-signup/${token}` } })
  })
  return c.json({ ok: true }, 202)
})

/** Who shared the link, shown before signing up. */
auth.get('/reseller/:code', async (c) => {
  await limitByIp(c, 'reseller-code', 30, 900)
  const found = await findReseller(c.env, c.req.param('code'))
  if (!found) throw new ApiError(404, 'not_found')
  return c.json({ name: found.name })
})

/** Both exist only while emails are simulated, never in production. */
auth.get('/signup/mails', async (c) => c.json({ emails: await signupMails(c) }))
auth.get('/email/mails', requireUser, async (c) => c.json({ emails: await ownVerifyMails(c) }))

auth.post('/signup/confirm', async (c) => {
  if (c.env.SIGNUP_ENABLED !== 'true') throw new ApiError(403, 'signup_disabled')
  await limitByIp(c, 'login-ip', 30, 900)
  const { token, password } = await readBody(c, linkPasswordSchema)
  const hash = await sha256(token)
  const db = c.env.DB
  const at = new Date().toISOString()
  const pending = await db.prepare('SELECT email, data, password_hash FROM pending_signups WHERE token_hash = ? AND expires_at > ?').bind(hash, at).first<{ email: string; data: string; password_hash: string }>()
  if (!pending) throw new ApiError(404, 'link_invalid')
  await rateLimit(c, 'login-account', hash, 10, 900)
  if (!(await verifyPassword(password, pending.password_hash))) throw new ApiError(401, 'password_wrong')

  const { userName, language, business: b, resellerCode } = pendingSignupSchema.parse(JSON.parse(pending.data))
  const userId = newId()
  const tenantId = newId()
  // Two confirmations at once: the unique address refuses the second one as a whole.
  if (await db.prepare('SELECT 1 FROM users WHERE email = ?').bind(pending.email).first()) throw new ApiError(409, 'email_in_use')
  await db.batch([
    db.prepare('INSERT INTO users (id, email, name, password_hash, language, email_verified_at, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?6)')
      .bind(userId, pending.email, userName, pending.password_hash, language, at),
    db.prepare('DELETE FROM pending_signups WHERE email = ?').bind(pending.email),
    ...createBusinessStatements(c.env, tenantId, userId, b),
    ...(resellerCode ? [linkStatement(c.env, tenantId, resellerCode, at)] : []),
  ])
  await startSession(c, userId, tenantId)
  return c.json({ ok: true }, 201)
})

/**
 * The administrator makes their own account, so nobody else ever knows the password. The link comes from `scripts/admin.mjs`.
 * Always a new account: one that others already use can never be turned into an administrator this way.
 */
auth.post('/admin-setup', async (c) => {
  await limitByIp(c, 'admin-setup', 10, 900)
  const b = await readBody(c, adminSetupSchema)
  const hash = await sha256(b.token)
  const db = c.env.DB
  const at = new Date().toISOString()
  const open = 'EXISTS (SELECT 1 FROM admin_invites WHERE token_hash = ?1 AND expires_at > ?2)'
  if (!(await db.prepare(`SELECT ${open} AS ok`).bind(hash, at).first<number>('ok'))) throw new ApiError(404, 'link_invalid')
  const email = normalizeEmail(b.email)
  if (!email) throw badEmail()
  if (!mayBeAdmin(c.env, email)) throw new ApiError(422, 'validation_failed', [{ path: 'email', code: 'demo_address' }])
  if (await db.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) throw new ApiError(422, 'validation_failed', [{ path: 'email', code: 'needs_new_account' }])
  const userId = newId()
  // Checked again here, so the link makes one account even when used twice at the same time.
  const [made] = await db.batch([
    db.prepare(`INSERT INTO users (id, email, name, password_hash, language, is_platform_admin, created_at, updated_at) SELECT ?3, ?4, ?5, ?6, ?7, 1, ?2, ?2 WHERE ${open}`)
      .bind(hash, at, userId, email, b.name, await hashPassword(b.password), b.language),
    db.prepare(`INSERT INTO audit_logs (id, tenant_id, actor_user_id, actor_type, action, metadata, created_at) SELECT ?, NULL, ?, 'platform_admin', 'platform.admin_created', '{}', ? WHERE changes() = 1`).bind(newId(), userId, at),
    db.prepare('DELETE FROM admin_invites WHERE token_hash = ?').bind(hash),
  ])
  if (made!.meta.changes === 0) throw new ApiError(404, 'link_invalid')
  await startSession(c, userId, null)
  return c.json({ ok: true }, 201)
})

const checkAdminPassword = (isAdmin: boolean, password: string, path: string) => {
  if (isAdmin && password.length < ADMIN_PASSWORD_MIN) throw new ApiError(422, 'validation_failed', [{ path, code: 'admin_password' }])
}

auth.post('/login', async (c) => {
  const body = await readBody(c, loginSchema)
  await limitByIp(c, 'login-ip', 30, 900)
  const email = normalizeEmail(body.email) ?? body.email.toLowerCase()
  // Counts per account as well, so many addresses cannot share one guessing campaign.
  await rateLimit(c, 'login-account', email, 10, 900)
  const account = await c.env.DB.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM users WHERE email = ?`).bind(email).first<AccountRow>()
  const user = await proveIdentity(c.env, account, body.password, body.code).catch((error: unknown) => {
    // Not for a code that is only still missing: that is the normal first step.
    if (account && error instanceof ApiError && error.code !== 'code_required') {
      inBackground(c, () => auditStatement(c.env.DB, { tenantId: null, actorId: account.id, action: 'user.sign_in_failed' }).run())
    }
    throw error
  })
  // Whoever has the second step does not need to recover it. This also stops someone else's request.
  if (user.totp_enabled_at) await cancelRecovery(c.env, user.id).run()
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
  const [reseller, { results: businesses }] = await Promise.all([c.env.DB.prepare(`SELECT r.name FROM reseller_users u JOIN resellers r ON r.id = u.reseller_id WHERE u.user_id = ? AND r.status = 'active'`).bind(user.id).first<string>('name'), c.env.DB.prepare(
    `SELECT t.id, t.name, t.status, m.role, t.id = (SELECT tenant_id FROM sessions WHERE token_hash = ?) AS current
     FROM memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = ? ORDER BY t.name`,
  )
    .bind(c.get('tokenHash'), user.id)
    .all<{ id: string; name: string; status: string; role: Role; current: number | null }>()])
  const active = businesses.find((b) => b.current === 1)
  const tenant = active ? await loadTenant(c.env, active.id) : null
  return c.json({
    user,
    reseller,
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
            twoStepNeeded: tenant.settings.security.requireTwoStep && !user.twoStep,
            messageProvider: { key: 'mock', simulated: true },
            lab: c.env.APP_ENV !== 'production',
          }
        : null,
  })
})

/** One look at every business of this person. Figures only where their role may see them, and each row through their own membership. */
auth.get('/businesses', requireUser, async (c) => {
  const now = Date.now()
  const ago = (days: number) => new Date(now - days * DAY_MS).toISOString()
  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.name, m.role, t.status, CASE WHEN m.role <> 'staff' AND t.status = 'active' AND (?5 = 1 OR COALESCE(json_extract(t.settings, '$.security.requireTwoStep'), 0) = 0) THEN json_object(
         'customers', (SELECT x.customers FROM data_versions x WHERE x.tenant_id = t.id),
         'visits', (SELECT COUNT(*) FROM appointments a WHERE a.tenant_id = t.id AND a.status = 'completed' AND a.start_at > ?2 AND a.start_at <= ?4),
         'visitsPrevious', (SELECT COUNT(*) FROM appointments a WHERE a.tenant_id = t.id AND a.status = 'completed' AND a.start_at > ?3 AND a.start_at <= ?2),
         'approvals', (SELECT COUNT(*) FROM campaigns k WHERE k.tenant_id = t.id AND k.status = 'pending_approval'),
         'checkins', (SELECT COUNT(*) FROM checkins q WHERE q.tenant_id = t.id AND q.status = 'pending'),
         'complaints', (SELECT COUNT(*) FROM feedback f WHERE f.tenant_id = t.id AND f.rating <= 3 AND f.handled_at IS NULL),
         'sendingPaused', t.sending_paused) END AS figures
     FROM memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = ?1 ORDER BY t.name LIMIT 50`,
  )
    .bind(c.get('user').id, ago(30), ago(60), new Date(now).toISOString(), c.get('user').twoStep ? 1 : 0)
    .all<{ id: string; name: string; role: Role; status: string; figures: string | null }>()
  return c.json({ periodDays: 30, businesses: results.map((r) => ({ ...r, figures: r.figures ? (JSON.parse(r.figures) as unknown) : null })) })
})

const MAX_BUSINESSES = 20
/** Another location for someone who already owns one. Opens it right away. */
auth.post('/businesses', requireUser, async (c) => {
  const b = await readBody(c, businessSchema)
  const user = c.get('user')
  const owned = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = ? AND m.role = 'owner' AND t.status = 'active'`).bind(user.id).first<number>('n')
  if (!owned) throw new ApiError(403, 'forbidden')
  if (!user.emailVerified) throw new ApiError(403, 'email_not_verified')
  if (owned >= MAX_BUSINESSES) throw new ApiError(409, 'too_many_businesses')
  await rateLimit(c, 'new-business', user.id, 5, 86_400)
  const id = newId()
  await c.env.DB.batch([
    ...createBusinessStatements(c.env, id, user.id, b),
    c.env.DB.prepare('UPDATE sessions SET tenant_id = ? WHERE token_hash = ?').bind(id, c.get('tokenHash')),
  ])
  return c.json({ id }, 201)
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
  checkAdminPassword(user.isPlatformAdmin, body.next, 'next')
  await rateLimit(c, 'password', user.id, 10, 900)
  const row = await c.env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(user.id).first<{ password_hash: string }>()
  if (!(await verifyPassword(body.current, row?.password_hash ?? null))) throw new ApiError(403, 'invalid_credentials')
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(await hashPassword(body.next), new Date().toISOString(), user.id),
    // Whoever knew the old password is signed out everywhere.
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').bind(user.id, c.get('tokenHash')),
    // Links sent before the change no longer work.
    c.env.DB.prepare(`DELETE FROM auth_tokens WHERE user_id = ? AND purpose <> 'verify_email'`).bind(user.id),
    auditStatement(c.env.DB, { tenantId: null, actorId: user.id, action: 'user.password_changed' }),
  ])
  inBackground(c, () => sendNotice(c.env, 'password_changed', user))
  return c.json({ ok: true })
})

/** The person goes; what they did in a business stays there without a name. A business is never left without an owner. */
auth.post('/account/delete', requireUser, async (c) => {
  const body = await readBody(c, reauthSchema)
  const user = c.get('user')
  await rateLimit(c, 'password', user.id, 10, 900)
  await reauthenticate(c.env, user.id, body)
  // Their rights are taken away with the script first, so that nobody ends up without an administrator by accident.
  if (user.isPlatformAdmin) throw new ApiError(409, 'account_is_admin')
  const alone = `EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = ?1 AND m.role = 'owner'
    AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.tenant_id = m.tenant_id AND o.role = 'owner' AND o.user_id <> ?1))`
  const { results: places } = await c.env.DB.prepare('SELECT tenant_id FROM memberships WHERE user_id = ?').bind(user.id).all<{ tenant_id: string }>()
  const [removed] = await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM users WHERE id = ?1 AND is_platform_admin = 0 AND NOT ${alone} RETURNING id`).bind(user.id),
    c.env.DB.prepare('DELETE FROM mock_emails WHERE recipient = ?1 AND NOT EXISTS (SELECT 1 FROM users WHERE id = ?2)').bind(user.email, user.id),
  ])
  if (removed!.results.length === 0) throw new ApiError(409, 'account_last_owner')
  await c.env.DB.batch([
    auditStatement(c.env.DB, { tenantId: null, actorId: user.id, action: 'user.deleted' }),
    ...places.map((p) => auditStatement(c.env.DB, { tenantId: p.tenant_id, actorId: user.id, action: 'team.left', targetType: 'user', targetId: user.id })),
  ])
  inBackground(c, () => sendSystemEmail(c.env, { kind: 'account_deleted', to: user.email, language: user.language, vars: { link: `${c.env.PUBLIC_ORIGIN}/signup` } }))
  await endSession(c)
  return c.json({ ok: true })
})

// --- Forgotten password ---

auth.post('/password/forgot', async (c) => {
  await limitByIp(c, 'forgot', 10, 3600)
  const email = normalizeEmail((await readBody(c, forgotSchema)).email)
  if (!email) throw badEmail()
  const { env } = c
  inBackground(c, async () => {
    const user = await env.DB.prepare('SELECT id, language FROM users WHERE email = ?').bind(email).first<{ id: string; language: Language }>()
    if (!user) return
    const { link } = await createLink(env, user.id, 'reset_password')
    await sendSystemEmail(env, { kind: 'reset_password', to: email, language: user.language, vars: { link } })
  })
  return c.json({ ok: true }, 202)
})

/** The mailbox replaces the password only. Someone with two-step sign-in still needs a code. */
auth.post('/password/reset', async (c) => {
  await limitByIp(c, 'login-ip', 30, 900)
  const body = await readBody(c, resetSchema)
  const { hash, account } = await findLink(c.env, body.token, 'reset_password')
  checkAdminPassword(account.is_platform_admin === 1, body.password, 'password')
  if (account.totp_enabled_at) {
    if (!body.code) throw new ApiError(401, 'code_required')
    await rateLimit(c, 'two-step', account.id, 10, 900)
    if (!(await spendCode(c.env, account, body.code.replace(/\s/g, '')))) throw new ApiError(401, 'code_invalid')
  }
  const db = c.env.DB
  const at = new Date().toISOString()
  const [changed] = await db.batch([
    // The link is checked again here, so it works once even when used twice at the same time.
    db.prepare(
      `UPDATE users SET password_hash = ?1, email_verified_at = COALESCE(email_verified_at, ?2), updated_at = ?2
       WHERE id = ?3 AND EXISTS (SELECT 1 FROM auth_tokens WHERE token_hash = ?4 AND expires_at > ?2)`,
    ).bind(await hashPassword(body.password), at, account.id, hash),
    db.prepare('DELETE FROM sessions WHERE user_id = ?1 AND EXISTS (SELECT 1 FROM auth_tokens WHERE token_hash = ?2)').bind(account.id, hash),
    db.prepare('DELETE FROM auth_tokens WHERE user_id = ?1 AND EXISTS (SELECT 1 FROM auth_tokens WHERE token_hash = ?2)').bind(account.id, hash),
    auditStatement(db, { tenantId: null, actorId: account.id, action: 'user.password_reset' }),
  ])
  if (changed!.meta.changes === 0) throw new ApiError(404, 'link_invalid')
  inBackground(c, () => sendNotice(c.env, 'password_changed', account))
  return c.json({ ok: true })
})

// --- Confirming the address of someone who came through an invitation ---

auth.post('/email/send', requireUser, async (c) => {
  const user = c.get('user')
  await rateLimit(c, 'verify-email', user.id, 5, 3600)
  // Their own address, so this may be said.
  return c.json({ ok: true, sent: user.emailVerified || (await sendVerification(c.env, user)) })
})

/** Only in the session of the same account: opening a link must not approve an account that someone else made. */
auth.post('/email/confirm', requireUser, async (c) => {
  const user = c.get('user')
  const { hash, account } = await findLink(c.env, (await readBody(c, linkSchema)).token, 'verify_email')
  if (account.id !== user.id) throw new ApiError(404, 'link_invalid')
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET email_verified_at = ? WHERE id = ? AND email_verified_at IS NULL').bind(new Date().toISOString(), user.id),
    c.env.DB.prepare('DELETE FROM auth_tokens WHERE token_hash = ?').bind(hash),
  ])
  return c.json({ ok: true })
})

// --- Lost phone and lost recovery codes ---

const cancelRecovery = (env: Env, userId: string) => env.DB.prepare(`DELETE FROM auth_tokens WHERE user_id = ? AND purpose = 'recover_two_step'`).bind(userId)

/**
 * Needs the password, the mailbox and three days in which the real owner can stop it by signing in with a code.
 * Platform administrators cannot use this: another administrator has to help them.
 */
auth.post('/recovery/start', async (c) => {
  await limitByIp(c, 'login-ip', 30, 900)
  const body = await readBody(c, loginSchema)
  const email = normalizeEmail(body.email) ?? body.email.toLowerCase()
  await rateLimit(c, 'login-account', email, 10, 900)
  const account = await c.env.DB.prepare(`SELECT ${ACCOUNT_COLUMNS} FROM users WHERE email = ?`).bind(email).first<AccountRow>()
  if (!(await verifyPassword(body.password, account?.password_hash ?? null)) || !account) throw new ApiError(401, 'invalid_credentials')
  if (!account.totp_enabled_at) throw new ApiError(409, 'two_step_not_on')
  if (account.is_platform_admin) throw new ApiError(403, 'recovery_not_available')
  const { link, validFrom } = await createLink(c.env, account.id, 'recover_two_step')
  await auditStatement(c.env.DB, { tenantId: null, actorId: account.id, action: 'user.recovery_started' }).run()
  const date = new Intl.DateTimeFormat(LOCALES[account.language], { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(validFrom)
  await sendSystemEmail(c.env, { kind: 'recovery_started', to: account.email, language: account.language, vars: { link, date: `${date} UTC` } })
  return c.json({ validFrom: validFrom.toISOString() })
})

auth.post('/recovery/finish', async (c) => {
  await limitByIp(c, 'login-ip', 30, 900)
  const body = await readBody(c, linkPasswordSchema)
  const { hash, account, validFrom } = await findLink(c.env, body.token, 'recover_two_step')
  await rateLimit(c, 'login-account', account.email, 10, 900)
  if (!(await verifyPassword(body.password, account.password_hash))) throw new ApiError(401, 'password_wrong')
  if (validFrom > new Date().toISOString()) throw new ApiError(409, 'recovery_too_early')
  if (account.is_platform_admin) throw new ApiError(403, 'recovery_not_available')
  const db = c.env.DB
  const stillValid = 'EXISTS (SELECT 1 FROM auth_tokens WHERE token_hash = ?2)'
  const [changed] = await db.batch([
    db.prepare(`UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = 0 WHERE id = ?1 AND ${stillValid}`).bind(account.id, hash),
    db.prepare(`DELETE FROM recovery_codes WHERE user_id = ?1 AND ${stillValid}`).bind(account.id, hash),
    db.prepare(`DELETE FROM sessions WHERE user_id = ?1 AND ${stillValid}`).bind(account.id, hash),
    db.prepare('DELETE FROM auth_tokens WHERE token_hash = ?').bind(hash),
    auditStatement(db, { tenantId: null, actorId: account.id, action: 'user.two_step_recovered' }),
  ])
  if (changed!.meta.changes === 0) throw new ApiError(404, 'link_invalid')
  inBackground(c, () => sendNotice(c.env, 'two_step_off', account))
  return c.json({ ok: true })
})

auth.post('/recovery/cancel', requireUser, async (c) => {
  await cancelRecovery(c.env, c.get('user').id).run()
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
  const recoveryFrom = await c.env.DB.prepare(`SELECT valid_from FROM auth_tokens WHERE user_id = ? AND purpose = 'recover_two_step' AND expires_at > ?`).bind(userId, new Date(now).toISOString()).first<string>('valid_from')
  const recoveryCodes = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ?').bind(userId).first<number>('n')
  return c.json({ sessions: sessions.map((s) => ({ ...s, current: s.current === 1 })), twoStep: (await getAccount(c.env, userId)).totp_enabled_at !== null, recoveryCodes, recoveryFrom })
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
  // Otherwise someone could make an account for another person's address and lock that person out with a second step.
  // An administrator got a link from the owner of the database, and cannot do anything before this step.
  if (!user.emailVerified && !user.isPlatformAdmin) throw new ApiError(403, 'email_not_verified')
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
  if (user.isPlatformAdmin) throw new ApiError(409, 'two_step_required')
  const needed = await c.env.DB.prepare(
    `SELECT 1 FROM memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = ? AND json_extract(t.settings, '$.security.requireTwoStep') = 1 LIMIT 1`,
  )
    .bind(user.id)
    .first()
  if (needed) throw new ApiError(409, 'two_step_business')
  await rateLimit(c, 'password', user.id, 10, 900)
  await reauthenticate(c.env, user.id, body)
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = 0 WHERE id = ?').bind(user.id),
    c.env.DB.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(user.id),
    auditStatement(c.env.DB, { tenantId: null, actorId: user.id, action: 'user.two_step_off' }),
  ])
  inBackground(c, () => sendNotice(c.env, 'two_step_off', user))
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
  await assertMemberLeft(c.env, inv.tenant_id, null)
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
  // The invitation link was handed over by the owner, so it does not prove who holds the mailbox.
  if (!existing) inBackground(c, () => sendVerification(c.env, { id: userId, email: inv.email, language: body.language }))
  return c.json({ ok: true })
})
