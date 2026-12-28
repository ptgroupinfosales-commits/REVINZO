import { segmentRulesSchema } from '../../src/shared/domain/segments'
import { noRules } from '../../src/shared/domain/segment-defaults'
import { describe, expect, it } from 'vitest'
import { parseCsv, toCsv } from '../../src/shared/domain/csv'
import { parseDateTime } from '../../src/shared/domain/datetime'
import { normalizeEmail, normalizePhone } from '../../src/shared/domain/phone'
import { evaluateFreshness, quietUntil, retryDelayMs } from '../../src/shared/domain/schedule'
import { contentSchema, pickLanguage, render } from '../../src/shared/domain/templates'
import { MODULES, moduleDef, MODULE_KEYS, resolveModules } from '../../src/shared/modules'
import { can } from '../../src/shared/permissions'
import { httpUrl, settingsSchema } from '../../src/shared/settings'
import { redact, redactText } from '../../src/worker/lib/log'

describe('CSV', () => {
  it('reads quotes, escaped quotes, line breaks in cells, CRLF and a BOM', () => {
    expect(parseCsv('\uFEFFname,note\r\n"Doe, Jane","said ""hi""\nthere"\r\n')).toEqual([['name', 'note'], ['Doe, Jane', 'said "hi"\nthere']])
  })
  it('detects semicolons and tabs', () => {
    expect(parseCsv('a;b\n1,5;2')).toEqual([['a', 'b'], ['1,5', '2']])
    expect(parseCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']])
  })
  it('refuses an unterminated quote', () => expect(() => parseCsv('a\n"b')).toThrow())
  it('defuses formulas on export', () => {
    expect(toCsv([['=HYPERLINK("x")', '+31612345678', '-1', '@cmd', 'ok', 5]])).toBe(`"'=HYPERLINK(""x"")",'+31612345678,'-1,'@cmd,ok,5\r\n`)
  })
  it('reads its own protected phone numbers back', () => expect(normalizePhone("'+31612345678", 'NL')).toBe('+31612345678'))
})

describe('contact details', () => {
  it.each([
    ['06 12 34 56 78', 'NL', '+31612345678'],
    ['+31 (0)6 12345678', 'NL', '+31612345678'],
    ['0031-612345678', 'SK', '+31612345678'],
    ['0905 123 456', 'SK', '+421905123456'],
    ['0912 345 678', 'VN', '+84912345678'],
    ['(415) 555-0100', 'US', '+14155550100'],
    ['612345678', 'NL', null],
    ['12', 'NL', null],
    ['call me', 'NL', null],
  ] as const)('phone %s (%s) → %s', (raw, country, out) => expect(normalizePhone(raw, country)).toBe(out))
  it.each([
    [' Jane@Example.COM ', 'jane@example.com'],
    ['a@b', null],
    ['a b@example.com', null],
    ['<x@example.com>', null],
  ])('email %s → %s', (raw, out) => expect(normalizeEmail(raw)).toBe(out))
})

describe('dates', () => {
  it('converts local time, including daylight saving', () => {
    expect(parseDateTime('2026-01-10 14:30', 'Europe/Amsterdam')).toBe('2026-01-10T13:30:00.000Z')
    expect(parseDateTime('10-07-2026 14:30', 'Europe/Amsterdam')).toBe('2026-07-10T12:30:00.000Z')
    expect(parseDateTime('10.07.2026 14:30', 'Asia/Ho_Chi_Minh')).toBe('2026-07-10T07:30:00.000Z')
    expect(parseDateTime('2026-07-10T14:30:00+02:00', 'Asia/Ho_Chi_Minh')).toBe('2026-07-10T12:30:00.000Z')
  })
  it('refuses ambiguous and impossible dates', () => {
    for (const v of ['03/04/2026', '2026-02-30', '2026-01-01 25:00', 'soon']) expect(parseDateTime(v, 'UTC')).toBeNull()
  })
})

describe('quiet hours', () => {
  const m = settingsSchema.parse({}).messaging // 20:00–09:00
  const tz = 'Europe/Amsterdam'
  it('allows daytime', () => expect(quietUntil(new Date('2026-07-10T10:00:00Z'), tz, m)).toBeNull())
  it('waits until morning across midnight', () => {
    expect(quietUntil(new Date('2026-07-10T20:30:00Z'), tz, m)?.toISOString()).toBe('2026-07-11T07:00:00.000Z')
    expect(quietUntil(new Date('2026-07-11T03:00:00Z'), tz, m)?.toISOString()).toBe('2026-07-11T07:00:00.000Z')
  })
  it('is right on the night the clock changes', () => {
    // 25 Oct 2026: 09:00 is CET (UTC+1) although the evening before was CEST (UTC+2).
    expect(quietUntil(new Date('2026-10-24T20:00:00Z'), tz, m)?.toISOString()).toBe('2026-10-25T08:00:00.000Z')
  })
  it('can be switched off', () => expect(quietUntil(new Date('2026-07-10T23:00:00Z'), tz, { ...m, quietHoursEnabled: false })).toBeNull())
})

describe('freshness', () => {
  const now = new Date('2026-06-15T12:00:00Z')
  it('distinguishes live, never, fresh and stale', () => {
    expect(evaluateFreshness('standalone', null, 48, now).state).toBe('live')
    expect(evaluateFreshness('csv', null, 48, now).state).toBe('never')
    expect(evaluateFreshness('csv', '2026-06-14T12:00:00.000Z', 48, now).state).toBe('fresh')
    expect(evaluateFreshness('csv', '2026-06-13T11:59:00.000Z', 48, now).state).toBe('stale')
  })
  it('backs off exponentially', () => expect([1, 2, 3].map((n) => retryDelayMs(n) / 60_000)).toEqual([5, 10, 20]))
})

describe('templates', () => {
  it('replaces once and never expands values', () => {
    expect(render('Hi {{first_name}} {{ business_name }}', { first_name: '{{business_name}}', business_name: 'X' })).toBe('Hi {{business_name}} X')
  })
  it('rejects unknown variables and empty content', () => {
    expect(contentSchema.safeParse({ en: { body: 'Hi {{password}}' } }).success).toBe(false)
    expect(contentSchema.safeParse({}).success).toBe(false)
  })
  it('falls back customer → business → English → any', () => {
    const c = (...l: string[]) => Object.fromEntries(l.map((x) => [x, { subject: '', body: x }]))
    expect(pickLanguage(c('en', 'nl', 'vi'), 'vi', 'nl')).toBe('vi')
    expect(pickLanguage(c('en', 'nl'), 'vi', 'nl')).toBe('nl')
    expect(pickLanguage(c('en', 'sk'), 'vi', 'nl')).toBe('en')
    expect(pickLanguage(c('sk'), null, 'nl')).toBe('sk')
  })
})

describe('modules', () => {
  it('lists 22 modules numbered 1–22 with known dependencies', () => {
    expect(MODULE_KEYS.map((k) => MODULES[k].number)).toEqual(Array.from({ length: 22 }, (_, i) => i + 1))
    for (const k of MODULE_KEYS) for (const d of moduleDef(k).dependsOn) expect(MODULE_KEYS).toContain(d)
  })
  it('never enables a planned module, even when overridden', () => expect(resolveModules({ wallet: true }).wallet).toBe(false))
  it('switches dependants off and keeps core on', () => {
    const m = resolveModules({ care: false, crm: false })
    expect(m).toMatchObject({ care: false, feedback: false, rebook: false, crm: true, growth: true })
  })
})

describe('permissions', () => {
  it('reserves approval, erasure and resuming for owners', () => {
    for (const p of ['campaigns.approve', 'care.approve', 'customers.delete', 'sending.resume', 'team.manage'] as const) {
      expect([can('owner', p), can('manager', p), can('staff', p)]).toEqual([true, false, false])
    }
    expect([can('manager', 'sending.pause'), can('staff', 'campaigns.read')]).toEqual([true, false])
  })
})

describe('safety helpers', () => {
  it('allows only http links', () => {
    expect(httpUrl.safeParse('https://example.com').success).toBe(true)
    for (const v of ['javascript:alert(1)', 'data:text/html,x', 'example.com']) expect(httpUrl.safeParse(v).success).toBe(false)
  })
  it('redacts secrets and personal data from logs', () => {
    expect(redact({ password: 'x', email: 'a@b.co', nested: { token: 't', count: 3 } })).toEqual({ password: '[redacted]', email: '[redacted]', nested: { token: '[redacted]', count: 3 } })
    expect(redactText('mail jane@example.com or +31 6 12345678 key aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).toBe('mail [email] or [number] key [token]')
  })
})

it('gives the browser the same empty segment rules as the schema', () => {
  expect(noRules()).toEqual(segmentRulesSchema.parse({}))
})
