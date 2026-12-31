import type { Language } from '../constants'
import type { Dictionary } from '.'

const loaders: Record<Language, () => Promise<Dictionary>> = {
  vi: () => import('./vi').then((m) => m.vi),
  en: () => import('./en').then((m) => m.en),
  nl: () => import('./nl').then((m) => m.nl),
  sk: () => import('./sk').then((m) => m.sk),
}
export const loadDictionary = (language: Language): Promise<Dictionary> => loaders[language]()
