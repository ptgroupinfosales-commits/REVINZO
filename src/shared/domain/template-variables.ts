/** Without the validation library, so the browser does not have to download it. */
export const TEMPLATE_VARIABLES = [
  'first_name',
  'business_name',
  'service_name',
  'appointment_time',
  'booking_link',
  'feedback_link',
  'unsubscribe_link',
  'card_link',
  'review_link',
] as const
export type TemplateVariable = (typeof TEMPLATE_VARIABLES)[number]

export const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/g

export function unknownVariables(text: string): string[] {
  const known: readonly string[] = TEMPLATE_VARIABLES
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1]!).filter((v) => !known.includes(v))
}
