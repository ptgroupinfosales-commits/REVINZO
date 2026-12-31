/** RFC 4180 parser. Detects comma, semicolon (common in NL/SK Excel) and tab. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '')
  const delimiter = detectDelimiter(src)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const endCell = () => {
    row.push(cell)
    cell = ''
  }
  const endRow = () => {
    endCell()
    if (row.some((c) => c.trim() !== '')) rows.push(row)
    row = []
  }
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (src[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = false
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === delimiter) endCell()
    else if (ch === '\n') endRow()
    else if (ch === '\r') {
      if (src[i + 1] !== '\n') endRow()
    } else cell += ch
  }
  if (quoted) throw new Error('csv_unterminated_quote')
  if (cell !== '' || row.length > 0) endRow()
  return rows
}

function detectDelimiter(src: string): string {
  const header = src.split(/\r?\n/, 1)[0] ?? ''
  const count = (d: string) => header.split(d).length
  return [',', ';', '\t'].reduce((best, d) => (count(d) > count(best) ? d : best), ',')
}

/** Quotes cells and defuses spreadsheet formulas. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const cell = (value: string | number | null | undefined) => {
    let s = value == null ? '' : String(value)
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s
    return /[",;\t\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}

export const normalizeHeader = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
