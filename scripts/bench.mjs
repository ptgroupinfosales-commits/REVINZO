// Measures the API with a large, invented business in a throw-away local database.
// Usage: node scripts/bench.mjs [customers] [visits per customer] [other businesses]
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { stop, tool } from './tool.mjs'

const [customers = 10_000, visits = 8, others = 200] = process.argv.slice(2).map(Number)
const PORT = 4188
const ORIGIN = `http://localhost:${PORT}`
const dir = mkdtempSync(path.join(tmpdir(), 'revinzo-bench-'))
const env = { ...process.env, CI: '1' }
const wrangler = (...args) => execFileSync(...tool('wrangler', [...args, '--persist-to', dir]), { stdio: ['ignore', 'ignore', 'pipe'], env })
let server
try {
  wrangler('d1', 'migrations', 'apply', 'DB', '--local')
  server = spawn(...tool('wrangler', ['dev', '--port', String(PORT), '--persist-to', dir, '--var', `PUBLIC_ORIGIN:${ORIGIN}`, '--var', `APP_SECRET:${'bench-only-secret-'.repeat(3)}`]), { stdio: 'ignore', env, detached: true })
  for (let i = 0; ; i++) {
    if ((await fetch(`${ORIGIN}/api/health`).catch(() => null))?.ok) break
    if (i > 60) throw new Error('The local server did not start.')
    await new Promise((r) => setTimeout(r, 500))
  }
  let cookie = ''
  let csrf = ''
  const call = async (method, url, body) => {
    const started = performance.now()
    const res = await fetch(`${ORIGIN}/api${url}`, { method, headers: { origin: ORIGIN, cookie, 'x-csrf-token': csrf, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
    const text = await res.text()
    if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${text.slice(0, 200)}`)
    return { ms: performance.now() - started, kb: text.length / 1024, res, data: text.startsWith('{') ? JSON.parse(text) : null }
  }
  await call('POST', '/auth/signup', {
    userName: 'Bench', email: 'bench@example.com', password: 'bench-password-1', language: 'en',
    business: { name: 'Bench', businessType: 'salon', country: 'NL', timezone: 'Europe/Amsterdam', defaultLanguage: 'en' },
  })
  // The account exists only after the link in the simulated email.
  let mail
  for (let i = 0; !mail && i < 100; i++) {
    await new Promise((r) => setTimeout(r, 50))
    mail = (await call('GET', '/dev/mailbox')).data.emails[0]
  }
  const token = mail.body.match(/confirm-signup\/([\w-]+)/)[1]
  const signup = await call('POST', '/auth/signup/confirm', { token, password: 'bench-password-1' })
  cookie = signup.res.headers.get('set-cookie').split(';')[0]
  const me = await call('GET', '/auth/me')
  csrf = me.data.csrfToken
  const t = me.data.business.id
  const service = (await call('GET', '/business/catalog')).data.services[0].id
  const count = (n) => `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${n})`
  writeFileSync(
    path.join(dir, 'bench.sql'),
    `${count(customers)} INSERT INTO customers (id, tenant_id, first_name, last_name, email, source, created_at, updated_at)
       SELECT 'c' || i, '${t}', 'Name' || (i % 500), 'Example' || i, 'p' || i || '@example.com', 'manual', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z' FROM n;
     INSERT INTO consents (tenant_id, customer_id, channel, purpose, status, updated_at) SELECT tenant_id, id, 'email', 'marketing', 'granted', created_at FROM customers;
     ${count(visits)} INSERT INTO appointments (id, tenant_id, customer_id, service_id, start_at, status, source, created_at, updated_at)
       SELECT c.id || '-' || i, '${t}', c.id, '${service}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || (i * 40 - 39 + substr(c.id, 2) % 90) || ' days'), 'completed', 'manual', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z' FROM customers c, n;
     ${count(others)} INSERT INTO tenants (id, name, business_type, country, timezone, default_language, created_at, updated_at)
       SELECT 't' || i, 'Other ' || i, 'salon', 'NL', 'Europe/Amsterdam', 'en', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z' FROM n;`,
  )
  wrangler('d1', 'execute', 'DB', '--local', '--yes', '--file', path.join(dir, 'bench.sql'))

  const draft = { name: 'Bench', channel: 'email', rules: { retention: ['due'] }, content: { en: { subject: 'Hi', body: 'Hi {{first_name}}' } } }
  const rows = []
  if (process.env.PROGRESS) console.error('loaded')
  const measure = async (label, method, url, body, runs = 5) => {
    const all = []
    for (let i = 0; i < runs; i++) all.push(await call(method, url, body))
    const ms = all.map((r) => r.ms).sort((a, b) => a - b)
    rows.push({ request: label, 'median ms': Math.round(ms[Math.floor(runs / 2)]), 'slowest ms': Math.round(ms.at(-1)), KB: Math.round(all[0].kb) })
    return all[0].data
  }
  // The rows went in behind the back of the app, as after an update of the app: the first reader pays for everyone.
  await measure('First read after everything changed', 'GET', '/growth/overview', undefined, 1)
  await measure('Session', 'GET', '/auth/me')
  await measure('Overview', 'GET', '/growth/overview')
  await measure('Recommendations', 'GET', '/growth/recommendations')
  await measure('Customers, page 1', 'GET', '/customers')
  await measure('Customers, last page', 'GET', `/customers?page=${Math.ceil(customers / 25)}`)
  await measure('Customers, search', 'GET', '/customers?q=example77')
  await measure('Customers, due only', 'GET', '/customers?status=due')
  await measure('One customer', 'GET', '/customers/c5')
  await measure('Possible duplicates', 'GET', '/customers/duplicates')
  await measure('Reports', 'GET', '/reports')
  await measure('My businesses', 'GET', '/auth/businesses')
  await call('POST', '/growth/segments', { name: 'Regulars', rules: { retention: ['due'], minVisits: 3 } })
  await measure('Segments', 'GET', '/growth/segments')
  await call('PUT', '/loyalty/program', { active: true, pointsPerVisit: 10, referralPoints: 0 })
  wrangler('d1', 'execute', 'DB', '--local', '--command', `UPDATE loyalty_programs SET started_at = '2000-01-01T00:00:00.000Z'`)
  await measure('Loyalty, first count', 'GET', '/loyalty', undefined, 1)
  await measure('Loyalty', 'GET', '/loyalty')
  await measure('Loyalty of one customer', 'GET', '/loyalty/customers/c5')
  await measure('Campaign preview', 'POST', '/campaigns/preview', draft)
  const { data } = await call('POST', '/campaigns', draft)
  await call('POST', '/business/suppressions', { channel: 'email', address: 'someone@example.com' })
  await measure('Preview after the first blocked address', 'POST', '/campaigns/preview', draft, 1)
  await measure('Campaign submit', 'POST', `/campaigns/${data.id}/submit`, {}, 1)
  await call('POST', `/campaigns/${data.id}/approve`, {})
  await call('PUT', '/business/settings', await call('GET', '/business/settings').then((r) => ({ ...r.data.settings, messaging: { ...r.data.settings.messaging, quietHoursEnabled: false } })))
  const run = await measure('Send one batch', 'POST', '/campaigns/process', {}, 1)
  await measure('Export CSV', 'GET', '/customers/export.csv', undefined, 1)
  const cron = async () => {
    const started = performance.now()
    const res = await fetch(`${ORIGIN}/cdn-cgi/local/scheduled`)
    return { ok: res.ok, ms: Math.round(performance.now() - started) }
  }
  console.table(rows)
  console.log('First batch:', JSON.stringify(run), '\nScheduled job:', JSON.stringify([await cron(), await cron()]))
} catch (error) {
  console.error(error.stderr?.toString() || error)
  process.exitCode = 1
} finally {
  if (server) stop(server, true)
  rmSync(dir, { recursive: true, force: true })
}
