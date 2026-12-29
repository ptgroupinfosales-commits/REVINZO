import type { Env, Tenant } from '../env'
import { signToken } from '../lib/crypto'

export interface Program {
  active: boolean
  pointsPerVisit: number
  referralPoints: number
  startedAt: string | null
}
/** What a business sees before it starts: nothing is given out until an owner switches it on. */
export const NEW_PROGRAM: Program = { active: false, pointsPerVisit: 10, referralPoints: 0, startedAt: null }

export async function loadProgram(env: Env, tenantId: string): Promise<Program> {
  const row = await env.DB.prepare('SELECT active, points_per_visit, referral_points, started_at FROM loyalty_programs WHERE tenant_id = ?')
    .bind(tenantId)
    .first<{ active: number; points_per_visit: number; referral_points: number; started_at: string | null }>()
  return row ? { active: row.active === 1, pointsPerVisit: row.points_per_visit, referralPoints: row.referral_points, startedAt: row.started_at } : NEW_PROGRAM
}

/** At most this many people per customer and 30 days count, so inventing friends does not pay. */
export const REFERRALS_PER_MONTH = 10

/**
 * Brings the ledger in line with the visits: adds points for new completed visits and referrals, and takes them back
 * when a visit turns out not to have happened. Visits change in many places (by hand, CSV, sync, undo), so this compares
 * instead of relying on each of them. Repeating it changes nothing. Without `ids` it covers the whole business.
 */
export function settleStatements(env: Env, tenantId: string, ids: string[] | null): D1PreparedStatement[] {
  const wanted = ids && JSON.stringify(ids)
  const at = new Date().toISOString()
  // Two texts instead of one with OR: only then does SQLite read just the visits of these customers.
  const only = (column: string) => (ids ? `${column} IN (SELECT value FROM json_each(?3))` : '?3 IS NULL')
  const earned = `EXISTS (SELECT 1 FROM appointments a WHERE a.tenant_id = r.tenant_id AND a.customer_id = r.customer_id AND a.status = 'completed' AND a.start_at >= substr(r.created_at, 1, 10))`
  const run = (sql: string) => env.DB.prepare(sql).bind(tenantId, at, wanted)
  return [
    run(
      `INSERT INTO loyalty_entries (id, tenant_id, customer_id, kind, points, appointment_id, created_at)
       SELECT lower(hex(randomblob(16))), a.tenant_id, a.customer_id, 'visit', p.points_per_visit, a.id, ?2
       FROM loyalty_programs p JOIN appointments a ON a.tenant_id = p.tenant_id
       WHERE p.tenant_id = ?1 AND p.active = 1 AND a.status = 'completed' AND a.customer_id IS NOT NULL AND a.start_at >= p.started_at AND ${only('a.customer_id')}
         AND COALESCE((SELECT SUM(e.points) FROM loyalty_entries e WHERE e.tenant_id = ?1 AND e.appointment_id = a.id), 0) = 0`,
    ),
    run(
      `INSERT INTO loyalty_entries (id, tenant_id, customer_id, kind, points, appointment_id, created_at)
       SELECT lower(hex(randomblob(16))), e.tenant_id, e.customer_id, 'visit_undone', -SUM(e.points), e.appointment_id, ?2
       FROM loyalty_entries e LEFT JOIN appointments a ON a.tenant_id = e.tenant_id AND a.id = e.appointment_id AND a.status = 'completed'
       WHERE e.tenant_id = ?1 AND e.appointment_id IS NOT NULL AND a.id IS NULL AND ${only('e.customer_id')}
       GROUP BY e.customer_id, e.appointment_id HAVING SUM(e.points) <> 0`,
    ),
    // Both people get the points, once the new one has really been there.
    run(
      `INSERT INTO loyalty_entries (id, tenant_id, customer_id, kind, points, referral_id, created_at)
       SELECT lower(hex(randomblob(16))), x.tenant_id, x.who, 'referral', x.points, x.id, ?2 FROM (
         SELECT r.id, r.tenant_id, p.referral_points AS points, CASE side.value WHEN 'referrer' THEN r.referrer_id ELSE r.customer_id END AS who
         FROM loyalty_programs p JOIN referrals r ON r.tenant_id = p.tenant_id JOIN json_each('["referrer","customer"]') side
         WHERE p.tenant_id = ?1 AND p.active = 1 AND p.referral_points > 0 AND ${earned}) x
       WHERE ${only('x.who')}
         AND COALESCE((SELECT SUM(e.points) FROM loyalty_entries e WHERE e.tenant_id = ?1 AND e.referral_id = x.id AND e.customer_id = x.who), 0) = 0`,
    ),
    run(
      `INSERT INTO loyalty_entries (id, tenant_id, customer_id, kind, points, referral_id, created_at)
       SELECT lower(hex(randomblob(16))), e.tenant_id, e.customer_id, 'referral_undone', -SUM(e.points), e.referral_id, ?2
       FROM loyalty_entries e JOIN referrals r ON r.tenant_id = e.tenant_id AND r.id = e.referral_id
       WHERE e.tenant_id = ?1 AND ${only('e.customer_id')} AND NOT ${earned}
       GROUP BY e.customer_id, e.referral_id HAVING SUM(e.points) <> 0`,
    ),
  ]
}

