/** Converts a wall-clock time in `timezone` to UTC. Returns null for impossible dates. */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, timezone: string): Date | null {
  const wall = Date.UTC(y, mo - 1, d, h, mi)
  const check = new Date(wall)
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59) return null
  const offset = (at: number) => {
    const p = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(new Date(at))
    const n = (t: string) => Number(p.find((x) => x.type === t)?.value)
    return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute')) - at
  }
  // Second pass settles times close to a clock change.
  const guess = wall - offset(wall)
  return new Date(wall - offset(guess))
}

/**
 * Accepts ISO 8601 with an offset, or local "YYYY-MM-DD HH:mm" / "DD-MM-YYYY HH:mm" (also with dots).
 * Slashes are refused: 03/04 means different days in different countries.
 */
export function parseDateTime(raw: string, timezone: string): string | null {
  const v = raw.trim()
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v)) {
    const t = Date.parse(v)
    return Number.isNaN(t) ? null : new Date(t).toISOString()
  }
  const ymd = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::\d{2})?)?$/.exec(v)
  const dmy = /^(\d{1,2})[-.](\d{1,2})[-.](\d{4})(?: (\d{1,2}):(\d{2})(?::\d{2})?)?$/.exec(v)
  const p = ymd ? [ymd[1], ymd[2], ymd[3], ymd[4], ymd[5]] : dmy ? [dmy[3], dmy[2], dmy[1], dmy[4], dmy[5]] : null
  if (!p) return null
  // Date without a time: noon keeps it on the right day in every European and Asian timezone.
  const [y, mo, d, h, mi] = p.map((x) => (x === undefined ? undefined : Number(x)))
  return zonedToUtc(y!, mo!, d!, h ?? 12, mi ?? 0, timezone)?.toISOString() ?? null
}
