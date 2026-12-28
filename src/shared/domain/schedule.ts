import { HOUR_MS, type SyncMode } from '../constants'
import type { TenantSettings } from '../settings'

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))

function localMinutes(at: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  return get('hour') * 60 + get('minute')
}

/** Null when sending is allowed now, otherwise the moment quiet hours end in the business's timezone. */
export function quietUntil(now: Date, timezone: string, m: TenantSettings['messaging']): Date | null {
  if (!m.quietHoursEnabled) return null
  const start = minutes(m.quietStart)
  const end = minutes(m.quietEnd)
  if (start === end) return null
  const remaining = (at: Date): number => {
    const t = localMinutes(at, timezone)
    const quiet = start < end ? t >= start && t < end : t >= start || t < end
    return quiet ? (end - t + 1440) % 1440 : 0
  }
  let at = now
  // A clock change during the night can leave us short; look again until we are clear.
  for (let i = 0; i < 4; i++) {
    const wait = remaining(at)
    if (wait === 0) break
    at = new Date(Math.floor(at.getTime() / 60_000 + wait) * 60_000)
  }
  return at === now ? null : at
}

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export interface Freshness {
  state: 'live' | 'fresh' | 'stale' | 'never'
  lastUpdatedAt: string | null
  maxAgeHours: number
}

/** In standalone mode REVINZO is the source of truth; in other modes data is only as good as the last sync. */
export function evaluateFreshness(
  mode: SyncMode,
  lastUpdatedAt: string | null,
  maxAgeHours: number,
  now: Date,
): Freshness {
  if (mode === 'standalone') return { state: 'live', lastUpdatedAt: null, maxAgeHours }
  if (!lastUpdatedAt) return { state: 'never', lastUpdatedAt, maxAgeHours }
  const stale = now.getTime() - Date.parse(lastUpdatedAt) > maxAgeHours * HOUR_MS
  return { state: stale ? 'stale' : 'fresh', lastUpdatedAt, maxAgeHours }
}

export const isActionable = (f: Freshness): boolean => f.state === 'live' || f.state === 'fresh'

/** 5 min, 10 min, 20 min … */
export const RETRY_LIMIT = 4
export const retryDelayMs = (attempt: number): number => 5 * 60_000 * 2 ** (attempt - 1)
