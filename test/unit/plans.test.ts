import { describe, expect, it } from 'vitest'
import { commission } from '../../src/shared/plans'

describe('the estimate for a reseller', () => {
  const b = { plan: 'starter', price: 1900, period: 'month', trial: false, active: true, own: false } as const
  const on = (linkedAt: string, months: number, day: string) => commission({ ...b, linkedAt }, { percent: 20, months }, new Date(day))

  it('ends on the last day of a shorter month, not a few days into the next one', () => {
    expect(on('2026-08-31T10:00:00.000Z', 6, '2027-02-28T09:00:00.000Z')).toBe(380)
    expect(on('2026-08-31T10:00:00.000Z', 6, '2027-03-01T00:00:00.000Z')).toBe(0)
    expect(on('2026-01-15T10:00:00.000Z', 12, '2027-01-15T09:59:00.000Z')).toBe(380)
    expect(on('2026-01-15T10:00:00.000Z', 12, '2027-01-15T10:00:00.000Z')).toBe(0)
    expect(on('2026-01-15T10:00:00.000Z', 0, '2026-01-15T10:00:00.000Z')).toBe(0)
  })
})
