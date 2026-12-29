/**
 * The full product catalogue. `status` is the honest implementation state:
 *  - available: the V1 scope works end to end
 *  - partial:   a useful part works; `docs/ROADMAP.md` says what is missing
 *  - planned:   not built. The server refuses to enable it.
 */
export type ModuleStatus = 'available' | 'partial' | 'planned'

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
  fill: { number: 4, name: 'Smart Fill', status: 'planned', dependsOn: ['sync', 'growth'] },
  recovery: { number: 5, name: 'Smart Recovery', status: 'planned', dependsOn: ['sync', 'consent'] },
  confirm: { number: 6, name: 'Smart Confirm', status: 'planned', dependsOn: ['sync', 'inbox'] },
  care: { number: 7, name: 'Smart Care', status: 'available', dependsOn: ['crm', 'consent'] },
  feedback: { number: 8, name: 'Smart Feedback', status: 'partial', dependsOn: ['care'] },
  reviews: { number: 9, name: 'Smart Reviews', status: 'partial', dependsOn: ['feedback'] },
  loyalty: { number: 10, name: 'Smart Loyalty', status: 'available', dependsOn: ['crm', 'qr'] },
  qr: { number: 11, name: 'Smart QR', status: 'available', dependsOn: ['crm', 'consent'] },
  wallet: { number: 12, name: 'Smart Wallet', status: 'planned', dependsOn: ['loyalty'] },
  referral: { number: 13, name: 'Smart Referral', status: 'available', dependsOn: ['qr', 'loyalty'] },
  inbox: { number: 14, name: 'Smart Inbox', status: 'planned', dependsOn: ['channel'] },
  assistant: { number: 15, name: 'AI Assistant', status: 'planned', dependsOn: ['growth', 'inbox'] },
  channel: { number: 16, name: 'Smart Channel', status: 'planned', dependsOn: ['consent'] },
  consent: { number: 17, name: 'Consent Center', status: 'available', dependsOn: ['crm'], core: true },
  analytics: { number: 18, name: 'Analytics', status: 'available', dependsOn: ['crm'] },
  sync: { number: 19, name: 'Smart Sync', status: 'partial', dependsOn: ['crm'] },
  security: { number: 20, name: 'Security Control', status: 'available', dependsOn: [], core: true },
  saas: { number: 21, name: 'SaaS Management', status: 'partial', dependsOn: [], core: true },
  whitelabel: { number: 22, name: 'White Label', status: 'planned', dependsOn: ['saas'] },
} as const satisfies Record<string, ModuleDefinition>

export type ModuleKey = keyof typeof MODULES
export const MODULE_KEYS = Object.keys(MODULES) as ModuleKey[]
export const moduleDef = (key: ModuleKey): ModuleDefinition => MODULES[key]

/** Built modules are on unless switched off; planned modules are always off. */
export function resolveModules(overrides: Partial<Record<string, boolean>>): Record<ModuleKey, boolean> {
  const result = {} as Record<ModuleKey, boolean>
  for (const key of MODULE_KEYS) {
    const def = moduleDef(key)
    result[key] = def.status !== 'planned' && (def.core === true || overrides[key] !== false)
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
