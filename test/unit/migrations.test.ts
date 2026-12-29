import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

const files = readdirSync('migrations').sort()
const sql = (f: string) => readFileSync(`migrations/${f}`, 'utf8')
type Row = Record<string, unknown>
const rows = (db: DatabaseSync, q: string) => (db.prepare(q).all() as Row[]).map((r) => ({ ...r }))
const tables = (db: DatabaseSync) => rows(db, `SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).map((r) => r.name as string)

/** Two businesses with people, visits, a message and a finished campaign, as version 1 of the database held them. */
function firstVersion() {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  for (const f of files.slice(0, 5)) db.exec(sql(f))
  const at = '2026-01-10T10:00:00.000Z'
  for (const t of ['a', 'b']) {
    db.exec(`INSERT INTO tenants (id, name, business_type, country, timezone, default_language, created_at, updated_at) VALUES ('${t}', 'Salon ${t}', 'salon', 'NL', 'Europe/Amsterdam', 'nl', '${at}', '${at}')`)
    for (let i = 0; i < 12; i++) {
      db.exec(`INSERT INTO customers (id, tenant_id, first_name, email, source, created_at, updated_at) VALUES ('${t}${i}', '${t}', 'P${i}', '${t}${i}@example.com', 'manual', '${at}', '${at}')`)
      db.exec(`INSERT INTO appointments (id, tenant_id, customer_id, start_at, status, source, created_at, updated_at) VALUES ('v${t}${i}', '${t}', '${t}${i}', '2026-01-0${(i % 9) + 1}T09:00:00.000Z', 'completed', 'manual', '${at}', '${at}')`)
    }
    db.exec(`INSERT INTO consents SELECT tenant_id, id, 'email', 'marketing', 'granted', created_at FROM customers WHERE tenant_id = '${t}'`)
  }
  return db
}

describe('updating a database that holds data', () => {
  it('keeps every row and value, step by step', () => {
    const db = firstVersion()
    for (const f of files.slice(5)) {
      const before = tables(db).map((t) => [t, rows(db, `SELECT * FROM ${t}`)] as const)
      db.exec(sql(f))
      for (const [t, old] of before) {
        const now = rows(db, `SELECT * FROM ${t}`)
        expect(now, `${f} ${t}`).toHaveLength(old.length)
        // New columns may appear; the old values stay as they were.
        old.forEach((r, i) => expect(now[i], `${f} ${t}`).toMatchObject(r))
      }
      expect(rows(db, 'PRAGMA foreign_key_check'), f).toEqual([])
      expect(rows(db, 'PRAGMA integrity_check'), f).toEqual([{ integrity_check: 'ok' }])
    }
    expect(rows(db, 'SELECT tenant_id, customers FROM data_versions ORDER BY 1')).toEqual([{ tenant_id: 'a', customers: 12 }, { tenant_id: 'b', customers: 12 }])
  })

  it('ends with the same structure as a new database', () => {
    const fresh = new DatabaseSync(':memory:')
    for (const f of files) fresh.exec(sql(f))
    const db = firstVersion()
    for (const f of files.slice(5)) db.exec(sql(f))
    const structure = (d: DatabaseSync) => rows(d, 'SELECT type, name, sql FROM sqlite_schema ORDER BY type, name')
    expect(structure(db)).toEqual(structure(fresh))
  })

  it('changes nothing when a step breaks off half way, and can then be repeated', () => {
    for (const f of files.slice(5)) {
      const db = firstVersion()
      for (const g of files.slice(5)) {
        if (g === f) break
        db.exec(sql(g))
      }
      const structure = () => JSON.stringify([rows(db, 'SELECT name, sql FROM sqlite_schema ORDER BY name'), tables(db).map((t) => rows(db, `SELECT * FROM ${t}`))])
      const before = structure()
      // D1 runs one file as one transaction.
      db.exec('BEGIN')
      db.exec(sql(f))
      expect(() => db.exec('INSERT INTO no_such_table VALUES (1)')).toThrow()
      db.exec('ROLLBACK')
      expect(structure(), f).toBe(before)
      db.exec(sql(f))
    }
  })
})
