import { COUNTRIES, type Country } from '../constants'

/** Returns E.164, or null when the number cannot be read with confidence. */
export function normalizePhone(raw: string, country: Country): string | null {
  // A leading apostrophe is how spreadsheets (and our own export) protect "+31…" from being a formula.
  let v = raw.trim().replace(/^'/, '').replace(/\(0\)/g, '')
  if (!/^[+\d\s().\-/]+$/.test(v)) return null
  v = v.replace(/[\s().\-/]/g, '')
  if (v.startsWith('00')) v = '+' + v.slice(2)
  if (!v.startsWith('+')) {
    const cc = COUNTRIES[country]
    if (country === 'US') {
      if (v.length === 11 && v.startsWith('1')) v = '+' + v
      else if (v.length === 10) v = '+1' + v
      else return null
    } else if (v.startsWith('0')) v = '+' + cc + v.slice(1)
    else return null
  }
  return /^\+[1-9]\d{7,14}$/.test(v) ? v : null
}

export function normalizeEmail(raw: string): string | null {
  const v = raw.trim().toLowerCase()
  return v.length <= 254 && /^[^\s@<>"',;:\\()[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) ? v : null
}
