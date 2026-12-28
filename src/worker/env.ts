import type { Role } from '../shared/constants'
import type { ModuleKey } from '../shared/modules'
import type { TenantSettings } from '../shared/settings'
import type { Language, Country, BusinessType, SyncMode } from '../shared/constants'

export interface Env {
  DB: D1Database
  /** At least 32 characters. Signs unsubscribe/feedback links and hashes suppressed addresses. */
  APP_SECRET: string
  APP_ENV: 'local' | 'test' | 'production'
  SIGNUP_ENABLED: string
  /** Used for every link we generate, so a forged Host header cannot influence them. */
  PUBLIC_ORIGIN: string
}

export interface User {
  id: string
  email: string
  name: string
  language: Language
  isPlatformAdmin: boolean
}

export interface Tenant {
  id: string
  name: string
  businessType: BusinessType
  country: Country
  timezone: string
  defaultLanguage: Language
  status: 'active' | 'suspended'
  onboardedAt: string | null
  sendingPaused: boolean
  syncMode: SyncMode
  settings: TenantSettings
}

export interface AppContext {
  Bindings: Env
  Variables: {
    user: User
    tokenHash: string
    csrfToken: string
    /** Set by requireTenant. */
    tenant: Tenant
    role: Role
    modules: Record<ModuleKey, boolean>
  }
}
