// Measures the processor time of our own code per request and per job run, without the database.
// Cloudflare counts exactly that: waiting for D1 is free, and the Free plan allows 10 ms.
// The bundle that would be deployed runs in Node (the same V8 engine) on an in-memory SQLite database.
// Usage: node scripts/cpu.mjs [customers] [visits per customer]
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { tool } from './tool.mjs'

const [customers = 500, visits = 8] = process.argv.slice(2).map(Number)
const dir = mkdtempSync(path.join(tmpdir(), 'revinzo-cpu-'))
execFileSync(...tool('wrangler', ['deploy', '--dry-run', '--env=', '--outdir', dir]), { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false' } })
const { default: worker } = await import(pathToFileURL(path.join(dir, 'index.js')).href)
rmSync(dir, { recursive: true, force: true })

const sqlite = new DatabaseSync(':memory:')
sqlite.exec('PRAGMA foreign_keys = ON')
for (const f of readdirSync('migrations').sort()) sqlite.exec(readFileSync(path.join('migrations', f), 'utf8'))

/** Processor time inside SQLite: on Cloudflare this is spent by D1, not by the Worker. */
let inDatabase = 0
let queries = 0
const cpu = () => {
  const u = process.cpuUsage()
  return (u.user + u.system) / 1000
}
const timed = (fn) => {
  const start = cpu()
  try {
    return fn()
  } finally {
    inDatabase += cpu() - start
  }
}
const cache = new Map()
const statement = (sql, args = []) => {
  // D1 answers with JSON, and reading that JSON is work of the Worker. So it is parsed outside the timer.
  const execute = () => JSON.parse(timed(() => JSON.stringify(query())))
  const query = () => {
      let s = cache.get(sql)
      if (!s) cache.set(sql, (s = sqlite.prepare(sql)))
      queries++
      if (/^\s*(SELECT|WITH)|RETURNING/i.test(sql)) return { success: true, results: s.all(...args), meta: { changes: 0 } }
      return { success: true, results: [], meta: { changes: Number(s.run(...args).changes) } }
  }
  return {
    execute,
    bind: (...a) => statement(sql, a),
    all: async () => execute(),
    run: async () => execute(),
    first: async (column) => {
      const row = execute().results[0] ?? null
      return column && row ? row[column] : row
    },
  }
}
const DB = {
  prepare: (sql) => statement(sql),
  batch: async (list) => {
    sqlite.exec('BEGIN')
    try {
      const out = list.map((s) => s.execute())
      sqlite.exec('COMMIT')
      return out
    } catch (e) {
      sqlite.exec('ROLLBACK')
      throw e
    }
  },
}
const ORIGIN = 'http://localhost'
const env = { DB, APP_SECRET: 'cpu-measurement-only-'.repeat(3), APP_ENV: 'local', SIGNUP_ENABLED: 'true', PUBLIC_ORIGIN: ORIGIN, WORKER_PLAN: 'paid', EMAIL_PROVIDER: 'mock' }
// Work after the answer counts for the same request.
let background = []
const ctx = { waitUntil: (p) => void background.push(p), passThroughOnException: () => undefined }

let cookie = ''
let csrf = ''
const call = async (method, url, body) => {
  const res = await worker.fetch(
    new Request(`${ORIGIN}/api${url}`, { method, headers: { origin: ORIGIN, cookie, 'x-csrf-token': csrf, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }),
    env,
    ctx,
  )
  await Promise.all(background.splice(0))
  const text = await res.text()
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${text.slice(0, 200)}`)
  return { res, data: text.startsWith('{') ? JSON.parse(text) : null }
}
const rows = []
const measure = async (label, fn, runs = 15) => {
  const all = []
  for (let i = 0; i < runs; i++) {
    inDatabase = 0
    queries = 0
    const start = cpu()
    await fn(i)
    all.push(cpu() - start - inDatabase)
  }
  const sorted = [...all].sort((a, b) => a - b)
  rows.push({ work: label, 'first ms': all[0].toFixed(1), 'median ms': sorted[Math.floor(runs / 2)].toFixed(1), statements: queries })
}

const account = (i) => ({
  userName: 'Cpu', email: `cpu${i}@example.com`, password: 'bench-password-1', language: 'en',
  business: { name: 'Cpu', businessType: 'salon', country: 'NL', timezone: 'Europe/Amsterdam', defaultLanguage: 'en' },
})
await measure('Sign up', (i) => call('POST', '/auth/signup', account(i)), 9)
const link = (kind) => JSON.stringify(sqlite.prepare('SELECT body FROM mock_emails WHERE recipient = ? AND kind = ?').get('cpu0@example.com', kind)).match(/\/([\w-]{40,})/)[1]
await measure('Confirm sign up', () => call('POST', '/auth/signup/confirm', { token: link('signup'), password: 'bench-password-1' }), 1)
await measure('Sign in', async () => {
  cookie = (await call('POST', '/auth/login', { email: 'cpu0@example.com', password: 'bench-password-1' })).res.headers.get('set-cookie').split(';')[0]
}, 9)
const me = (await call('GET', '/auth/me')).data
csrf = me.csrfToken
const t = me.business.id
const service = (await call('GET', '/business/catalog')).data.services[0].id
const insert = (sql) => sqlite.exec(sql)
const count = (n) => `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${n})`
insert(`${count(customers)} INSERT INTO customers (id, tenant_id, first_name, last_name, email, source, created_at, updated_at)
  SELECT 'c' || i, '${t}', 'Name' || (i % 500), 'Example' || i, 'p' || i || '@example.com', 'manual', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z' FROM n`)
insert(`INSERT INTO consents (tenant_id, customer_id, channel, purpose, status, updated_at) SELECT tenant_id, id, 'email', 'marketing', 'granted', created_at FROM customers`)
insert(`${count(visits)} INSERT INTO appointments (id, tenant_id, customer_id, service_id, start_at, status, source, created_at, updated_at)
  SELECT c.id || '-' || i, '${t}', c.id, '${service}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || (i * 40 - 39 + substr(c.id, 2) % 90) || ' days'), 'completed', 'manual', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z' FROM customers c, n`)

await measure('Session', () => call('GET', '/auth/me'))
await measure('Overview', () => call('GET', '/growth/overview'))
await measure('Recommendations', () => call('GET', '/growth/recommendations'))
await measure('Customers, page 1', () => call('GET', '/customers'))
await measure('Customers, due only', () => call('GET', '/customers?status=due'))
await measure('One customer', () => call('GET', '/customers/c5'))
const draft = { name: 'Cpu', channel: 'email', rules: { retention: ['due'] }, content: { en: { subject: 'Hi', body: 'Hi {{first_name}}' } } }
await measure('Campaign preview', () => call('POST', '/campaigns/preview', draft))
await measure('Ask for a new password', () => call('POST', '/auth/password/forgot', { email: 'cpu0@example.com' }), 5)
const cron = async () => {
  await worker.scheduled({ scheduledTime: Date.now() + 61_000 }, env, ctx)
  await Promise.all(background.splice(0))
}
await measure('Job, nothing to do', cron)
const { settings } = (await call('GET', '/business/settings')).data
await call('PUT', '/business/settings', { ...settings, messaging: { ...settings.messaging, quietHoursEnabled: false } })
const { id } = (await call('POST', '/campaigns', draft)).data
await call('POST', `/campaigns/${id}/submit`, {})
await call('POST', `/campaigns/${id}/approve`, {})
const sent = () => sqlite.prepare(`SELECT COUNT(*) AS n FROM messages WHERE status = 'sent'`).get().n
env.WORKER_PLAN = 'free'
await measure('Job, sending (Free limits)', cron, 7)
const free = sent()
env.WORKER_PLAN = 'paid'
await measure('Job, sending (Paid limits)', cron, 1)
const inOneRun = sent() - free
console.log(`${customers} customers, ${customers * visits} visits. Processor time of our code, database excluded.`)
console.table(rows)
console.log(`The sending runs delivered ${free} (Free) and ${inOneRun} (Paid) simulated messages.`)
