// Creates .dev.vars with a random local secret and prepares the local database.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { tool } from './tool.mjs'

if (!existsSync('.dev.vars')) {
  writeFileSync('.dev.vars', `APP_SECRET=${randomBytes(32).toString('hex')}\n`, { mode: 0o600 })
  console.log('Created .dev.vars with a random local secret.')
}
execFileSync(...tool('wrangler', ['d1', 'migrations', 'apply', 'DB', '--local']), { stdio: 'inherit', env: { ...process.env, CI: '1' } })
console.log('\nNext: npm run db:seed (synthetic demo data), then npm run dev')
