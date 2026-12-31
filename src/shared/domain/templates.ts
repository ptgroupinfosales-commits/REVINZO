import { z } from 'zod'
import { LANGUAGES, type Language } from '../constants'
import { PLACEHOLDER, TEMPLATE_VARIABLES, unknownVariables, type TemplateVariable } from './template-variables'

export { TEMPLATE_VARIABLES, unknownVariables, type TemplateVariable }

const localized = z.object({
  subject: z.string().trim().max(150).default(''),
  body: z.string().trim().min(1).max(2000),
})
export type LocalizedContent = z.infer<typeof localized>

export const contentSchema = z
  .partialRecord(z.enum(LANGUAGES), localized)
  .refine((c) => Object.keys(c).length > 0, 'content_required')
  .refine((c) => Object.values(c).every((l) => unknownVariables(l.subject + l.body).length === 0), 'unknown_variable')
export type MessageContent = z.infer<typeof contentSchema>

/** Customer language → business language → English → whatever exists. */
export function pickLanguage(content: MessageContent, customer: Language | null, fallback: Language): Language {
  const order = [customer, fallback, 'en' as const, ...LANGUAGES]
  return order.find((l): l is Language => l !== null && content[l] !== undefined) ?? 'en'
}

/** Plain text only. Values are inserted once and never re-expanded. */
export const render = (text: string, vars: Partial<Record<TemplateVariable, string>>): string =>
  text.replace(PLACEHOLDER, (_, name: string) => vars[name as TemplateVariable] ?? '')

export const usesVariable = (text: string, name: TemplateVariable): boolean =>
  [...text.matchAll(PLACEHOLDER)].some((m) => m[1] === name)
