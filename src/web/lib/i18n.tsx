import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { LANGUAGES, LOCALES, type Language } from '../../shared/constants'
import type { Dictionary, MessageKey } from '../../shared/i18n'
import { loadDictionary } from '../../shared/i18n/load'

type Params = Record<string, string | number>
interface I18n {
  language: Language
  setLanguage: (l: Language) => void
  t: (key: MessageKey, params?: Params) => string
  /** For codes sent by the server: falls back instead of showing a raw key. */
  tx: (key: string, fallback?: string) => string
  date: (iso: string, timezone?: string) => string
  dateTime: (iso: string, timezone?: string) => string
}

const Context = createContext<I18n | null>(null)
const STORAGE_KEY = 'revinzo.language'
const isLanguage = (v: unknown): v is Language => (LANGUAGES as readonly unknown[]).includes(v)

export function initialLanguage(): Language {
  const stored = localStorage.getItem(STORAGE_KEY)
  if (isLanguage(stored)) return stored
  return navigator.languages.map((l) => l.slice(0, 2)).find(isLanguage) ?? 'en'
}

/** `initial` is loaded before the first render, so no page ever appears without its texts. */
export function I18nProvider({ initial, children }: { initial: { language: Language; dict: Dictionary }; children: ReactNode }) {
  const [{ language, dict }, setState] = useState(initial)
  const wanted = useRef(initial.language)
  const setLanguage = useCallback((l: Language) => {
    localStorage.setItem(STORAGE_KEY, l)
    wanted.current = l
    loadDictionary(l).then(
      // Only the last choice counts when someone switches quickly.
      (next) => wanted.current === l && setState({ language: l, dict: next }),
      () => undefined, // No connection: keep the current language.
    )
  }, [])
  useEffect(() => {
    document.documentElement.lang = language
  }, [language])

  const value = useMemo<I18n>(() => {
    const lookup = dict as Partial<Record<string, string>>
    const fill = (text: string, params?: Params) => (params ? text.replace(/\{(\w+)\}/g, (m, k: string) => String(params[k] ?? m)) : text)
    return {
      language,
      setLanguage,
      t: (key, params) => {
        // "key_one" is used for exactly one, where the language needs it.
        const one = params?.n === 1 ? lookup[`${key}_one`] : undefined
        return fill(one ?? dict[key], params)
      },
      tx: (key, fallback) => lookup[key] ?? fallback ?? dict['error.generic'],
      date: (iso, timeZone) => new Intl.DateTimeFormat(LOCALES[language], { dateStyle: 'medium', timeZone }).format(new Date(iso)),
      dateTime: (iso, timeZone) => new Intl.DateTimeFormat(LOCALES[language], { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(iso)),
    }
  }, [language, dict, setLanguage])
  return <Context value={value}>{children}</Context>
}

export function useI18n(): I18n {
  const value = useContext(Context)
  if (!value) throw new Error('I18nProvider is missing')
  return value
}

export const LANGUAGE_NAMES: Record<Language, string> = { vi: 'Tiếng Việt', en: 'English', nl: 'Nederlands', sk: 'Slovenčina' }
