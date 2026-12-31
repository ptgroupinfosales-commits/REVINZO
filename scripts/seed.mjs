// Fills the LOCAL database, or with --test the TEST database, with invented people and visits. Nothing here is real customer data:
// emails use the reserved example.com domain and phone numbers use the UK ranges reserved for drama use.
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DEFAULT_CARE } from '../src/shared/presets.ts'
import { tool } from './tool.mjs'

const toTest = process.argv.includes('--test')
const extra = process.argv.slice(2).filter((a) => a !== '--test') // e.g. --persist-to <dir>
if (extra.some((a) => a === '--remote' || a.startsWith('--env') || a === '-e') || (toTest && extra.length)) {
  console.error('The demo data is for the local database, or with --test for the TEST database. Never for production.')
  process.exit(1)
}
const target = toTest ? ['--env', 'test', '--remote'] : ['--local']
const d1 = (args, stdio) => execFileSync(...tool('wrangler', ['d1', 'execute', 'DB', ...target, '--yes', ...args, ...extra]), { stdio, env: { ...process.env, CI: '1' } })
if (toTest) {
  const [{ results }] = JSON.parse(d1(['--json', '--command', "SELECT COUNT(*) AS n FROM users WHERE email IN ('owner@example.com', 'manager@example.com', 'staff@example.com', 'nails@example.com')"], ['ignore', 'pipe', 'inherit']))
  if (results[0].n > 0) {
    console.error('TEST already has the demo data. Nothing was changed.')
    process.exit(1)
  }
}

const PASSWORD = 'demo-password-2026'
const now = Date.now()
const DAY = 86_400_000
const iso = (days, hour = 11) => {
  const d = new Date(now + days * DAY)
  d.setUTCHours(hour, 0, 0, 0)
  return d.toISOString()
}
// Same sequence every run, so screenshots and bug reports are comparable.
let seed = 7
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const pick = (list) => list[Math.floor(random() * list.length)]

const lit = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`)
const sql = []
const insert = (table, row) => sql.push(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(lit).join(', ')});`)

const hash = (password) => {
  const salt = randomBytes(16).toString('base64url')
  return `scrypt$16384$8$5$${salt}$${scryptSync(password, salt, 32, { N: 16384, r: 8, p: 5, maxmem: 64 * 1024 * 1024 }).toString('hex')}`
}
const user = (email, name, admin = 0) => {
  const id = randomUUID()
  insert('users', { id, email, name, password_hash: hash(PASSWORD), language: 'en', is_platform_admin: admin, email_verified_at: iso(-200), created_at: iso(-200), updated_at: iso(-200) })
  return id
}

