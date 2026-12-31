import { isBuilt, MODULE_KEYS, moduleDef, type ModuleKey } from './modules'

/**
 * Plans a business can have. Prices and limits are in the table `plan_catalog`, where a platform administrator changes them.
 * `pilot` has everything and no limits. It is what a business has while nobody has chosen a plan for it.
 */
export const PLAN_KEYS = ['pilot', 'free', 'starter', 'growth', 'pro'] as const
export type PlanKey = (typeof PLAN_KEYS)[number]
/** Plans with a row in the catalogue. */
export const CATALOG_PLANS = ['free', 'starter', 'growth', 'pro'] as const satisfies readonly PlanKey[]
export type CatalogPlan = (typeof CATALOG_PLANS)[number]
export const PAID_PLANS = ['starter', 'growth', 'pro'] as const satisfies readonly PlanKey[]
export const PERIODS = ['month', 'year'] as const
export type Period = (typeof PERIODS)[number]
export const DEFAULT_PLAN: PlanKey = 'pilot'
/** What remains when a plan has ended. */
export const FALLBACK_PLAN: PlanKey = 'free'
export const CURRENCY = 'EUR'
/** From this many days before the end, owner and administrator see that a plan ends. */
export const ENDING_DAYS = 14

export interface PlanLimits {
  /** Null means no limit. */
  customers: number | null
  members: number | null
  messagesPerMonth: number | null
}
export const LIMIT_KEYS = ['customers', 'members', 'messagesPerMonth'] as const satisfies readonly (keyof PlanLimits)[]
export interface Plan extends PlanLimits {
  modules: readonly ModuleKey[]
}
export interface CatalogEntry extends Plan {
  plan: CatalogPlan
  /** Cents without VAT. Provisional: nothing is charged. */
  priceMonth: number
  /** Null: not offered per year. */
  priceYear: number | null
  offered: boolean
  /** Rises with every change, so two administrators do not overwrite each other. */
  revision: number
}

/** Core modules belong to every plan; modules that are not built cannot be part of one. */
export const CORE_MODULES = MODULE_KEYS.filter((k) => moduleDef(k).core)
export const PLAN_MODULES = MODULE_KEYS.filter((k) => !moduleDef(k).core && isBuilt(k))

export const PILOT: Plan = { customers: null, members: null, messagesPerMonth: null, modules: MODULE_KEYS }

/** The plan that counts today. An ended plan becomes the free one; nothing is deleted. */
export const currentPlan = (plan: string | null, validUntil: string | null, now: string): PlanKey => {
  if (plan === null) return DEFAULT_PLAN
  if (validUntil !== null && validUntil <= now) return FALLBACK_PLAN
  return (PLAN_KEYS as readonly string[]).includes(plan) ? (plan as PlanKey) : FALLBACK_PLAN
}

export const perMonth = (price: number, period: Period): number => (period === 'year' ? price / 12 : price)

/** Modules a plan needs besides the chosen ones, for example loyalty for referral. */
export const missingModules = (modules: readonly ModuleKey[]): ModuleKey[] => {
  const all = new Set<string>([...CORE_MODULES, ...modules])
  return [...new Set(modules.flatMap((m) => moduleDef(m).dependsOn))].filter((d) => !all.has(d)) as ModuleKey[]
}

export interface CommissionInput {
  plan: PlanKey
  /** Agreed price per period, in cents. */
  price: number | null
  period: Period
  trial: boolean
  active: boolean
  linkedAt: string
  /** Somebody of the reseller owns this business. */
  own: boolean
}
/** Cents per month, as an orientation. Nothing is paid out. */
export function commission(b: CommissionInput, r: { percent: number; months: number }, now: Date): number {
  if (b.own || b.trial || !b.active || !b.price || !(PAID_PLANS as readonly string[]).includes(b.plan)) return 0
  const end = new Date(b.linkedAt)
  const day = end.getUTCDate()
  end.setUTCMonth(end.getUTCMonth() + r.months)
  // The 31st plus one month is the last day of a shorter month, not a day in the month after it.
  if (end.getUTCDate() !== day) end.setUTCDate(0)
  return now < end ? Math.round((perMonth(b.price, b.period) * r.percent) / 100) : 0
}
