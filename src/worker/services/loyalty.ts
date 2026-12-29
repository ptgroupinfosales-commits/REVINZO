import type { Env, Tenant } from '../env'
import { signToken } from '../lib/crypto'

export interface Program {
  active: boolean
  pointsPerVisit: number
  referralPoints: number
  startedAt: string | null
  /** Points go after this many months without a visit or a change. Null keeps them for good. */
  expireMonths: number | null
}
/** What a business sees before it starts: nothing is given out until an owner switches it on. */
export const NEW_PROGRAM: Program = { active: false, pointsPerVisit: 10, referralPoints: 0, startedAt: null, expireMonths: null }

export async function loadProgram(env: Env, tenantId: string): Promise<Program> {
  const row = await env.DB.prepare('SELECT active, points_per_visit, referral_points, started_at, expire_months FROM loyalty_programs WHERE tenant_id = ?')
    .bind(tenantId)
    .first<{ active: number; points_per_visit: number; referral_points: number; started_at: string | null; expire_months: number | null }>()
  return row ? { active: row.active === 1, pointsPerVisit: row.points_per_visit, referralPoints: row.referral_points, startedAt: row.started_at, expireMonths: row.expire_months } : NEW_PROGRAM
}

/** At most this many people per customer and 30 days count, so inventing friends does not pay. */
export const REFERRALS_PER_MONTH = 10

/**
 * When the points of a customer go, for a query over `p` (program), `e` (entries) and `a` (their visits), grouped by customer.
 * The day of the visit counts, not the moment someone looked at the points. A corrected visit is no reason to stay longer.
 */
const EXPIRES = `strftime('%Y-%m-%dT%H:%M:%fZ', MAX(
  COALESCE(MAX(CASE WHEN e.variant IS NULL AND e.kind NOT IN ('visit_undone','referral_undone') THEN COALESCE(a.start_at, e.created_at) END), ''),
  COALESCE(p.expire_since, ''), COALESCE(p.started_at, '')), '+' || p.expire_months || ' months')`
const EXPIRES_FROM = `loyalty_programs p JOIN loyalty_entries e ON e.tenant_id = p.tenant_id LEFT JOIN appointments a ON a.tenant_id = e.tenant_id AND a.id = e.appointment_id
  WHERE p.tenant_id = ?1 AND p.active = 1 AND p.expire_months IS NOT NULL`

/** The day the points go if nothing happens before. Null when they stay, or when there are none. */
export const expiryOf = (env: Env, tenantId: string, customerId: string): Promise<string | null> =>
  env.DB.prepare(`SELECT ${EXPIRES} AS at FROM ${EXPIRES_FROM} AND e.customer_id = ?2 GROUP BY e.customer_id HAVING SUM(e.points) > 0`).bind(tenantId, customerId).first<string>('at')

/**
 * Brings the ledger in line with the visits: adds points for new completed visits and referrals, and takes them back
 * when a visit turns out not to have happened. Visits change in many places (by hand, CSV, sync, undo), so this compares
 * instead of relying on each of them. Repeating it changes nothing. Without `ids` it covers everyone in the business
 * for whom something changed since the last time (customer_stats, migration 0010). Leaves the new balance there.
 */
export function settleStatements(env: Env, tenantId: string, ids: string[] | null): D1PreparedStatement[] {
  const wanted = ids && JSON.stringify(ids)
  const at = new Date().toISOString()
  // The plus signs make SQLite look up visits by customer instead of reading all since the start.
  // Two texts instead of one with OR: only then does SQLite read just the visits of these customers.
  const only = (column: string) => (ids ? `${column} IN (SELECT value FROM json_each(?3))` : `(?3 IS NULL AND ${column} IN (SELECT customer_id FROM customer_stats WHERE tenant_id = ?1 AND points_at <= ?2))`)
  const earned = `EXISTS (SELECT 1 FROM appointments a WHERE a.tenant_id = r.tenant_id AND a.customer_id = r.customer_id AND a.status = 'completed' AND a.start_at >= substr(r.created_at, 1, 10))`
  const run = (sql: string) => env.DB.prepare(sql).bind(tenantId, at, wanted)
  return [
    run(
      `INSERT INTO loyalty_entries (id, tenant_id, customer_id, kind, points, appointment_id, created_at)
       SELECT lower(hex(randomblob(16))), a.tenant_id, a.customer_id, 'visit', p.points_per_visit, a.id, ?2
       FROM loyalty_programs p JOIN appointments a ON a.tenant_id = p.tenant_id
       WHERE p.tenant_id = ?1 AND p.active = 1 AND +a.status = 'completed' AND a.customer_id IS NOT NULL AND +a.start_at >= p.started_at AND ${only('a.customer_id')}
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
    run(
      `INSERT INTO loyalty_entries (id, tenant_id, customer_id, kind, variant, points, created_at)
       SELECT lower(hex(randomblob(16))), ?1, x.customer_id, 'adjusted', 'expired', -x.points, ?2
       FROM (SELECT e.customer_id, SUM(e.points) AS points, ${EXPIRES} AS at FROM ${EXPIRES_FROM} AND ${only('e.customer_id')} GROUP BY e.customer_id HAVING SUM(e.points) > 0) x
       WHERE x.at <= ?2`,
    ),
    run(
      `UPDATE customer_stats SET points = COALESCE((SELECT SUM(e.points) FROM loyalty_entries e WHERE e.tenant_id = ?1 AND e.customer_id = customer_stats.customer_id), 0),
         points_at = COALESCE((SELECT ${EXPIRES} FROM ${EXPIRES_FROM} AND e.customer_id = customer_stats.customer_id GROUP BY e.customer_id HAVING SUM(e.points) > 0), '9999')
       WHERE tenant_id = ?1 AND ${only('customer_id')}`,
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

/** The personal page with points and rewards. Whoever has the link sees the first name and the points, nothing else. */
export async function cardUrl(env: Env, tenant: Tenant, customerId: string, knownVersion?: number): Promise<string> {
  const version = knownVersion ?? (await env.DB.prepare('SELECT card_version FROM customers WHERE tenant_id = ? AND id = ?').bind(tenant.id, customerId).first<number>('card_version')) ?? 0
  // Links from before versions existed have none and count as 0.
  return `${env.PUBLIC_ORIGIN}/p/${await signToken(env.APP_SECRET, 'loyalty_card', [tenant.id, customerId, ...(version ? [String(version)] : [])])}`
}

/** Whose card a link opens, also after two profiles were merged. Null once the link was replaced. */
export const cardHolder = ({ DB }: Env, [tenantId, customerId, version = '0']: string[]): Promise<string | null> =>
  DB.prepare(
    `SELECT id FROM customers WHERE tenant_id = ?1 AND id = ?2 AND card_version = ?3
     UNION ALL SELECT customer_id FROM customer_aliases WHERE tenant_id = ?1 AND old_id = ?2 AND card_version = ?3`,
  )
    .bind(tenantId, customerId, Number(version))
    .first<string>('id')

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
