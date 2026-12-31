export const LANGUAGES = ['vi', 'en', 'nl', 'sk'] as const
export type Language = (typeof LANGUAGES)[number]
/** For dates and numbers. Our market writes the day first, also in English. */
export const LOCALES: Record<Language, string> = { vi: 'vi', en: 'en-GB', nl: 'nl', sk: 'sk' }

export const CHANNELS = ['email', 'sms', 'whatsapp'] as const
export type Channel = (typeof CHANNELS)[number]

export const PURPOSES = ['marketing', 'transactional'] as const
export type Purpose = (typeof PURPOSES)[number]

export const ROLES = ['owner', 'manager', 'staff'] as const
export type Role = (typeof ROLES)[number]

export const BUSINESS_TYPES = ['salon', 'nails', 'spa', 'barbershop', 'restaurant', 'retail', 'other'] as const
export type BusinessType = (typeof BUSINESS_TYPES)[number]

export const APPOINTMENT_STATUSES = ['booked', 'completed', 'cancelled', 'no_show'] as const
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number]

export const SYNC_MODES = ['standalone', 'csv', 'abookbeauty_mock'] as const
export type SyncMode = (typeof SYNC_MODES)[number]

export const CARE_KINDS = ['pre_service', 'post_service', 'thank_you', 'rebook_reminder', 'feedback_request', 'win_back', 'birthday'] as const
export type CareKind = (typeof CARE_KINDS)[number]
/** Chosen by looking at the customer. The others belong to one visit. */
export const isPerCustomer = (kind: CareKind): boolean => kind === 'rebook_reminder' || kind === 'win_back' || kind === 'birthday'
/** What a message can be about. An answer to feedback is written by hand for one person. */
export type MessageKind = 'campaign' | CareKind | 'feedback_answer'
export type TemplateKind = 'campaign' | CareKind

/**
 * Service instructions are part of delivering the booked service. Everything else is treated as
 * marketing, the stricter category, and needs an explicit opt-in.
 */
export const CARE_PURPOSE: Record<CareKind, Purpose> = {
  pre_service: 'transactional',
  post_service: 'transactional',
  thank_you: 'marketing',
  rebook_reminder: 'marketing',
  feedback_request: 'marketing',
  win_back: 'marketing',
  birthday: 'marketing',
}

/** Calling codes used to read phone numbers written in national format. */
export const COUNTRIES = {
  NL: '31',
  BE: '32',
  DE: '49',
  SK: '421',
  CZ: '420',
  AT: '43',
  FR: '33',
  GB: '44',
  US: '1',
  VN: '84',
} as const
export type Country = keyof typeof COUNTRIES
export const COUNTRY_CODES = Object.keys(COUNTRIES) as [Country, ...Country[]]

export const DAY_MS = 86_400_000
export const HOUR_MS = 3_600_000

/** Shortest password of a platform administrator. They reach every business, so theirs is longer. */
/** When a customer would like to come. */
export const DAY_PARTS = ['any', 'morning', 'afternoon', 'evening'] as const
export type DayPart = (typeof DAY_PARTS)[number]
export const ADMIN_PASSWORD_MIN = 14
