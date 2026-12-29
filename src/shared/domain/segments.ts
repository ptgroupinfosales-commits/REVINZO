import { z } from 'zod'
import { DAY_MS, LANGUAGES, type Language } from '../constants'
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
  serviceIds: string[]
  retention: RetentionResult
  /** Only filled in where an audience asks for it. */
  points?: number
}

/** Different criteria combine with AND; values inside one criterion with OR. */
export function matchesSegment(c: CustomerSnapshot, r: SegmentRules, now: Date): boolean {
  const any = (wanted: readonly string[], have: readonly string[]) =>
    wanted.length === 0 || wanted.some((w) => have.includes(w))
  if (r.excludeBooked && (c.retention.status === 'booked' || c.retention.status === 'unresolved')) return false
  return (
    any(r.retention, [c.retention.status]) &&
    any(r.tags, c.tags) &&
    any(r.languages, c.language ? [c.language] : []) &&
    any(r.staffIds, c.preferredStaffId ? [c.preferredStaffId] : []) &&
    any(r.serviceIds, c.serviceIds) &&
    (r.minVisits === null || c.retention.visitCount >= r.minVisits) &&
    (r.maxVisits === null || c.retention.visitCount <= r.maxVisits) &&
    (r.minPoints === null || (c.points ?? 0) >= r.minPoints) &&
    (r.lastVisitWithinDays === null ||
      (c.retention.lastVisitAt !== null &&
        Date.parse(c.retention.lastVisitAt) >= now.getTime() - r.lastVisitWithinDays * DAY_MS)) &&
    (r.lastVisitBeforeDays === null ||
      (c.retention.lastVisitAt !== null &&
        Date.parse(c.retention.lastVisitAt) <= now.getTime() - r.lastVisitBeforeDays * DAY_MS))
  )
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
