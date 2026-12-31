import { z } from 'zod'
import { LANGUAGES, type Language } from '../constants'
import type { RetentionResult } from './retention'

export const segmentRulesSchema = z.object({
  retention: z.array(z.enum(['active', 'due', 'inactive', 'no_visits'])).max(4).default([]),
  tags: z.array(z.string().min(1).max(40)).max(20).default([]),
  languages: z.array(z.enum(LANGUAGES)).max(4).default([]),
  staffIds: z.array(z.string().max(40)).max(50).default([]),
  serviceIds: z.array(z.string().max(40)).max(50).default([]),
  minVisits: z.number().int().min(0).max(1000).nullable().default(null),
  maxVisits: z.number().int().min(0).max(1000).nullable().default(null),
  lastVisitBeforeDays: z.number().int().min(0).max(3650).nullable().default(null),
  lastVisitWithinDays: z.number().int().min(1).max(3650).nullable().default(null),
  minPoints: z.number().int().min(1).max(1_000_000).nullable().default(null),
  excludeBooked: z.boolean().default(true),
})
export type SegmentRules = z.infer<typeof segmentRulesSchema>

export interface CustomerSnapshot {
  id: string
  firstName: string
  lastName: string
  email: string | null
  phone: string | null
  language: Language | null
  preferredStaffId: string | null
  createdAt: string
  tags: string[]
  retention: RetentionResult
}

/** Audiences built on visit data must not be used while that data is stale. */
export const needsFreshData = (r: SegmentRules): boolean =>
  r.excludeBooked ||
  r.retention.length > 0 ||
  r.serviceIds.length > 0 ||
  r.minVisits !== null ||
  r.maxVisits !== null ||
  r.lastVisitWithinDays !== null ||
  r.lastVisitBeforeDays !== null
