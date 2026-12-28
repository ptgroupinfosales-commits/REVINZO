import { DAY_MS } from '../constants'
import type { TenantSettings } from '../settings'

export type RetentionStatus =
  | 'no_visits' // never completed a visit
  | 'booked' // already has a future booking: never chase
  | 'unresolved' // a past booking was never marked completed/no-show: we cannot know, so do not chase
  | 'active'
  | 'due'
  | 'inactive'

export interface RetentionInput {
  /** Completed visits only. */
  visits: { startAt: string; serviceId: string | null }[]
  /** Appointments still marked as booked, past or future. */
  bookings: { startAt: string }[]
}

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

/** Unresolved bookings older than this are ignored; otherwise one forgotten record would mute a customer forever. */
const UNRESOLVED_WINDOW_DAYS = 14
const MAX_GAPS = 6

const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY_MS
const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * DAY_MS).toISOString()

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

/**
 * Transparent rules, not a prediction:
 *  1. the customer's own median gap for this service, once enough gaps exist;
 *  2. otherwise the interval configured on the service;
 *  3. otherwise the business default.
 */
export function evaluateRetention(
  input: RetentionInput,
  serviceIntervals: ReadonlyMap<string, number | null>,
  config: TenantSettings['retention'],
  now: Date,
): RetentionResult {
  const nowIso = now.toISOString()
  const visits = input.visits.filter((v) => v.startAt <= nowIso).sort((a, b) => a.startAt.localeCompare(b.startAt))
  const nextBookingAt = input.bookings.map((b) => b.startAt).filter((s) => s > nowIso).sort()[0] ?? null
  const last = visits.at(-1)

  const base: RetentionResult = {
    status: nextBookingAt ? 'booked' : 'no_visits',
    visitCount: visits.length,
    firstVisitAt: visits[0]?.startAt ?? null,
    lastVisitAt: last?.startAt ?? null,
    nextBookingAt,
    dueAt: null,
    inactiveAt: null,
    daysSinceLastVisit: last ? Math.floor(days(last.startAt, nowIso)) : null,
    interval: null,
  }

  const unresolved = input.bookings.some(
    (b) =>
      b.startAt <= nowIso &&
      days(b.startAt, nowIso) <= UNRESOLVED_WINDOW_DAYS &&
      (!last || b.startAt > last.startAt),
  )
  if (!last) return nextBookingAt || !unresolved ? base : { ...base, status: 'unresolved' }

  const interval = pickInterval(visits, last.serviceId, serviceIntervals, config)
  const inactiveDays = Math.max(config.inactiveAfterDays, Math.round(interval.days * config.inactiveMultiplier))
  const dueAt = addDays(last.startAt, interval.days)
  const inactiveAt = addDays(last.startAt, inactiveDays)

  let status: RetentionStatus
  if (nextBookingAt) status = 'booked'
  else if (unresolved) status = 'unresolved'
  else if (nowIso >= inactiveAt) status = 'inactive'
  else if (nowIso >= addDays(dueAt, -config.leadDays)) status = 'due'
  else status = 'active'

  return { ...base, status, dueAt, inactiveAt, interval }
}

function pickInterval(
  visits: RetentionInput['visits'],
  serviceId: string | null,
  serviceIntervals: ReadonlyMap<string, number | null>,
  config: TenantSettings['retention'],
): NonNullable<RetentionResult['interval']> {
  const same = visits.filter((v) => v.serviceId === serviceId)
  const gaps: number[] = []
  for (let i = 1; i < same.length; i++) {
    const gap = days(same[i - 1]!.startAt, same[i]!.startAt)
    // Two records on one day are one visit, not a one-day rhythm.
    if (gap >= 1) gaps.push(gap)
  }
  if (gaps.length >= config.personalMinGaps) {
    const recent = gaps.slice(-MAX_GAPS)
    return { days: Math.max(1, Math.round(median(recent))), basis: 'personal', samples: recent.length, serviceId }
  }
  const configured = serviceId ? serviceIntervals.get(serviceId) : null
  if (configured) return { days: configured, basis: 'service', samples: gaps.length, serviceId }
  return { days: config.defaultIntervalDays, basis: 'default', samples: gaps.length, serviceId }
}
