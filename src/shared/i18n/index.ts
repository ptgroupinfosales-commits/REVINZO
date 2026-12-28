import type { Language } from '../constants'
import { en } from './en'
import { nl } from './nl'
import { sk } from './sk'
import { vi } from './vi'

type EnglishKey = keyof typeof en
type SingularKey = Extract<EnglishKey, `${string}_one`>
export type MessageKey = Exclude<EnglishKey, SingularKey>
/** The compiler refuses a language that misses a key or has one too many. */
export type Dictionary = Record<MessageKey, string> & Partial<Record<SingularKey, string>>

/** All languages at once, for tests and the server. The browser loads one: see load.ts. */
export const dictionaries: Record<Language, Dictionary> = { vi, en, nl, sk }
