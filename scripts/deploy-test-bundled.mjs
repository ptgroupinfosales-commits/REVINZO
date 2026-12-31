// Deploys TEST with the web app inside the Worker instead of as separate static files.
// Needed in cloud sessions that add the Cloudflare token on the way out: uploading static files uses a temporary token of
// its own, which gets replaced there, and Cloudflare then answers 401. Everywhere else use `npm run test-env:deploy`.
// Usage: npm run build && node scripts/deploy-test-bundled.mjs [arguments for wrangler deploy, or --prepare]
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { unstable_readConfig as readConfig } from 'wrangler'
import { tool } from './tool.mjs'

const OUT = '.wrangler/test-bundled'
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const files = []
for (const f of readdirSync('dist', { recursive: true, encoding: 'utf8' })) {
  const full = path.join('dist', f)
  if (f === '_headers' || !statSync(full).isFile()) continue
  const type = TYPES[path.extname(f)]
  if (!type) throw new Error(`No content type for ${f}`)
  const body = readFileSync(full)
  writeFileSync(`${OUT}/${files.length}.bin`, body)
  files.push({ path: `/${f.replaceAll('\\', '/')}`, type, etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"` })
}
// The same headers as the static files get, read from the same file.
const headers = []
for (const line of readFileSync('dist/_headers', 'utf8').split('\n')) {
  if (/^\/\S*$/.test(line)) headers.push([line.replace(/\*$/, ''), []])
  else if (line.trim() && !line.startsWith('#')) headers.at(-1)[1].push([line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()])
}

// As binary modules, so serving a file costs next to no processor time.
writeFileSync(
  `${OUT}/files.js`,
  `${files.map((_, i) => `import f${i} from './${i}.bin'`).join('\n')}
export const files = { ${files.map(({ path: p, type, etag }, i) => `${JSON.stringify(p)}: { type: ${JSON.stringify(type)}, etag: ${JSON.stringify(etag)}, body: f${i} }`).join(',\n')} }
export const headers = ${JSON.stringify(headers)}\n`,
)
writeFileSync(
  `${OUT}/worker.js`,
  `import app from '../../src/worker/index.ts'
import { files, headers } from './files.js'
export default {
  ...app,
  fetch(request, env, ctx) {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith('/api/')) return app.fetch(request, env, ctx)
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
    // A missing script must not look like a page.
    if (pathname.startsWith('/assets/') && !Object.hasOwn(files, pathname)) return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } })
    const file = Object.hasOwn(files, pathname) ? files[pathname] : files['/index.html']
    // The name of a file in /assets changes with its content, so a browser need not ask again.
    const keep = pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate'
    const h = new Headers({ 'content-type': file.type, 'cache-control': keep, etag: file.etag })
    for (const [prefix, list] of headers) if (pathname.startsWith(prefix)) for (const [k, v] of list) h.set(k, v)
    // Cloudflare may turn the mark into a weak one when it compresses.
    if ((request.headers.get('if-none-match') ?? '').includes(file.etag)) return new Response(null, { status: 304, headers: h })
    return new Response(request.method === 'HEAD' ? null : file.body, { headers: h })
  },
}
`,
)
const c = readConfig({ config: 'wrangler.jsonc', env: 'test' })
if (c.name !== 'revinzo-test') throw new Error('This script is for TEST only.')
const pick = Object.fromEntries(['name', 'compatibility_date', 'compatibility_flags', 'workers_dev', 'preview_urls', ...(c.limits ? ['limits'] : []), 'vars', 'triggers', 'observability'].map((k) => [k, c[k]]))
writeFileSync(`${OUT}/wrangler.json`, JSON.stringify({ ...pick, main: './worker.js', rules: [{ type: 'Data', globs: ['**/*.bin'], fallthrough: false }], d1_databases: c.d1_databases.map((d) => ({ ...d, migrations_dir: '../../migrations' })) }, null, 2))

const args = process.argv.slice(2)
if (!args.includes('--prepare')) process.exit(spawnSync(...tool('wrangler', ['deploy', '-c', `${OUT}/wrangler.json`, ...args]), { stdio: 'inherit' }).status ?? 1)
