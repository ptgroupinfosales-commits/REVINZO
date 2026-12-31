import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error a plain script without types
import { invitation, revocation } from '../../scripts/admin.mjs'
// @ts-expect-error a plain script without types
import { configProblems, foreign } from '../../scripts/check-test-env.mjs'
// @ts-expect-error a plain script without types
import { tool } from '../../scripts/tool.mjs'

const read = (dir: string): { file: string; text: string }[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(ts|sql)$/.test(f))
    .map((f) => ({ file: f.replaceAll('\\', '/'), text: readFileSync(path.join(dir, f), 'utf8') }))

describe('the source code', () => {
  /** Reviewed one by one: clean-up of everything that is old, and rows found by a secret or by the signed-in person. */
  const REVIEWED = [
    /^DELETE FROM (sessions|invitations|checkins|booking_requests) WHERE [^;]*(expires_at|created_at) < \?$/,
    /^UPDATE import_rows SET data = NULL, before_data = NULL WHERE data IS NOT NULL AND import_id IN \(SELECT id FROM imports WHERE created_at < \?\)$/,
    /^(DELETE FROM|UPDATE) sessions .*WHERE (token_hash = \?|user_id = \?)/,
    /^SELECT token_hash = \?1 AS current, .* FROM sessions WHERE user_id = \?2/,
    /^DELETE FROM consent_requests WHERE token_hash = \?$/,
    /^UPDATE invitations SET accepted_at = \? WHERE id = \? AND accepted_at IS NULL$/,
    // The condition is a constant that starts with the tenant.
    /^SELECT (c\.id\b.*|COUNT\(\*\) AS n) FROM customers c WHERE \$\{where\}/,
  ]

  it('names the business in every query on data of a business', () => {
    const schema = read('migrations').map((f) => f.text).join('\n')
    const tables = [...schema.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\)/g)].filter((m) => m[2]!.includes('tenant_id')).map((m) => m[1]!)
    expect(tables.length).toBeGreaterThan(25)
    const found: string[] = []
    for (const { file, text } of read('src/worker')) {
      for (const m of text.matchAll(/prepare\(\s*(`[^`]*`|'[^']*')/g)) {
        const sql = m[1]!.slice(1, -1).replace(/\s+/g, ' ').trim()
        const used = [...sql.matchAll(/(?:FROM|JOIN|INTO|UPDATE) (\w+)/g)].some((t) => tables.includes(t[1]!))
        if (used && !sql.includes('tenant_id') && !REVIEWED.some((r) => r.test(sql))) found.push(`${file}: ${sql}`)
      }
    }
    expect(found).toEqual([])
    expect(readFileSync('src/worker/routes/customers.ts', 'utf8')).toMatch(/const where = `c\.tenant_id = \?1 AND/)
  })

  it('keeps simulations away from everything real', () => {
    const files = [readFileSync('src/worker/routes/lab.ts', 'utf8'), readFileSync('src/shared/domain/lab.ts', 'utf8')]
    const tables = files.flatMap((t) => [...t.matchAll(/(?:FROM|JOIN|INTO|UPDATE) ([a-z_]+)/g)].map((m) => m[1]))
    expect([...new Set(tables)]).toEqual(['lab_states'])
    // Neither the outbox nor a provider nor a service with database access.
    for (const t of files) expect(t).not.toMatch(/from '\.\.\/(services|providers|email)\/|fetch\(/)
  })

  it('shows a reseller no table with customers, messages or people of a business', () => {
    const files = [readFileSync('src/worker/routes/reseller.ts', 'utf8'), readFileSync('src/worker/services/resellers.ts', 'utf8')]
    const tables = files.flatMap((t) => [...t.matchAll(/(?:FROM|JOIN|INTO|UPDATE) ([a-z_]+)/g)].map((m) => m[1]))
    expect([...new Set(tables)].sort()).toEqual(['memberships', 'reseller_businesses', 'reseller_users', 'resellers', 'subscriptions', 'tenants'])
  })

  it('asks for a permission on every route of a business', () => {
    const open: string[] = []
    for (const { file, text } of read('src/worker/routes')) {
      if (['auth.ts', 'public.ts', 'webhooks.ts'].includes(file) || /^\w+\.use\(.*(allow\(|requirePlatformAdmin|requireReseller)/m.test(text)) continue
      for (const m of text.matchAll(/^\w+\.(get|post|put|patch|delete)\('([^']+)',(.*)$/gm)) if (!m[3]!.includes('allow(')) open.push(`${file} ${m[1]} ${m[2]}`)
    }
    // Names of services and staff: every member of the business needs them to record a visit.
    expect(open).toEqual(['business.ts get /catalog'])
  })

  it('proves the caller first in every route for other computers', () => {
    const text = readFileSync('src/worker/routes/webhooks.ts', 'utf8')
    const routes = [...text.matchAll(/^webhooks\.(\w+)\(.*\r?\n(.*)$/gm)]
    expect(routes.length).toBeGreaterThan(0)
    for (const m of routes) expect(m[2]).toMatch(/if \(!safeEqual\(.*throw new ApiError\(401/)
  })
})

describe('the script for the first administrator', () => {
  it('stores only the hash of a long random link and ends the older ones', () => {
    const [a, b] = [invitation('https://test.example.com', 0), invitation('https://test.example.com', 0)]
    const token = a.link.split('/admin-setup#')[1]!
    expect(token).toMatch(/^[\w-]{43}$/)
    expect(b.link).not.toBe(a.link)
    expect(a.sql).not.toContain(token)
    expect(a.sql).toMatch(/^DELETE FROM admin_invites; INSERT .*'[0-9a-f]{64}', '1970-01-01T00:00:00.000Z', '1970-01-04T00:00:00.000Z'\)$/)
  })
  it('takes an address only when it cannot change the statement', () => {
    expect(revocation(' Boss@Example.com ')).toContain("email = 'boss@example.com'")
    for (const bad of [undefined, '', 'boss', "a'b@c.de", "x@y.z' OR 1=1", 'a@b.c;d']) expect(() => revocation(bad)).toThrow('Give the address')
  })
  it('is the only way to become administrator', () => {
    const writes = read('src/worker').flatMap(({ file, text }) => [...text.matchAll(/(INSERT INTO users[^`]*is_platform_admin|SET[^`;']*is_platform_admin)/g)].map(() => file))
    expect(writes).toEqual(['routes/auth.ts'])
  })
})

describe('the check before a TEST deployment', () => {
  const config = (name: string, id: string, vars = {}) => ({ name, d1_databases: [{ database_name: `${name}-db`, database_id: id }], vars: { APP_ENV: 'test', PUBLIC_ORIGIN: `https://${name}.example.com`, ...vars } })
  const id = '0b5e6e0c-55f3-4c6e-9d0c-1c2d3e4f5a6b'
  const production = config('revinzo', 'REPLACE')
  it('accepts a complete configuration and names what is missing', () => {
    expect(configProblems(config('revinzo-test', id), production)).toEqual([])
    expect(configProblems(config('revinzo-test', 'REPLACE_WITH_ID'), production)).toHaveLength(1)
    expect(configProblems(config('revinzo-test', id), config('revinzo', id))).toHaveLength(1)
    expect(configProblems(config('revinzo-test', id, { BREVO_API_KEY: 'x' }), production).join()).toContain('BREVO_API_KEY')
    expect(configProblems(config('revinzo-test', id, { WORKER_PLAN: 'paid' }), production)).toHaveLength(1)
    expect(configProblems({ ...config('revinzo-test', id, { WORKER_PLAN: 'paid' }), limits: { cpu_ms: 5000 } }, production)).toEqual([])
    expect(configProblems(config('revinzo-test', id, { EMAIL_LIVE: 'true' }), production)).toHaveLength(1)
    expect(configProblems(config('revinzo-test', id, { MESSAGE_PROVIDER: 'live' }), production)).toHaveLength(1)
    expect(configProblems(config('something-else', id), production).length).toBeGreaterThan(0)
  })
  it('notices an account that is shared with another product', () => {
    expect(foreign(['revinzo-test', 'revinzo-test-db', 'revinzo'])).toEqual([])
    expect(foreign(['revinzo-test', 'other-app', 'revinzoish'])).toEqual(['other-app', 'revinzoish'])
  })
})

describe('programs that our scripts start', () => {
  it('run with the same Node, without npx or a shell, so they work on Windows too', () => {
    for (const dir of ['scripts', 'e2e'])
      for (const f of readdirSync(dir)) expect(readFileSync(path.join(dir, f), 'utf8'), f).not.toMatch(/(spawn|spawnSync|execFile|execFileSync)\(\s*['"](npx|npm|node)['"]|\bexecSync\(|shell: true/)
    const [program, args] = tool('wrangler', ['d1', '--command', 'SELECT "a b"; & | %PATH%']) as [string, string[]]
    expect(program).toBe(process.execPath)
    expect(args.slice(1)).toEqual(['d1', '--command', 'SELECT "a b"; & | %PATH%'])
    for (const name of ['wrangler', 'vite']) expect(execFileSync(...(tool(name, ['--version']) as [string, string[]]), { encoding: 'utf8' })).toMatch(/\d+\.\d+/)
  })
})
