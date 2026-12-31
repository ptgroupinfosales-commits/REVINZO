import { z } from 'zod'

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
/** Only http(s): blocks javascript: and data: links on public pages. */
export const httpUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    if (v === '') return true
    try {
      return ['http:', 'https:'].includes(new URL(v).protocol)
    } catch {
      return false
    }
  }, 'invalid_url')

export const settingsSchema = z.object({
  retention: z
    .object({
      /** Fallback when neither the customer's history nor the service gives an interval. */
      defaultIntervalDays: z.number().int().min(1).max(730).default(42),
      /** Gaps between visits needed before a customer's own rhythm is used. */
      personalMinGaps: z.number().int().min(2).max(10).default(3),
      /** Start recommending this many days before the expected return. */
      leadDays: z.number().int().min(0).max(30).default(3),
      inactiveAfterDays: z.number().int().min(14).max(1095).default(90),
      inactiveMultiplier: z.number().min(1.2).max(10).default(2),
    })
    .prefault({}),
  messaging: z
    .object({
      quietHoursEnabled: z.boolean().default(true),
      quietStart: time.default('20:00'),
      quietEnd: time.default('09:00'),
      marketingMax: z.number().int().min(1).max(30).default(2),
      marketingPeriodDays: z.number().int().min(1).max(90).default(30),
      transactionalRequiresConsent: z.boolean().default(false),
    })
    .prefault({}),
  sync: z.object({ maxDataAgeHours: z.number().int().min(1).max(720).default(48) }).prefault({}),
  privacy: z
    .object({
      /** 0 = keep until deleted by hand. */
      customerRetentionMonths: z.number().int().min(0).max(120).default(0),
      /** Consent to offers by email counts only after the customer confirms it from the mailbox. */
      doubleOptIn: z.boolean().default(true),
    })
    .prefault({}),
  /** Changed only through /business/two-step-rule, never together with the other settings. */
  security: z.object({ requireTwoStep: z.boolean().default(false) }).prefault({}),
  contact: z
    .object({
      phone: z.string().trim().max(40).default(''),
      address: z.string().trim().max(300).default(''),
      website: httpUrl.default(''),
      bookingUrl: httpUrl.default(''),
      /** Without a booking page, links in messages lead to a form where the customer asks for a day. */
      bookingRequests: z.boolean().default(true),
      /** Where customers can leave a public review. */
      reviewUrl: httpUrl.default(''),
    })
    .prefault({}),
})
export type TenantSettings = z.infer<typeof settingsSchema>

export const parseSettings = (json: string): TenantSettings => settingsSchema.parse(JSON.parse(json))

export const qrConfigSchema = z.object({
  headline: z.string().trim().max(120).default(''),
  description: z.string().trim().max(600).default(''),
  openingHours: z.string().trim().max(400).default(''),
  showBooking: z.boolean().default(true),
  showCheckin: z.boolean().default(true),
})
export type QrConfig = z.infer<typeof qrConfigSchema>
