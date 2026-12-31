import { z } from 'zod'
import {
  ADMIN_PASSWORD_MIN,
  APPOINTMENT_STATUSES,
  BUSINESS_TYPES,
  CARE_KINDS,
  CHANNELS,
  COUNTRY_CODES,
  DAY_PARTS,
  LANGUAGES,
  PURPOSES,
  ROLES,
  SYNC_MODES,
} from './constants'
import { MODULE_KEYS } from './modules'
import { PAID_PLANS, PERIODS, PLAN_KEYS } from './plans'
import { isBirthday } from './domain/birthday'
import { isValidTimezone } from './domain/schedule'
import { segmentRulesSchema } from './domain/segments'
import { contentSchema } from './domain/templates'

const id = z.string().min(1).max(40)
const name = z.string().trim().min(1).max(100)
const iso = z.iso.datetime({ offset: true }).transform((v) => new Date(v).toISOString())
export const passwordSchema = z.string().min(10).max(200)
const language = z.enum(LANGUAGES)
/** From an authenticator app, or a longer recovery code. */
const code = z.string().trim().min(6).max(40)

export const businessSchema = z.object({
  name,
  businessType: z.enum(BUSINESS_TYPES),
  country: z.enum(COUNTRY_CODES),
  timezone: z.string().max(60).refine(isValidTimezone, 'invalid_timezone'),
  defaultLanguage: language,
})

/** The last part of the link a reseller shares. */
export const resellerCode = z.string().trim().regex(/^[\w-]{8,40}$/)
export const signupSchema = z.object({
  userName: name,
  email: z.string().max(254),
  password: passwordSchema,
  language,
  business: businessSchema,
  resellerCode: resellerCode.optional(),
})
/** What waits until the address is confirmed. */
export const pendingSignupSchema = signupSchema.omit({ email: true, password: true })
const token = z.string().min(20).max(100)
export const linkSchema = z.object({ token })
export const linkPasswordSchema = z.object({ token, password: z.string().max(200) })
export const adminSetupSchema = z.object({ token, name, email: z.string().max(254), password: passwordSchema.min(ADMIN_PASSWORD_MIN), language })
export const forgotSchema = z.object({ email: z.string().max(254) })
export const resetSchema = z.object({ token, password: passwordSchema, code: code.optional() })
export const loginSchema = z.object({ email: z.string().max(254), password: z.string().max(200), code: code.optional() })
export const passwordChangeSchema = z.object({ current: z.string().max(200), next: passwordSchema })
export const acceptInviteSchema = z.object({
  token: z.string().max(100),
  name: name.optional(),
  password: z.string().min(1).max(200),
  language: language.default('en'),
  code: code.optional(),
})
export const totpEnableSchema = z.object({ code })
export const reauthSchema = z.object({ password: z.string().max(200), code: code.optional() })
const birthday = z.string().refine(isBirthday, 'invalid_birthday')
export const mergeSchema = z.object({ otherId: id })
export const inviteSchema = z.object({ email: z.string().max(254), role: z.enum(ROLES) })

export const serviceSchema = z.object({
  name,
  returnIntervalDays: z.number().int().min(1).max(730).nullable(),
  active: z.boolean().default(true),
})
export const staffSchema = z.object({ name, active: z.boolean().default(true) })

export const customerSchema = z.object({
  firstName: name,
  lastName: z.string().trim().max(100).default(''),
  email: z.string().trim().max(254).default(''),
  phone: z.string().trim().max(40).default(''),
  language: language.nullable().default(null),
  preferredStaffId: id.nullable().default(null),
  birthday: birthday.nullable().default(null),
  notes: z.string().trim().max(2000).default(''),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  allowDuplicate: z.boolean().default(false),
})
export type CustomerInput = z.input<typeof customerSchema>

export const appointmentSchema = z.object({
  serviceId: id.nullable().default(null),
  staffId: id.nullable().default(null),
  startAt: iso,
  status: z.enum(APPOINTMENT_STATUSES),
})
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => {
  const t = Date.parse(`${v}T00:00:00Z`)
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(v)
}, 'invalid_date')
export const bookingRequestSchema = z.object({
  token: z.string().max(300),
  day,
  part: z.enum(DAY_PARTS),
  serviceId: id.nullable().default(null),
  note: z.string().trim().max(300).default(''),
})
export const bookingWithdrawSchema = z.object({ token: z.string().max(300) })
/** The team plans the visit at a moment of its own choice. */
export const planRequestSchema = appointmentSchema.omit({ status: true })
export const consentChangeSchema = z.object({
  channel: z.enum(CHANNELS),
  purpose: z.enum(PURPOSES),
  action: z.enum(['granted', 'withdrawn']),
  evidence: z.string().trim().min(3).max(500),
})

