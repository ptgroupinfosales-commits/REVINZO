type Level = 'info' | 'warn' | 'error'

const SENSITIVE = /pass|secret|token|cookie|authorization|email|phone|name|address|body|comment|contact/i
const EMAIL = /[^\s@"'<>]+@[^\s@"'<>]+\.[a-z]{2,}/gi
const PHONE = /\+?\d[\d\s().-]{7,}\d/g
const TOKEN = /[A-Za-z0-9_-]{32,}/g

export const redactText = (s: string): string =>
  s.replace(EMAIL, '[email]').replace(TOKEN, '[token]').replace(PHONE, '[number]')

export function redact(value: unknown, key = ''): unknown {
  if (SENSITIVE.test(key)) return '[redacted]'
  if (typeof value === 'string') return redactText(value).slice(0, 500)
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v, k)]))
  }
  return value
}

/** The only place that writes logs. Everything passes through redaction. */
export function log(level: Level, event: string, fields: Record<string, unknown> = {}): void {
  console[level](JSON.stringify({ level, event, ...(redact(fields) as object) }))
}
