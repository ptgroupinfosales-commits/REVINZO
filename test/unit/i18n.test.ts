import { describe, expect, it } from 'vitest'
import { LANGUAGES } from '../../src/shared/constants'
import { dictionaries } from '../../src/shared/i18n'
import { en } from '../../src/shared/i18n/en'

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('translations', () => {
  it.each(LANGUAGES)('%s has every text with the same placeholders', (language) => {
    const dict = dictionaries[language] as Record<string, string>
    for (const [key, text] of Object.entries(en)) {
      if (key.endsWith('_one')) continue
      expect(dict[key], key).toBeTruthy()
      expect(placeholders(dict[key]!), key).toEqual(placeholders(text))
    }
  })
  it('has a text for every error the server can return', async () => {
    const { readdirSync, readFileSync } = await import('node:fs')
    const files = readdirSync('src/worker', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'))
    const codes = files.flatMap((f) => [...readFileSync(`src/worker/${f}`, 'utf8').matchAll(/new ApiError\(\d+, '([a-z_]+)'/g)].map((m) => m[1]!))
    expect(codes.length).toBeGreaterThan(20)
    // Technical refusals a normal browser never triggers show the general text.
    const technical = ['bad_origin', 'invalid_json', 'json_required']
    expect([...new Set(codes)].filter((c) => !technical.includes(c) && !(`error.${c}` in en))).toEqual([])
  })
  it('leaves no text in English by accident', () => {
    // The same word in both languages, or a name.
    const same = [
      'field.email', 'field.status', 'field.website', 'businessType.barbershop', 'businessType.restaurant', 'channel.email', 'channel.sms',
      'channel.whatsapp', 'role.manager', 'overview.week', 'consentSource.qr_checkin', 'privacy.title', 'import.title', 'feedback.title', 'qr.published',
      'qr.hidden', 'qr.checkins', 'settings.privacy', 'settings.team', 'settings.modules', 'twoStep.code', 'syncMode.abookbeauty_mock',
      'actor.platform_admin', 'platform.title', 'plan.pilot', 'plan.pro', 'platform.via', 'platform.tab.email', 'resellers.title',
    ]
    for (const language of LANGUAGES.filter((l) => l !== 'en')) {
      const dict = dictionaries[language] as Record<string, string>
      expect(Object.keys(en).filter((k) => dict[k] === (en as Record<string, string>)[k] && !same.includes(k)), language).toEqual([])
    }
  })
  it('keeps every visible text out of the components', async () => {
    const { readdirSync, readFileSync } = await import('node:fs')
    const ts = (await import('typescript')).default
    const found: string[] = []
    for (const f of readdirSync('src/web', { recursive: true, encoding: 'utf8' }).filter((x) => x.endsWith('.tsx'))) {
      const visit = (n: import('typescript').Node): void => {
        const text =
          ts.isJsxText(n) ? n.text
          : ts.isJsxAttribute(n) && n.initializer && ts.isStringLiteral(n.initializer) && /^(aria-label|title|placeholder|alt|label|hint)$/.test(n.name.getText()) ? n.initializer.text
          : ''
        if (/\p{L}/u.test(text) && !/^(REVINZO|REVINZO by PT-GROUP|by PT-GROUP|https:\/\/)$/.test(text.trim())) found.push(`${f}: ${text.trim()}`)
        ts.forEachChild(n, visit)
      }
      visit(ts.createSourceFile(f, readFileSync(`src/web/${f}`, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX))
    }
    expect(found).toEqual([])
  })
})
