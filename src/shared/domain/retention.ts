export type RetentionStatus =
  | 'no_visits' // never completed a visit
  | 'booked' // already has a future booking: never chase
  | 'unresolved' // a past booking was never marked completed/no-show: we cannot know, so do not chase
  | 'active'
  | 'due'
  | 'inactive'

export interface RetentionResult {
  status: RetentionStatus
  visitCount: number
  firstVisitAt: string | null
  lastVisitAt: string | null
  nextBookingAt: string | null
  dueAt: string | null
  inactiveAt: string | null
  daysSinceLastVisit: number | null
  interval: { days: number; basis: 'personal' | 'service' | 'default'; samples: number; serviceId: string | null } | null
}
