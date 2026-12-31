import type { ModuleKey } from '../../shared/modules'
import { CORE_MODULES, currentPlan, PILOT, type CatalogEntry, type Period, type Plan, type PlanKey } from '../../shared/plans'
import type { Env } from '../env'
import { ApiError } from '../lib/errors'

interface CatalogRow { plan: CatalogEntry['plan']; price_month: number; price_year: number | null; customers: number | null; members: number | null; messages_per_month: number | null; modules: string; offered: number; revision: number }
const withCore = (modules: string): ModuleKey[] => [...CORE_MODULES, ...(JSON.parse(modules) as ModuleKey[])]
export const toEntry = (r: CatalogRow): CatalogEntry => ({
  plan: r.plan, priceMonth: r.price_month, priceYear: r.price_year, customers: r.customers, members: r.members, messagesPerMonth: r.messages_per_month,
  modules: withCore(r.modules), offered: r.offered === 1, revision: r.revision,
})
export const catalogStatement = (env: Env) => env.DB.prepare(`SELECT * FROM plan_catalog ORDER BY CASE plan WHEN 'free' THEN 0 WHEN 'starter' THEN 1 WHEN 'growth' THEN 2 ELSE 3 END`)
export const loadCatalog = async (env: Env): Promise<CatalogEntry[]> => (await catalogStatement(env).all<CatalogRow>()).results.map(toEntry)

export interface Subscription {
  key: PlanKey
  plan: Plan
  validUntil: string | null
  /** The plan that was chosen when it has ended meanwhile. */
  ended: PlanKey | null
  requestedPlan: PlanKey | null
  requestedPeriod: Period
  /** Agreed price in cents per period. Null when nobody has agreed one. */
  price: number | null
  period: Period
  trial: boolean
}
interface Row {
  plan: PlanKey | null
  valid_until: string | null
  requested_plan: PlanKey | null
  requested_period: Period
  price: number | null
  period: Period
  trial: number
  now: string
  customers: number | null
  members: number | null
  messages_per_month: number | null
  /** Null for the pilot, which has no row in the catalogue. */
  modules: string | null
}

/** The subscription together with the limits that count today. */
export const subscriptionStatement = (env: Env, tenantId: string) =>
  env.DB.prepare(
    `SELECT s.plan, s.valid_until, s.requested_plan, s.requested_period, s.price, s.period, s.trial, ?2 AS now, p.customers, p.members, p.messages_per_month, p.modules
     FROM subscriptions s LEFT JOIN plan_catalog p ON p.plan = CASE WHEN s.valid_until <= ?2 THEN 'free' ELSE s.plan END WHERE s.tenant_id = ?1`,
  ).bind(tenantId, new Date().toISOString())

export function toSubscription(row: Row | null | undefined): Subscription {
  if (!row) return { key: 'pilot', plan: PILOT, validUntil: null, ended: null, requestedPlan: null, requestedPeriod: 'month', price: null, period: 'month', trial: false }
  const key = currentPlan(row.plan, row.valid_until, row.now)
  return {
    key,
    plan: row.modules === null ? PILOT : { customers: row.customers, members: row.members, messagesPerMonth: row.messages_per_month, modules: withCore(row.modules) },
    validUntil: row.valid_until,
    ended: row.plan && row.valid_until && row.valid_until <= row.now ? row.plan : null,
    requestedPlan: row.requested_plan,
    requestedPeriod: row.requested_period,
    price: row.price,
    period: row.period,
    trial: row.trial === 1,
  }
}
export const loadSubscription = async (env: Env, tenantId: string): Promise<Subscription> => toSubscription(await subscriptionStatement(env, tenantId).first<Row>())

/**
 * What a new business starts with, when an administrator chose a trial. Runs in the same batch as the business.
 * One person gets one trial: their next business starts on the free plan.
 */
export const trialStatements = (env: Env, tenantId: string, userId: string, at: string) => [
  env.DB.prepare(
    `INSERT INTO subscriptions (tenant_id, plan, valid_until, price, trial, updated_at)
     SELECT ?1, CASE WHEN u.trial_at IS NULL THEN p.trial_plan ELSE 'free' END,
       CASE WHEN u.trial_at IS NULL THEN strftime('%Y-%m-%dT00:00:00.000Z', ?2, '+' || (p.trial_days + 1) || ' days') END, 0, u.trial_at IS NULL, ?2
     FROM platform_state p JOIN users u ON u.id = ?3 WHERE p.id = 1 AND p.trial_plan IS NOT NULL`,
  ).bind(tenantId, at, userId),
  env.DB.prepare('UPDATE users SET trial_at = ?1 WHERE id = ?2 AND trial_at IS NULL AND EXISTS (SELECT 1 FROM subscriptions WHERE tenant_id = ?3 AND trial = 1)').bind(at, userId, tenantId),
]

/** A trigger refuses what is over the limit even when two people save at the same moment (migration 0014). */
export const limitError = (error: unknown): ApiError | null => {
  const code = /plan_(customers|members)_full/.exec(String(error))?.[0]
  return code ? new ApiError(409, code) : null
}

/** How many more customers fit. Triggers keep the number. */
export async function customersLeft(env: Env, tenantId: string): Promise<number> {
  const max = (await loadSubscription(env, tenantId)).plan.customers
  if (max === null) return Infinity
  const n = await env.DB.prepare('SELECT customers AS n FROM data_versions WHERE tenant_id = ?').bind(tenantId).first<number>('n')
  return Math.max(0, max - (n ?? 0))
}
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

/** What the plan allows, how much of it is used, and what else there is. Totals only. */
export async function planView(env: Env, tenantId: string) {
  const now = new Date()
  const [row, used, catalog, reseller, months] = (await env.DB.batch([
    subscriptionStatement(env, tenantId),
    env.DB.prepare(
      `SELECT COALESCE((SELECT customers FROM data_versions WHERE tenant_id = ?1), 0) AS customers, (SELECT COUNT(*) FROM memberships WHERE tenant_id = ?1) AS members,
         COALESCE((SELECT messages FROM usage_months WHERE tenant_id = ?1 AND month = ?2), 0) AS messagesPerMonth`,
    ).bind(tenantId, monthOf(now)),
    catalogStatement(env),
    env.DB.prepare('SELECT r.name FROM reseller_businesses b JOIN resellers r ON r.id = b.reseller_id WHERE b.tenant_id = ? AND b.left_at IS NULL').bind(tenantId),
    env.DB.prepare('SELECT month, messages FROM usage_months WHERE tenant_id = ? AND month < ? ORDER BY month DESC LIMIT 6').bind(tenantId, monthOf(now)),
  ])) as [D1Result<Row>, D1Result<{ customers: number; members: number; messagesPerMonth: number }>, D1Result<CatalogRow>, D1Result<{ name: string }>, D1Result<{ month: string; messages: number }>]
  const { key, plan, ...rest } = toSubscription(row.results[0])
  return {
    plan: key,
    limits: { customers: plan.customers, members: plan.members, messagesPerMonth: plan.messagesPerMonth },
    ...rest,
    used: used.results[0]!,
    // The present plan stays visible when it is no longer offered.
    plans: catalog.results.map(toEntry).filter((p) => p.offered || p.plan === key),
    reseller: reseller.results[0]?.name ?? null,
    /** Before this month, newest first. Months without messages have no row. */
    months: months.results,
  }
}