export async function balanceOf(env: Env, tenantId: string, customerId: string): Promise<number> {
  const results = await env.DB.batch<{ n: number }>([
    ...settleStatements(env, tenantId, [customerId]),
    env.DB.prepare('SELECT COALESCE(SUM(points), 0) AS n FROM loyalty_entries WHERE tenant_id = ? AND customer_id = ?').bind(tenantId, customerId),
  ])
  return results.at(-1)!.results[0]!.n
}

/** Every customer with points. Settles first, so audiences see the same balance as the profile. */
export async function allBalances(env: Env, tenantId: string): Promise<Map<string, number>> {
  const results = await env.DB.batch<{ id: string; n: number }>([
    ...settleStatements(env, tenantId, null),
    env.DB.prepare('SELECT customer_id AS id, SUM(points) AS n FROM loyalty_entries WHERE tenant_id = ? GROUP BY customer_id').bind(tenantId),
  ])
  return new Map(results.at(-1)!.results.map((r) => [r.id, r.n]))
}

/** The personal page with points and rewards. Whoever has the link sees the first name and the points, nothing else. */
export const cardUrl = async (env: Env, tenant: Tenant, customerId: string): Promise<string> =>
  `${env.PUBLIC_ORIGIN}/p/${await signToken(env.APP_SECRET, 'loyalty_card', [tenant.id, customerId])}`

/** The link a customer passes on. Null while there is no page behind the QR code to land on. */
export async function referralUrl(env: Env, tenantId: string, customerId: string): Promise<string | null> {
  const page = await env.DB.prepare(`SELECT code FROM qr_pages WHERE tenant_id = ? AND published = 1 AND COALESCE(config ->> '$.showCheckin', 1) = 1`).bind(tenantId).first<string>('code')
  if (!page) return null
  const find = () => env.DB.prepare('SELECT code FROM referral_codes WHERE tenant_id = ? AND customer_id = ? ORDER BY created_at, code LIMIT 1').bind(tenantId, customerId).first<string>('code')
  let code = await find()
  if (!code) {
    const fresh = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(9)))).replaceAll('+', '-').replaceAll('/', '_')
    await env.DB.prepare('INSERT INTO referral_codes (code, tenant_id, customer_id, created_at) VALUES (?, ?, ?, ?)').bind(fresh, tenantId, customerId, new Date().toISOString()).run()
    code = await find()
  }
  return `${env.PUBLIC_ORIGIN}/q/${page}?r=${code}`
}

export const referrerOf = (env: Env, tenantId: string, code: string | null | undefined): Promise<{ id: string; name: string } | null> =>
  code
    ? env.DB.prepare(
        `SELECT c.id, trim(c.first_name || ' ' || c.last_name) AS name FROM referral_codes r JOIN customers c ON c.tenant_id = r.tenant_id AND c.id = r.customer_id WHERE r.tenant_id = ? AND r.code = ?`,
      )
        .bind(tenantId, code)
        .first<{ id: string; name: string }>()
    : Promise.resolve(null)

/** Added only for someone who is new, and only up to the monthly limit of the person who invited them. */
export const referralStatement = (env: Env, tenantId: string, referrerId: string, customerId: string): D1PreparedStatement =>
  env.DB.prepare(
    `INSERT INTO referrals (id, tenant_id, referrer_id, customer_id, created_at) SELECT ?1, ?2, ?3, ?4, ?5
     WHERE EXISTS (SELECT 1 FROM customers WHERE tenant_id = ?2 AND id = ?3)
       AND (SELECT COUNT(*) FROM referrals WHERE tenant_id = ?2 AND referrer_id = ?3 AND created_at > ?6) < ${REFERRALS_PER_MONTH}
     ON CONFLICT DO NOTHING`,
  ).bind(crypto.randomUUID(), tenantId, referrerId, customerId, new Date().toISOString(), new Date(Date.now() - 30 * 86_400_000).toISOString())