function business({ name, type, services, staff, language, customers }) {
  const t = randomUUID()
  const settings = { contact: { phone: '+44 20 7946 0100', address: 'Example Street 1\n1000 AA Amsterdam', website: 'https://example.com', bookingUrl: 'https://example.com/book' } }
  insert('tenants', { id: t, name, business_type: type, country: 'NL', timezone: 'Europe/Amsterdam', default_language: language, onboarded_at: iso(-199), settings: JSON.stringify(settings), created_at: iso(-200), updated_at: iso(-200) })
  const serviceRows = services.map(([n, days]) => ({ id: randomUUID(), n, days }))
  for (const s of serviceRows) insert('services', { id: s.id, tenant_id: t, name: s.n, return_interval_days: s.days, created_at: iso(-200) })
  const staffRows = staff.map((n) => ({ id: randomUUID(), n }))
  for (const s of staffRows) insert('staff_members', { id: s.id, tenant_id: t, name: s.n, created_at: iso(-200) })
  insert('qr_pages', { tenant_id: t, code: randomBytes(9).toString('base64url'), published: 1, config: JSON.stringify({ headline: `Welcome to ${name}`, description: 'This is a demo page with invented data.', openingHours: 'Tue – Sat 9:00 – 18:00' }), updated_at: iso(-1) })
  // Off, as for every new business.
  for (const [kind, rule] of Object.entries(DEFAULT_CARE)) {
    const variant = kind === 'win_back' || kind === 'birthday' ? kind : null
    insert('care_rules', { id: randomUUID(), tenant_id: t, kind: variant === 'win_back' ? 'rebook_reminder' : variant ? 'thank_you' : kind, variant, channel: 'email', offset_hours: rule.offsetHours, content: JSON.stringify(rule.content), created_at: iso(-200), updated_at: iso(-200) })
  }
  insert('templates', {
    id: randomUUID(), tenant_id: t, name: 'Time to return', kind: 'campaign', created_at: iso(-190), updated_at: iso(-190),
    content: JSON.stringify({
      en: { subject: 'See you again at {{business_name}}?', body: 'Hi {{first_name}}, it has been a while since your last visit. Book your next one: {{booking_link}}' },
      nl: { subject: 'Zien we je weer bij {{business_name}}?', body: 'Hoi {{first_name}}, je laatste bezoek is alweer even geleden. Boek je volgende: {{booking_link}}' },
      vi: { subject: 'Hẹn gặp lại bạn tại {{business_name}}?', body: 'Chào {{first_name}}, đã một thời gian kể từ lần ghé gần nhất. Đặt lịch tiếp theo: {{booking_link}}' },
      sk: { subject: 'Uvidíme sa opäť v {{business_name}}?', body: 'Dobrý deň, {{first_name}}, od vašej poslednej návštevy už uplynul nejaký čas. Rezervujte si ďalšiu: {{booking_link}}' },
    }),
  })
  const FIRST = ['Emma', 'Noah', 'Linh', 'Sofia', 'Daan', 'Katarina', 'Minh', 'Julia', 'Lucas', 'Eva', 'Thao', 'Peter', 'Anna', 'Milan', 'Sara', 'Quang', 'Nina', 'Tomas', 'Lotte', 'Mai']
  const LAST = ['Example', 'Sample', 'Demo', 'Testman', 'Placeholder', 'Fictief', 'Mau', 'Vzor']
  for (let i = 0; i < customers; i++) {
    const id = randomUUID()
    const first = FIRST[i % FIRST.length]
    const service = pick(serviceRows)
    const interval = service.days ?? 42
    // A spread of regulars, people who are due, people who stayed away and brand-new customers.
    const kind = ['regular', 'due', 'regular', 'inactive', 'booked', 'new'][i % 6]
    const rhythm = Math.max(12, Math.round(interval * (0.8 + random() * 0.4)))
    const last = { regular: Math.round(rhythm * random() * 0.7) + 1, booked: Math.round(rhythm * 0.8), due: rhythm + 4, inactive: Math.min(175, Math.max(95, rhythm * 3)), new: 2 + Math.round(random() * 9) }[kind]
    const visits = []
    for (let d = last; d < 185 && visits.length < (kind === 'new' ? 1 : 6); d += rhythm + Math.round(random() * 6 - 3)) visits.push(d)
    const first_seen = iso(-Math.max(...visits))
    const phone = i % 5 === 4 ? null : `+447700900${String(100 + i * 3).padStart(3, '0')}`
    insert('customers', {
      id, tenant_id: t, first_name: first, last_name: LAST[(i * 3) % LAST.length], email: `${first.toLowerCase()}${i}@example.com`, phone,
      language: pick(['nl', 'en', 'vi', 'sk', null]), preferred_staff_id: random() < 0.5 ? pick(staffRows).id : null, notes: '', source: 'manual', created_at: first_seen, updated_at: first_seen,
    })
    if (i % 7 === 0) insert('customer_tags', { tenant_id: t, customer_id: id, tag: 'vip' })
    if (i % 4 === 0) insert('customer_tags', { tenant_id: t, customer_id: id, tag: service.n.toLowerCase() })
    for (const d of visits) insert('appointments', { id: randomUUID(), tenant_id: t, customer_id: id, service_id: service.id, staff_id: pick(staffRows).id, start_at: iso(-d, 8 + Math.floor(random() * 8)), status: random() < 0.04 ? 'no_show' : 'completed', source: 'manual', created_at: iso(-d), updated_at: iso(-d) })
    if (kind === 'booked') insert('appointments', { id: randomUUID(), tenant_id: t, customer_id: id, service_id: service.id, staff_id: pick(staffRows).id, start_at: iso(3 + (i % 9), 10), status: 'booked', source: 'manual', created_at: iso(-3), updated_at: iso(-3) })
    if (i % 5 !== 1) {
      insert('consent_events', { id: randomUUID(), tenant_id: t, customer_id: id, channel: 'email', purpose: 'marketing', action: 'granted', source: 'staff', evidence: 'Synthetic demo consent', created_at: first_seen })
      insert('consents', { tenant_id: t, customer_id: id, channel: 'email', purpose: 'marketing', status: 'granted', updated_at: first_seen })
    }
  }
  return t
}
const member = (tenant_id, user_id, role) => insert('memberships', { tenant_id, user_id, role, created_at: iso(-200) })

const owner = user('owner@example.com', 'Olivia Demo')
const studio = business({ name: 'Studio Demo', type: 'salon', language: 'nl', customers: 60, services: [['Haircut', 42], ['Colouring', 56], ['Highlights', 84]], staff: ['Mila', 'Bao', 'Jonas'] })
member(studio, owner, 'owner')
member(studio, user('manager@example.com', 'Max Demo'), 'manager')
member(studio, user('staff@example.com', 'Sam Demo'), 'staff')
const nails = business({ name: 'Nails Demo', type: 'nails', language: 'vi', customers: 24, services: [['Gel manicure', 21], ['Pedicure', 35]], staff: ['Lan', 'Hoa'] })
member(nails, user('nails@example.com', 'Lan Demo'), 'owner')
member(nails, owner, 'manager')
// The password is public. In TEST the access code keeps strangers out, but an administrator account would still be too much.
if (!toTest) user('admin@example.com', 'PT-GROUP Demo Admin', 1)

const dir = mkdtempSync(path.join(tmpdir(), 'revinzo-seed-'))
try {
  writeFileSync(path.join(dir, 'seed.sql'), sql.join('\n'))
  d1(['--file', path.join(dir, 'seed.sql')], ['ignore', 'ignore', 'inherit'])
} catch {
  console.error('\nSeeding failed. If the demo data already exists, run: npm run db:reset && npm run db:seed')
  process.exit(1)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
console.log(`Demo data added (invented people only). Password for every account: ${PASSWORD}
  owner@example.com    owner of Studio Demo, manager of Nails Demo
  manager@example.com  manager of Studio Demo
  staff@example.com    staff of Studio Demo
  nails@example.com    owner of Nails Demo${toTest ? '' : '\n  admin@example.com    platform administrator (asks you to set up two-step sign-in first)'}`)
