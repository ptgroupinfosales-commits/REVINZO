import { describe, expect, it } from 'vitest'
import { DAY_MS } from '../../src/shared/constants'
import { evaluateRetention, type RetentionInput } from '../../src/shared/domain/retention'
import { settingsSchema } from '../../src/shared/settings'

const now = new Date('2026-06-15T12:00:00.000Z')
const config = settingsSchema.parse({}).retention
const at = (days: number) => new Date(now.getTime() + days * DAY_MS).toISOString()
const intervals = new Map<string, number | null>([['cut', 42], ['colour', 84], ['none', null]])
const evaluate = (visits: [number, string | null][], bookings: number[] = [], c = config) => {
  const input: RetentionInput = { visits: visits.map(([d, serviceId]) => ({ startAt: at(-d), serviceId })), bookings: bookings.map((d) => ({ startAt: at(d) })) }
  return evaluateRetention(input, intervals, c, now)
}

describe('interval choice', () => {
  it('uses the service interval when the customer has little history', () => {
    expect(evaluate([[10, 'cut']]).interval).toMatchObject({ days: 42, basis: 'service' })
  })
  it('uses the business default when the service has no interval', () => {
    expect(evaluate([[10, 'none']]).interval).toMatchObject({ days: 42, basis: 'default' })
    expect(evaluate([[10, null]]).interval).toMatchObject({ basis: 'default' })
  })
  it('uses the personal median once enough gaps exist', () => {
    expect(evaluate([[85, 'cut'], [55, 'cut'], [25, 'cut']]).interval?.basis).toBe('service')
    expect(evaluate([[115, 'cut'], [85, 'cut'], [55, 'cut'], [25, 'cut']]).interval).toMatchObject({ days: 30, basis: 'personal', samples: 3 })
  })
  it('is not distorted by one long break', () => {
    expect(evaluate([[420, 'cut'], [120, 'cut'], [90, 'cut'], [60, 'cut'], [30, 'cut']]).interval?.days).toBe(30)
  })
  it('does not mix services', () => {
    const r = evaluate([[120, 'cut'], [90, 'cut'], [60, 'cut'], [30, 'cut'], [10, 'colour']])
    expect(r.interval).toMatchObject({ days: 84, basis: 'service', serviceId: 'colour' })
  })
  it('counts two records on one day as one visit', () => {
    expect(evaluate([[60.2, 'cut'], [60.1, 'cut'], [60, 'cut'], [30, 'cut']]).interval?.basis).toBe('service')
  })
})

describe('status', () => {
  it('goes from active to due to inactive', () => {
    expect(evaluate([[38, 'cut']]).status).toBe('active')
    expect(evaluate([[39, 'cut']]).status).toBe('due') // 42 days minus 3 lead days
    expect(evaluate([[89, 'cut']]).status).toBe('due')
    expect(evaluate([[90, 'cut']]).status).toBe('inactive')
  })
  it('does not call a customer inactive before twice a long interval', () => {
    expect(evaluate([[120, 'colour']]).status).toBe('due')
    expect(evaluate([[168, 'colour']]).status).toBe('inactive')
  })
  it('excludes customers with a future booking, however overdue', () => {
    expect(evaluate([[300, 'cut']], [2])).toMatchObject({ status: 'booked', nextBookingAt: at(2) })
  })
  it('stays silent while a recent booking has no outcome', () => {
    expect(evaluate([[60, 'cut']], [-1]).status).toBe('unresolved')
    expect(evaluate([[60, 'cut']], [-20]).status).toBe('due')
    expect(evaluate([[1, 'cut']], [-5]).status).toBe('active')
  })
  it('handles customers without visits', () => {
    expect(evaluate([]).status).toBe('no_visits')
    expect(evaluate([], [3]).status).toBe('booked')
    expect(evaluate([], [-3]).status).toBe('unresolved')
  })
  it('ignores visits dated in the future', () => {
    expect(evaluate([[-5, 'cut']]).visitCount).toBe(0)
  })
  it('follows the configured fallback rules', () => {
    expect(evaluate([[20, null]], [], { ...config, defaultIntervalDays: 14 }).status).toBe('due')
    expect(evaluate([[40, null]], [], { ...config, defaultIntervalDays: 14, inactiveAfterDays: 30 }).status).toBe('inactive')
  })
})
