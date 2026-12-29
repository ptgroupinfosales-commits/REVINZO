import { describe, expect, it } from 'vitest'
import { isBirthday } from '../../src/shared/domain/birthday'
import { compareGroups } from '../../src/shared/domain/experiment'
import { birthdaysToday, matchingReturn, storedKind } from '../../src/worker/services/care'

describe('comparison of two groups', () => {
  it('says nothing about small groups, however large the difference', () => {
    expect(compareGroups({ customers: 100, visited: 90 }, { customers: 29, visited: 0 }).verdict).toBe('too_few')
    expect(compareGroups({ customers: 0, visited: 0 }, { customers: 0, visited: 0 })).toEqual({ verdict: 'too_few', differencePoints: 0 })
  })
  it('keeps a difference that chance explains apart from a real one', () => {
    expect(compareGroups({ customers: 100, visited: 25 }, { customers: 100, visited: 20 }).verdict).toBe('unclear')
    // z = 3.12 for 40 against 20 of 100.
    expect(compareGroups({ customers: 100, visited: 40 }, { customers: 100, visited: 20 })).toEqual({ verdict: 'more', differencePoints: 20 })
    expect(compareGroups({ customers: 100, visited: 20 }, { customers: 100, visited: 40 })).toEqual({ verdict: 'fewer', differencePoints: -20 })
  })
  it('does not divide by zero when nobody or everybody came', () => {
    expect(compareGroups({ customers: 50, visited: 0 }, { customers: 50, visited: 0 }).verdict).toBe('unclear')
    expect(compareGroups({ customers: 50, visited: 50 }, { customers: 50, visited: 50 }).verdict).toBe('unclear')
  })
})

describe('birthdays', () => {
  it('accepts real days only', () => {
    expect(['02-29', '12-31', '01-01'].every(isBirthday)).toBe(true)
    expect(['02-30', '04-31', '13-01', '00-10', '1-1', '1990-01-01', '', null].some(isBirthday)).toBe(false)
  })
  it('uses the calendar of the business and does not forget 29 February', () => {
    expect(birthdaysToday(new Date('2026-05-01T22:30:00Z'), 'Europe/Amsterdam')).toEqual({ year: '2026', days: ['05-02'] })
    expect(birthdaysToday(new Date('2026-12-31T18:00:00Z'), 'Asia/Ho_Chi_Minh')).toEqual({ year: '2027', days: ['01-01'] })
    expect(birthdaysToday(new Date('2027-02-28T12:00:00Z'), 'Europe/Amsterdam').days).toEqual(['02-28', '02-29'])
    expect(birthdaysToday(new Date('2028-02-28T12:00:00Z'), 'Europe/Amsterdam').days).toEqual(['02-28'])
    expect(birthdaysToday(new Date('2028-02-29T12:00:00Z'), 'Europe/Amsterdam').days).toEqual(['02-29'])
  })
  it('stores new kinds without changing the original list', () => {
    expect(storedKind('win_back')).toEqual({ kind: 'rebook_reminder', variant: 'win_back' })
    expect(storedKind('thank_you')).toEqual({ kind: 'thank_you', variant: null })
    expect(matchingReturn([], 'win_back', null)).toEqual([])
  })
})
