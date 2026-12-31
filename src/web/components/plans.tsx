import type { CatalogEntry, Period } from '../../shared/plans'
import { useI18n } from '../lib/i18n'

/** "€39 per month", "€0" for nothing. */
export function usePrice() {
  const { t, money } = useI18n()
  return (cents: number, period: Period) => (cents === 0 ? money(0) : t(period === 'year' ? 'plan.perYear' : 'plan.perMonth', { price: money(cents) }))
}
export const listPrice = (p: CatalogEntry, period: Period) => (period === 'year' ? p.priceYear : p.priceMonth)

/** What somebody typed in euro, as cents. Null when empty. */
export const toCents = (euro: string): number | null => (euro.trim() === '' ? null : Math.round(Number(euro) * 100))
export const toEuro = (cents: number | null): string => (cents === null ? '' : String(cents / 100))

/** One period more, counted from the last day, or from today when that has passed. The 31st becomes the last day of a shorter month. */
export function addPeriod(lastDay: string, period: Period, today = new Date().toISOString().slice(0, 10)): string {
  const [y, m, d] = (lastDay > today ? lastDay : today).split('-').map(Number) as [number, number, number]
  const months = m - 1 + (period === 'year' ? 12 : 1)
  const longest = new Date(Date.UTC(y, months + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, months, Math.min(d, longest))).toISOString().slice(0, 10)
}

/** The last day that still counts: the stored moment is the start of the day after. */
export const lastDay = (validUntil: string) => new Date(Date.parse(validUntil) - 1).toISOString()
