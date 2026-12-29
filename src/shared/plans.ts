import { MODULE_KEYS, type ModuleKey } from './modules'

/**
 * What a business may use. The numbers are a proposal; prices and payment do not exist yet.
 * `pilot` has everything and no limits. It is what a business has while nobody has chosen a plan for it.
 */
export const PLAN_KEYS = ['pilot', 'free', 'starter', 'growth', 'pro'] as const
export type PlanKey = (typeof PLAN_KEYS)[number]
/** What an owner can ask for. */
export const OFFERED_PLANS = ['free', 'starter', 'growth', 'pro'] as const satisfies readonly PlanKey[]
export const DEFAULT_PLAN: PlanKey = 'pilot'
/** What remains when a plan has ended. */
export const FALLBACK_PLAN: PlanKey = 'free'

export interface PlanLimits {
  /** Null means no limit. */
  customers: number | null
  members: number | null
  messagesPerMonth: number | null
}
export interface Plan extends PlanLimits {
  modules: readonly ModuleKey[]
}

const BASE: ModuleKey[] = ['crm', 'consent', 'security', 'saas', 'qr', 'analytics']
const STARTER: ModuleKey[] = [...BASE, 'growth', 'care', 'rebook', 'feedback', 'reviews']
const GROWTH: ModuleKey[] = [...STARTER, 'loyalty', 'referral', 'sync']

export const PLANS: Record<PlanKey, Plan> = {
  pilot: { customers: null, members: null, messagesPerMonth: null, modules: MODULE_KEYS },
  free: { customers: 100, members: 2, messagesPerMonth: 100, modules: BASE },
  starter: { customers: 1000, members: 5, messagesPerMonth: 1000, modules: STARTER },
  growth: { customers: 10_000, members: 15, messagesPerMonth: 10_000, modules: GROWTH },
  pro: { customers: null, members: null, messagesPerMonth: 50_000, modules: MODULE_KEYS },
}

/** The plan that counts today. An ended plan becomes the free one; nothing is deleted. */
export const currentPlan = (plan: string | null, validUntil: string | null, now: string): PlanKey => {
  if (plan === null) return DEFAULT_PLAN
  if (validUntil !== null && validUntil <= now) return FALLBACK_PLAN
  return (PLAN_KEYS as readonly string[]).includes(plan) ? (plan as PlanKey) : FALLBACK_PLAN
}
