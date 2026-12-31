/**
 * The full product catalogue. `status` is the honest implementation state:
 *  - available: the V1 scope works end to end
 *  - partial:   a useful part works; `docs/ROADMAP.md` says what is missing
 *  - simulated: not built. TEST and local show a simulation with invented people, see `domain/lab.ts`.
 *  - planned:   not built, and nothing to see.
 * The server refuses to enable the last two.
 */
export type ModuleStatus = 'available' | 'partial' | 'simulated' | 'planned'

export interface ModuleDefinition {
  number: number
  name: string
  status: ModuleStatus
  dependsOn: readonly string[]
  /** Core modules cannot be switched off. */
  core?: boolean
}

export const MODULES = {
  crm: { number: 1, name: 'Customer CRM', status: 'available', dependsOn: [], core: true },
  growth: { number: 2, name: 'Growth Manager', status: 'available', dependsOn: ['crm'] },
  rebook: { number: 3, name: 'Smart Rebook', status: 'partial', dependsOn: ['growth', 'care'] },
  fill: { number: 4, name: 'Smart Fill', status: 'simulated', dependsOn: ['sync', 'growth'] },
  recovery: { number: 5, name: 'Smart Recovery', status: 'simulated', dependsOn: ['sync', 'consent'] },
  confirm: { number: 6, name: 'Smart Confirm', status: 'simulated', dependsOn: ['sync', 'inbox'] },
  care: { number: 7, name: 'Smart Care', status: 'available', dependsOn: ['crm', 'consent'] },
  feedback: { number: 8, name: 'Smart Feedback', status: 'partial', dependsOn: ['care'] },
  reviews: { number: 9, name: 'Smart Reviews', status: 'partial', dependsOn: ['feedback'] },
  loyalty: { number: 10, name: 'Smart Loyalty', status: 'available', dependsOn: ['crm', 'qr'] },
  qr: { number: 11, name: 'Smart QR', status: 'available', dependsOn: ['crm', 'consent'] },
  wallet: { number: 12, name: 'Smart Wallet', status: 'simulated', dependsOn: ['loyalty'] },
  referral: { number: 13, name: 'Smart Referral', status: 'available', dependsOn: ['qr', 'loyalty'] },
  inbox: { number: 14, name: 'Smart Inbox', status: 'simulated', dependsOn: ['channel'] },
  assistant: { number: 15, name: 'AI Assistant', status: 'simulated', dependsOn: ['growth', 'inbox'] },
  channel: { number: 16, name: 'Smart Channel', status: 'simulated', dependsOn: ['consent'] },
  consent: { number: 17, name: 'Consent Center', status: 'available', dependsOn: ['crm'], core: true },
  analytics: { number: 18, name: 'Analytics', status: 'available', dependsOn: ['crm'] },
  sync: { number: 19, name: 'Smart Sync', status: 'partial', dependsOn: ['crm'] },
  security: { number: 20, name: 'Security Control', status: 'available', dependsOn: [], core: true },
  saas: { number: 21, name: 'SaaS Management', status: 'partial', dependsOn: [], core: true },
  whitelabel: { number: 22, name: 'White Label', status: 'simulated', dependsOn: ['saas'] },
} as const satisfies Record<string, ModuleDefinition>

export type ModuleKey = keyof typeof MODULES
export const MODULE_KEYS = Object.keys(MODULES) as ModuleKey[]
export const moduleDef = (key: ModuleKey): ModuleDefinition => MODULES[key]
export const isBuilt = (key: ModuleKey): boolean => moduleDef(key).status === 'available' || moduleDef(key).status === 'partial'
/** Production has no simulations. */
export const moduleInfo = (key: ModuleKey, production: boolean): ModuleDefinition => ({ ...moduleDef(key), ...(production && moduleDef(key).status === 'simulated' ? { status: 'planned' } : {}) })

/** Built modules in the plan are on unless switched off; modules that are not built are always off. */
export function resolveModules(overrides: Partial<Record<string, boolean>>, plan: readonly ModuleKey[] = MODULE_KEYS): Record<ModuleKey, boolean> {
  const result = {} as Record<ModuleKey, boolean>
  for (const key of MODULE_KEYS) {
    const def = moduleDef(key)
    result[key] = isBuilt(key) && (def.core === true || (plan.includes(key) && overrides[key] !== false))
  }
  // Switching a module off also switches off what is built on it.
  let changed = true
  while (changed) {
    changed = false
    for (const key of MODULE_KEYS) {
      if (result[key] && moduleDef(key).dependsOn.some((d) => !result[d as ModuleKey])) {
        result[key] = false
        changed = true
      }
    }
  }
  return result
}
