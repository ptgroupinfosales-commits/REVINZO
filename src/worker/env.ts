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
  /** Which Cloudflare Workers plan the account has. Decides how much one job run may do. */
  WORKER_PLAN?: string
  /** 'mock' (default) contacts nobody. 'brevo' needs all values below. */
  EMAIL_PROVIDER?: string
  BREVO_API_KEY?: string
  EMAIL_SENDER_ADDRESS?: string
  EMAIL_SENDER_NAME?: string
  /** Only the exact text "true" sends real email. Otherwise Brevo checks the request and drops it. */
  EMAIL_LIVE?: string
  /** Outside production real email only goes to these addresses, separated by commas. */
  EMAIL_ALLOWED_RECIPIENTS?: string
  /** Messages to customers. 'mock' (default) contacts nobody. Anything else is refused by `providers/registry.ts` today. */
  MESSAGE_PROVIDER?: string
  MESSAGES_LIVE?: string
  MESSAGE_ALLOWED_RECIPIENTS?: string
  TWILIO_ACCOUNT_SID?: string
  TWILIO_KEY_SID?: string
  TWILIO_KEY_SECRET?: string
  TWILIO_SERVICE_SID?: string
  /** TEST only: testers enter this once per device before anything else works. */
  TEST_ACCESS_CODE?: string
}

export interface User {
  id: string
  email: string
  name: string
  language: Language
  isPlatformAdmin: boolean
  twoStep: boolean
  emailVerified: boolean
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
    reseller: { id: string; name: string; code: string; percent: number; months: number }
    csrfToken: string
    /** Set by requireTenant. */
    tenant: Tenant
    role: Role
    modules: Record<ModuleKey, boolean>
  }
}
