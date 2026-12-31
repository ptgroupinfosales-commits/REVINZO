# Deployment

**TEST runs on the Cloudflare Free plan as a demo since 29 December 2026:** <https://revinzo-test.revinzo.workers.dev>, in the separate account
`REVINZO-TEST`. Database `revinzo-test-db` (Western Europe), migrations 0001 to 0016, invented demo data. PRODUCTION does not exist.

**The owner has set `TEST_ACCESS_CODE`.** To change it, open the Worker `revinzo-test` in the Cloudflare dashboard: *Settings*, *Variables and
Secrets*, at least 16 characters.

## Moving to Workers Paid

No rebuild, no new database, no lost data.

1. The owner switches on Workers Paid in the Cloudflare dashboard.
2. In `wrangler.jsonc` under `env.test`: `WORKER_PLAN` to `paid`, and use the line `"limits": { "cpu_ms": 5000 }`.
3. Deploy again. The check refuses one of these settings without the other, and Cloudflare refuses the limit on the Free plan.

To go back, undo step 2 and deploy.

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
3. Optional: **Workers Paid**, switched on by the owner only. On the Free plan a sign-in fails now and then; see
   [CLOUDFLARE_LIMITS.md](CLOUDFLARE_LIMITS.md).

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

Done on 29 December 2026: the database id and the address (`PUBLIC_ORIGIN`) are in `wrangler.jsonc` under `env.test`. `WORKER_PLAN`
is `free`. Then check. This only reads, and stops when the account holds anything other than REVINZO:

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

**In a cloud session** where the token is a network secret, use the command below. Uploading static files needs a temporary token of
Cloudflare, which is replaced there, and fails with 401. This variant puts the web app inside the Worker; content and headers were
compared locally and are the same. Commands there also need `NODE_USE_ENV_PROXY=1`, the account id in `CLOUDFLARE_ACCOUNT_ID` and any
placeholder in `CLOUDFLARE_API_TOKEN`.

```bash
npm run test-env:deploy-bundled
```

### First account

Open the address, enter the access code and sign up. Email is simulated: the page shows the sign-up link in the same browser, and someone who was
invited finds the link to confirm the address inside the app. Links for a new password or a lost second step are never shown there; read them from the database:

```bash
npx wrangler d1 execute DB --env test --remote --command "SELECT recipient, subject, body FROM mock_emails ORDER BY created_at DESC LIMIT 5"
```

Make the first platform administrator with a one-time link. The person opens it, enters the access code, chooses address and password, and sets up
two-step sign-in. After that they reach `/platform`, with prices, resellers and the simulated mailbox. Demo accounts never get these rights on a hosted environment.

```bash
npm run admin -- invite --env test
```

`npm run admin -- list --env test` shows who has the rights; `npm run admin -- revoke ADDRESS --env test` takes them away and signs the person out. A new
link ends the older one. In a cloud session, `npx wrangler` in the script uses the same credentials as every other command there.

Then check `/api/health`, sign out and in, a simulated campaign, unsubscribing, and stopping and resuming. In the Cloudflare dashboard, look
at the processor time of signing in and of the schedule. A new `TEST_ACCESS_CODE` ends the access of all testers at once.

A new schedule can take 15 minutes to start; the first one took 11. To add the invented demo data to TEST once (no administrator account,
and never to production):

```bash
npm run test-env:seed
```

## Brevo, only after approval

Real account email has four locks: `REAL_EMAIL_APPROVED` in `src/worker/email/system-email.ts`, `EMAIL_PROVIDER=brevo` with complete secrets,
`EMAIL_LIVE=true`, and outside production the list `EMAIL_ALLOWED_RECIPIENTS`. An incomplete setup sends nothing; it never falls back silently.

**Preparing, reaches nobody**

1. Make a Brevo account for REVINZO alone, on the Free plan: 300 emails per day, no payment. Brevo puts its own line below emails on this plan.
2. Add a domain of your own as sender domain and set the DNS records that Brevo shows (Brevo code, DKIM, DMARC). It can take up to 48 hours. Gmail and
   `workers.dev` addresses are not suitable.
3. Ask Brevo support to switch **click tracking off** for transactional email. It sends clicks on private links, such as the one for a new password,
   through Brevo's servers. On cheap plans there seems to be no switch for it. Do not go live without an answer that the owner accepts.
4. Make an API key. Do not limit it to fixed IP addresses, because Workers have none.
5. Save the values yourself, each with `npx wrangler secret put <name> --env test`: `BREVO_API_KEY`, `EMAIL_SENDER_ADDRESS`, `EMAIL_SENDER_NAME`,
   `EMAIL_ALLOWED_RECIPIENTS`. Never in the chat or in a file.
6. As administrator open Platform → Email → *Check now*. It reads the account and sends one request that Brevo checks and throws away. Then press *Switch on
   delivery reports*. That makes the webhook at `/api/webhooks/brevo`, with a secret derived from `APP_SECRET`. After a new `APP_SECRET`: press again.
7. Set `EMAIL_PROVIDER` to `brevo` and deploy. Brevo now checks every email and delivers none, so **nobody can sign up or get a new password by email**
   in this state. The simulated mailbox is empty too. Keep it short.

**Going live, needs separate approval**

8. A reviewed commit sets `REAL_EMAIL_APPROVED` to `true` and changes the check in `scripts/check-test-env.mjs`; then `EMAIL_LIVE=true`. TEST reaches only the
   addresses in the list.
9. Try with an own address: confirm the address, get a new password, an address that does not exist (must appear as *Came back*), the spam folder, and where
   the links lead. Look at Platform → Email after each.

What REVINZO does with the reports: a mailbox that does not exist gets nothing for 30 days; after "spam" only emails about the account still go; everything else
is only shown. An administrator can allow an address again. Brevo has its own list of blocked addresses, which has to be cleared in Brevo.

## Messages to customers, not possible yet

Settings alone cannot switch them on. After the owner approves, a reviewed commit sets `REAL_MESSAGES_APPROVED` in `src/worker/providers/registry.ts`,
corrects the "Simulated sending" badge, and removes the refusal in `scripts/check-test-env.mjs`. Then `MESSAGE_PROVIDER=live`, `MESSAGES_LIVE=true`, and as
secrets the Brevo or Twilio values, plus `MESSAGE_ALLOWED_RECIPIENTS` outside production.

## PRODUCTION

Only after the list in SECURITY.md is done and the owner approves. Same steps with `--env production`, its own database and its
own secret.

## Going back

- **Code:** `npx wrangler rollback --env <env>`. The version before migration 0016 or 0017 also works with the database after it (tested locally).
- **Database:** migrations only go forward. Note the time before each migration; D1 Time Travel can restore to that minute, and
  loses everything written after it.
- **Copy:** `npx wrangler d1 export DB --env <env> --remote --output backup.sql`. It blocks the database while it runs and holds personal data:
  keep it out of the repository.
- **First, when messages are involved:** use the platform-wide stop.
