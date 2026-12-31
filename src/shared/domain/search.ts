/** "Nguyễn Đức" → "nguyen duc": people search without accents, and SQLite cannot remove them. */
export const foldText = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .replace(/ł/g, 'l')
    .replace(/ø/g, 'o')
    .replace(/ß/g, 'ss')

interface Searchable {
  firstName: string
  lastName: string
  email: string | null
  phone: string | null
}

/** Every word must appear in the name, or the whole text in the email address or phone number. */
export function searchMatcher(query: string): (c: Searchable) => boolean {
  const text = foldText(query.trim()).replace(/\s+/g, ' ')
  if (!text) return () => true
  const words = text.split(' ')
  const digits = query.replace(/[\s().\-/]/g, '').replace(/^(00|0)/, '')
  const isNumber = /^\+?\d{3,}$/.test(digits)
  return (c) => {
    const name = foldText(`${c.firstName} ${c.lastName}`)
    return words.every((w) => name.includes(w)) || (c.email?.includes(text) ?? false) || (isNumber && (c.phone?.includes(digits) ?? false))
  }
}
