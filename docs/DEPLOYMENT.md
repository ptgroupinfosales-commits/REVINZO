# Deployment

**Nothing has been created or deployed.** The steps for TEST are prepared but **have not been run**, except the dry-run.

| | Local | TEST | PRODUCTION |
| --- | --- | --- | --- |
| Worker | `revinzo-local` | `revinzo-test` | `revinzo` |
| Database | `revinzo-local-db` | `revinzo-test-db` | `revinzo-prod-db` |
| Sign-up | open | open, behind the access code | closed |
| Email | simulated | simulated | Brevo, off until approved |
| Data | invented | invented only | real, after approval |

`wrangler.jsonc` contains `REPLACE_…` values, so a deployment by accident fails.

## What the owner prepares

1. A **separate Cloudflare account** for REVINZO. A token covers a whole account, so ABOOKBEAUTY and Smart Publish must not be in it.
   Open *Workers & Pages* once and choose the `workers.dev` name of the account.
2. An API token with only **Workers Scripts: Edit** and **D1: Edit**, limited to this account, with an end date.
3. **Workers Paid**, chosen by the owner for TEST on 29 December 2026 and switched on by the owner in the Cloudflare dashboard. On the Free
   plan signing in is not reliable; see [CLOUDFLARE_LIMITS.md](CLOUDFLARE_LIMITS.md).

### Values, and where they belong

| Name | Where |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | Environment of the computer or cloud session that deploys |
| `APP_SECRET` | Worker secret, at least 32 random characters |
| `TEST_ACCESS_CODE` | Worker secret, at least 16 characters; given to testers only |
| `BREVO_API_KEY`, `EMAIL_SENDER_ADDRESS`, `EMAIL_SENDER_NAME`, `EMAIL_ALLOWED_RECIPIENTS` | Worker secrets, only when Brevo is used |

Never in the repository, in a chat or on GitHub. Use different values for PRODUCTION.

## TEST, step by step

```bash
npx wrangler d1 create revinzo-test-db
```

Put the database id and the address (`PUBLIC_ORIGIN`, `https://revinzo-test.<name>.workers.dev`) in `wrangler.jsonc` under `env.test`. `WORKER_PLAN`
is `paid`; set it to `free` if the plan is not active. Then check. This only reads, and stops when the account holds anything other than REVINZO:

```bash
npm run test-env:check
```

```bash
npx wrangler d1 migrations apply DB --env test --remote
```

Both commands below ask for the value. `openssl rand -hex 32` makes a good one. Keep copies in a password manager.

```bash
npx wrangler secret put APP_SECRET --env test
```

```bash
npx wrangler secret put TEST_ACCESS_CODE --env test
```

```bash
npm run test-env:deploy
```

### First account

Open the address, enter the access code and sign up. Email is simulated, so read the link from the database:

```bash
npx wrangler d1 execute DB --env test --remote --command "SELECT recipient, subject, body FROM mock_emails ORDER BY created_at DESC LIMIT 5"
```

Appoint the first platform administrator by hand (fill in the address). That person sets up two-step sign-in at `/platform` and can then read
the simulated mailbox there:

```bash
npx wrangler d1 execute DB --env test --remote --command "UPDATE users SET is_platform_admin = 1 WHERE email = 'ADDRESS'"
```

Then check `/api/health`, sign out and in, a simulated campaign, unsubscribing, and stopping and resuming. In the Cloudflare dashboard, look
at the processor time of signing in and of the schedule. A new `TEST_ACCESS_CODE` ends the access of all testers at once.

The demo script refuses remote databases on purpose. Enter invented data by hand or import an invented CSV file.

## Brevo, only after approval

1. In Brevo: verify the sender and its domain, switch **click tracking off** (it rewrites private links), and check that the key is not limited to
   fixed IP addresses, because Workers have none.
2. Set the four Brevo secrets, and `EMAIL_PROVIDER` to `brevo`. Brevo now checks every email but delivers none.
3. With separate approval, set `EMAIL_LIVE` to `true`. TEST then reaches only the addresses in `EMAIL_ALLOWED_RECIPIENTS`.

An incomplete setup sends nothing; it never falls back silently.

## PRODUCTION

Only after the list in SECURITY.md is done and the owner approves. Same steps with `--env production`, its own database and its
own secret.

## Going back

- **Code:** `npx wrangler rollback --env <env>`.
- **Database:** migrations only go forward. Note the time before each migration; D1 Time Travel can restore to that minute, and
  loses everything written after it.
- **First, when messages are involved:** use the platform-wide stop.
