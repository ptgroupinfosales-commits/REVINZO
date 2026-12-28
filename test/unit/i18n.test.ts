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
})