export const importPreviewSchema = z.object({
  kind: z.enum(['customers', 'appointments']),
  filename: z.string().trim().min(1).max(200),
  csv: z.string().min(1).max(1_000_000),
})
export const importCommitSchema = z.object({ duplicateStrategy: z.enum(['skip', 'update']) })

export const segmentSchema = z.object({ name, rules: segmentRulesSchema })

export const templateSchema = z.object({
  name,
  kind: z.enum(['campaign', 'pre_service', 'post_service', 'thank_you', 'rebook_reminder', 'feedback_request']),
  content: contentSchema,
})
export const campaignSchema = z.object({
  name,
  channel: z.enum(CHANNELS),
  rules: segmentRulesSchema,
  content: contentSchema,
  scheduledAt: iso.nullable().default(null),
  /** Share of the audience that gets no message, to compare with. */
  controlPercent: z.number().int().min(0).max(50).default(0),
})
export const careRuleSchema = z.object({
  kind: z.enum(CARE_KINDS),
  serviceId: id.nullable().default(null),
  channel: z.enum(CHANNELS),
  offsetHours: z.number().int().min(0).max(720),
  content: contentSchema,
})

export const checkinSchema = z.object({
  firstName: name,
  lastName: z.string().trim().max(100).default(''),
  email: z.string().trim().max(254).default(''),
  phone: z.string().trim().max(40).default(''),
  language,
  marketingChannels: z.array(z.enum(CHANNELS)).max(3).default([]),
  referralCode: z.string().max(20).nullable().default(null),
})
export const optOutSchema = z.object({ contact: z.string().trim().min(3).max(254) })
export const preferencesSchema = z.object({
  token: z.string().max(400),
  marketing: z.partialRecord(z.enum(CHANNELS), z.boolean()),
})
export const feedbackSchema = z.object({
  token: z.string().max(400),
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(2000).default(''),
})
export const feedbackFollowUpSchema = z.object({
  assignedTo: id.nullable(),
  note: z.string().trim().max(1000),
  handled: z.boolean(),
})

export const feedbackAnswerSchema = z.object({ channel: z.enum(CHANNELS), text: z.string().trim().min(1).max(2000) })

const requestId = z.uuid()
export const loyaltyProgramSchema = z.object({
  active: z.boolean(),
  pointsPerVisit: z.number().int().min(1).max(1000),
  referralPoints: z.number().int().min(0).max(10_000),
  /** 0 = points stay for good. */
  expireMonths: z.number().int().min(0).max(60).default(0),
})
export const rewardSchema = z.object({ name, points: z.number().int().min(1).max(100_000), active: z.boolean().default(true) })
export const redeemSchema = z.object({ rewardId: id, requestId })
export const loyaltyAdjustSchema = z.object({
  points: z.number().int().min(-100_000).max(100_000).refine((v) => v !== 0),
  note: z.string().trim().min(3).max(200),
  requestId,
})
export const syncModeSchema = z.object({ mode: z.enum(SYNC_MODES) })

const cents = z.number().int().min(0).max(10_000_000)
const limit = (min: number) => z.number().int().min(min).max(10_000_000).nullable()
export const planEntrySchema = z.object({
  priceMonth: cents,
  priceYear: z.number().int().min(0).max(100_000_000).nullable(),
  customers: limit(1),
  members: limit(1),
  messagesPerMonth: limit(0),
  modules: z.array(z.enum(MODULE_KEYS as [string, ...string[]])).max(40),
  offered: z.boolean(),
  revision: z.number().int(),
})
export const trialSchema = z.object({ plan: z.enum(PAID_PLANS).nullable(), days: z.number().int().min(1).max(365) })
export const setPlanSchema = z.object({
  plan: z.enum(PLAN_KEYS),
  validUntil: z.iso.date().nullable(),
  period: z.enum(PERIODS).default('month'),
  /** Null: the price of the list. */
  price: z.number().int().min(0).max(100_000_000).nullable().default(null),
  trial: z.boolean().default(false),
})
export const resellerSchema = z.object({
  name,
  status: z.enum(['active', 'suspended']).default('active'),
  commissionPercent: z.number().int().min(0).max(100),
  commissionMonths: z.number().int().min(0).max(120),
})
