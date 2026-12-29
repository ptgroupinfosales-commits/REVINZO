// Checks before anything is deployed to TEST. Only reads, and never prints a credential.
// Usage: npm run test-env:check            (needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN)
//        npm run test-env:check -- --offline   (only the configuration file)
import { pathToFileURL } from 'node:url'

const NAMES = { worker: 'revinzo-test', database: 'revinzo-test-db' }

/** What is wrong with the configuration file. */
export function configProblems(test, production) {
  const problems = []
  const must = (ok, text) => ok || problems.push(text)
  const db = test.d1_databases?.[0] ?? {}
  must(test.name === NAMES.worker, `The Worker must be called ${NAMES.worker}.`)
  must(test.d1_databases?.length === 1 && db.database_name === NAMES.database, `The only database must be ${NAMES.database}.`)
  must(/^[0-9a-f-]{36}$/.test(db.database_id ?? ''), 'Put the id of the TEST database in wrangler.jsonc.')
  must(db.database_id !== production.d1_databases?.[0]?.database_id, 'TEST and PRODUCTION must not share a database.')
  const origin = test.vars?.PUBLIC_ORIGIN ?? ''
  must(/^https:\/\/[a-z0-9.-]+$/.test(origin), 'Put the address of TEST in PUBLIC_ORIGIN: https, no slash at the end.')
  must(origin !== production.vars?.PUBLIC_ORIGIN, 'TEST and PRODUCTION must not share an address.')
  must(test.vars?.APP_ENV === 'test', 'APP_ENV must be "test". It switches on the access code.')
  const paid = test.vars?.WORKER_PLAN === 'paid'
  must(paid === (test.limits?.cpu_ms > 0), 'WORKER_PLAN "paid" and limits.cpu_ms belong together: use both, or neither on the Free plan.')
  must(test.vars?.EMAIL_LIVE !== 'true', 'Real email is switched on. TEST needs the owner\'s approval for that.')
  must((test.vars?.MESSAGE_PROVIDER ?? 'mock') === 'mock' && !('MESSAGES_LIVE' in (test.vars ?? {})), 'Messages to customers must stay simulated on TEST.')
  for (const name of ['TWILIO_ACCOUNT_SID', 'TWILIO_KEY_SID', 'TWILIO_KEY_SECRET', 'TWILIO_SERVICE_SID', 'APP_SECRET', 'TEST_ACCESS_CODE', 'BREVO_API_KEY', 'EMAIL_SENDER_ADDRESS', 'EMAIL_ALLOWED_RECIPIENTS']) {
    must(!(name in (test.vars ?? {})), `${name} is in wrangler.jsonc. Remove it and use "wrangler secret put".`)
  }
  return problems
}

/** A token covers a whole account, so another product in the same account would be at risk. */
export const foreign = (names) => names.filter((n) => n !== 'revinzo' && !n.startsWith('revinzo-'))

async function accountProblems(account, token) {
  const list = async (path, name) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/${path}?per_page=100`, { headers: { authorization: `Bearer ${token}` } })
    const body = await res.json().catch(() => null)
    if (!res.ok || !body?.success) throw new Error(`Cloudflare answered ${res.status} for ${path}. Check the account id and the rights of the token.`)
    return body.result.map((r) => r[name])
  }
  const others = foreign([...(await list('workers/scripts', 'id')), ...(await list('d1/database', 'name'))])
  return others.length ? [`This account also holds something that is not REVINZO (${others.length} found). Use the separate REVINZO account.`] : []
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { unstable_readConfig: readConfig } = await import('wrangler')
  const read = (env) => readConfig({ config: 'wrangler.jsonc', env })
  const problems = configProblems(read('test'), read('production'))
  if (!process.argv.includes('--offline')) {
    const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env
    if (!account || !token) problems.push('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN of the separate REVINZO account.')
    else problems.push(...(await accountProblems(account, token).catch((e) => [e.message])))
  }
  for (const p of problems) console.log(`- ${p}`)
  console.log(problems.length ? 'TEST is not ready. Nothing was changed.' : 'TEST is ready to deploy.')
  process.exit(problems.length ? 1 : 0)
}
