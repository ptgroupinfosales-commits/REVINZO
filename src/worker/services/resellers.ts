import { commission, currentPlan, type Period } from '../../shared/plans'
import type { Env } from '../env'

export const findReseller = (env: Env, code: string) =>
  env.DB.prepare(`SELECT id, name FROM resellers WHERE code = ? AND status = 'active'`).bind(code).first<{ id: string; name: string }>()

/** Changes nothing while the business still belongs to a reseller. Coming back to the same one keeps the first date. */
export const linkStatement = (env: Env, tenantId: string, code: string, at: string) =>
  env.DB.prepare(
    `INSERT INTO reseller_businesses (tenant_id, reseller_id, linked_at) SELECT ?1, id, ?3 FROM resellers WHERE code = ?2 AND status = 'active'
     ON CONFLICT (tenant_id) DO UPDATE SET linked_at = CASE WHEN reseller_id = excluded.reseller_id THEN linked_at ELSE excluded.linked_at END, reseller_id = excluded.reseller_id, left_at = NULL
     WHERE left_at IS NOT NULL`,
  ).bind(tenantId, code, at)
export const unlinkStatement = (env: Env, tenantId: string) =>
  env.DB.prepare('UPDATE reseller_businesses SET left_at = ? WHERE tenant_id = ? AND left_at IS NULL').bind(new Date().toISOString(), tenantId)

interface Row { tenant_id: string; name: string; status: string; linked_at: string; plan: string | null; valid_until: string | null; price: number | null; period: Period | null; trial: number | null; own: number }

/** Everything a reseller may know about a business. No customers, no messages, nobody of the team. */
export async function resellerBusinesses(env: Env, r: { id: string; percent: number; months: number }) {
  const now = new Date()
  const at = now.toISOString()
  const { results } = await env.DB.prepare(
    `SELECT b.tenant_id, t.name, t.status, b.linked_at, s.plan, s.valid_until, s.price, s.period, s.trial,
       EXISTS (SELECT 1 FROM reseller_users u JOIN memberships m ON m.user_id = u.user_id WHERE u.reseller_id = b.reseller_id AND m.tenant_id = b.tenant_id AND m.role = 'owner') AS own
     FROM reseller_businesses b JOIN tenants t ON t.id = b.tenant_id LEFT JOIN subscriptions s ON s.tenant_id = b.tenant_id
     WHERE b.reseller_id = ? AND b.left_at IS NULL ORDER BY t.name COLLATE NOCASE, b.tenant_id LIMIT 500`,
  ).bind(r.id).all<Row>()
  return results.map((b) => {
    const plan = currentPlan(b.plan, b.valid_until, at)
    const running = plan === b.plan
    const row = { plan, price: running ? b.price : null, period: b.period ?? 'month', trial: running && b.trial === 1, active: b.status === 'active', linkedAt: b.linked_at, own: b.own === 1 }
    return { id: b.tenant_id, name: b.name, ...row, validUntil: b.valid_until, commission: commission(row, r, now) }
  })
}
