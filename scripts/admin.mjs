// The first platform administrator. Nobody can become one inside the app: this needs the rights of the database.
// Usage: npm run admin -- invite [--env test]          prints a link that works once, for three days
//        npm run admin -- list   [--env test]
//        npm run admin -- revoke ADDRESS [--env test]  takes the rights away and signs the person out everywhere
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { tool } from './tool.mjs'

const HOURS = 72

/** The link, and the statement that stores its hash. An older link stops working. */
export function invitation(origin, now = Date.now(), token = randomBytes(32).toString('base64url')) {
  const hash = createHash('sha256').update(token).digest('hex')
  const iso = (t) => new Date(t).toISOString()
  return {
    // After the #, so it reaches no server and no log before the form is sent.
    link: `${origin}/admin-setup#${token}`,
    sql: `DELETE FROM admin_invites; INSERT INTO admin_invites (token_hash, created_at, expires_at) VALUES ('${hash}', '${iso(now)}', '${iso(now + HOURS * 3_600_000)}')`,
  }
}

export function revocation(address) {
  const email = String(address ?? '').trim().toLowerCase()
  if (!/^[^\s'"@;]+@[^\s'"@;]+$/.test(email)) throw new Error('Give the address of the administrator.')
  return `UPDATE users SET is_platform_admin = 0 WHERE email = '${email}'; DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = '${email}')`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const at = args.indexOf('--env')
  const env = at < 0 ? null : args.splice(at, 2)[1]
  if (env !== null && env !== 'test') {
    console.error('Only "--env test", or nothing for your own computer. Production needs the approval of the owner.')
    process.exit(1)
  }
  const { unstable_readConfig: readConfig } = await import('wrangler')
  const origin = readConfig({ config: 'wrangler.jsonc', ...(env ? { env } : {}) }).vars.PUBLIC_ORIGIN
  const run = (sql) => {
    const out = execFileSync(...tool('wrangler', ['d1', 'execute', 'DB', ...(env ? ['--env', env, '--remote'] : ['--local']), '--json', '--command', sql]), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return JSON.parse(out.slice(out.indexOf('[')))
  }
  try {
    const [command, address] = args
    if (command === 'invite') {
      const { link, sql } = invitation(origin)
      run(sql)
      console.log(`Give this link to the administrator and to nobody else. It works once, for ${HOURS} hours:\n${link}`)
    } else if (command === 'list') {
      const [{ results }] = run('SELECT email, name, totp_enabled_at IS NOT NULL AS two_step, created_at FROM users WHERE is_platform_admin = 1')
      console.log(results.length ? results : 'Nobody is platform administrator.')
    } else if (command === 'revoke') {
      const [changed] = run(revocation(address))
      console.log(changed.meta?.changes === 0 ? 'No such account.' : 'Done.')
    } else console.log('Use: invite, list or revoke ADDRESS.')
  } catch (error) {
    // Without the arguments of the command, which the full error would repeat.
    console.error(error.stderr ? String(error.stderr).slice(0, 500) : error.message.split('\n')[0])
    process.exit(1)
  }
}
