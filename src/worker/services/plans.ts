import { currentPlan, PLANS, type Plan, type PlanKey } from '../../shared/plans'
import type { Env } from '../env'
import { ApiError } from '../lib/errors'

export interface Subscription {
  key: PlanKey
  plan: Plan
  validUntil: string | null
  /** The plan that was chosen when it has ended meanwhile. */
  ended: PlanKey | null
  requestedPlan: PlanKey | null
}
interface Row { plan: PlanKey | null; valid_until: string | null; requested_plan: PlanKey | null }

export const subscriptionStatement = (env: Env, tenantId: string) => env.DB.prepare('SELECT plan, valid_until, requested_plan FROM subscriptions WHERE tenant_id = ?').bind(tenantId)

export function toSubscription(row: Row | null | undefined): Subscription {
  const key = currentPlan(row?.plan ?? null, row?.valid_until ?? null, new Date().toISOString())
  return { key, plan: PLANS[key], validUntil: row?.valid_until ?? null, ended: row?.plan && row.valid_until && row.valid_until <= new Date().toISOString() ? row.plan : null, requestedPlan: row?.requested_plan ?? null }
}
export const loadSubscription = async (env: Env, tenantId: string): Promise<Subscription> => toSubscription(await subscriptionStatement(env, tenantId).first<Row>())

/** How many more customers fit. Counts no further than the limit. */
export async function customersLeft(env: Env, tenantId: string): Promise<number> {
  const max = (await loadSubscription(env, tenantId)).plan.customers
  if (max === null) return Infinity
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM (SELECT 1 FROM customers WHERE tenant_id = ? LIMIT ?)').bind(tenantId, max).first<number>('n')
  return Math.max(0, max - (n ?? 0))
}
/** Two requests at the same moment can go one over the limit. That is a matter of price, not of safety. */
export async function assertCustomersLeft(env: Env, tenantId: string, wanted = 1): Promise<void> {
  if (wanted > 0 && (await customersLeft(env, tenantId)) < wanted) throw new ApiError(409, 'plan_customers_full')
}

/** Open invitations count when a new one is made, so nobody receives a link that cannot work. */
export async function assertMemberLeft(env: Env, tenantId: string, invited: { email: string } | null): Promise<void> {
  const max = (await loadSubscription(env, tenantId)).plan.members
  if (max === null) return
  const n = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM memberships WHERE tenant_id = ?1)
       + CASE WHEN ?2 IS NULL THEN 0 ELSE (SELECT COUNT(*) FROM invitations WHERE tenant_id = ?1 AND accepted_at IS NULL AND expires_at > ?3 AND email <> ?2) END AS n`,
  ).bind(tenantId, invited?.email ?? null, new Date().toISOString()).first<number>('n')
  if ((n ?? 0) >= max) throw new ApiError(409, 'plan_members_full')
}

const monthOf = (now: Date) => now.toISOString().slice(0, 7)
export const usedMessages = async (env: Env, tenantId: string, now: Date): Promise<number> =>
  (await env.DB.prepare('SELECT messages FROM usage_months WHERE tenant_id = ? AND month = ?').bind(tenantId, monthOf(now)).first<number>('messages')) ?? 0

/** Messages over the limit stay in the queue. They go out next month or after a change of plan, or expire like any other. */
export async function messagesLeftThisMonth(env: Env, tenantId: string, now: Date): Promise<number> {
  const max = (await loadSubscription(env, tenantId)).plan.messagesPerMonth
  return max === null ? Infinity : Math.max(0, max - (await usedMessages(env, tenantId, now)))
}
export const countMonthStatement = (env: Env, tenantId: string, now: Date, sent: number) =>
  env.DB.prepare('INSERT INTO usage_months (tenant_id, month, messages) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET messages = messages + excluded.messages').bind(tenantId, monthOf(now), sent)

/** What the plan allows and how much of it is used. Totals only. */
export async function planView(env: Env, tenantId: string) {
  const now = new Date()
  const [row, used] = (await env.DB.batch([
    subscriptionStatement(env, tenantId),
    env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM customers WHERE tenant_id = ?1) AS customers, (SELECT COUNT(*) FROM memberships WHERE tenant_id = ?1) AS members,
         COALESCE((SELECT messages FROM usage_months WHERE tenant_id = ?1 AND month = ?2), 0) AS messagesPerMonth`,
    ).bind(tenantId, monthOf(now)),
  ])) as [D1Result<Row>, D1Result<{ customers: number; members: number; messagesPerMonth: number }>]
  const { key, validUntil, ended, requestedPlan } = toSubscription(row.results[0])
  return { plan: key, validUntil, ended, requestedPlan, used: used.results[0]! }
}
