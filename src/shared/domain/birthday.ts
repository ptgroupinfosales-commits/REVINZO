/** Day and month as MM-DD. Checked in a leap year, because the 29th of February is a real birthday. */
export function isBirthday(v: string | null): v is string {
  if (!v || !/^\d{2}-\d{2}$/.test(v)) return false
  const date = new Date(`2024-${v}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(5, 10) === v
}
