# Deployment

**Nothing has been created or deployed.** Creating Cloudflare resources needs the owner's explicit permission. The steps below
are prepared but **have not been run**.

| | Local | TEST | PRODUCTION |
| --- | --- | --- | --- |
| Worker | `revinzo-local` | `revinzo-test` | `revinzo` |
| Database | `revinzo-local-db` | `revinzo-test-db` | `revinzo-prod-db` |
| Sign-up | open | open | closed |
| Data | invented | invented only | real, after approval |

`wrangler.jsonc` contains `REPLACE_…` values, so a deployment by accident fails.

## Needed

- A Cloudflare account and permission to use it. Password hashing uses more processor time than the free plan allows, so
  expect to need the paid Workers plan.
- TEST uses the free `workers.dev` address of the account. PRODUCTION needs its own domain.
- An API token with only **Workers Scripts: Edit** and **D1: Edit**, limited to one account, with an end date.

A Cloudflare token covers a whole account, not one app. If ABOOKBEAUTY or Smart Publish run in the same account, the token could
also change them. Use a separate Cloudflare account for REVINZO.

## TEST, after approval

Configuration checked with `npx wrangler deploy --env test --dry-run` on 28 December 2026: it packages correctly.

```bash
npx wrangler d1 create revinzo-test-db
```

Put the database id and the address (`PUBLIC_ORIGIN`) in `wrangler.jsonc` under `env.test`. Then:

```bash
npm run check
```

```bash
npx wrangler d1 migrations apply DB --env test --remote
```

```bash
npx wrangler secret put APP_SECRET --env test
```

Use a random value of at least 32 characters, for example from `openssl rand -hex 32`. Keep a copy in a password manager.

```bash
npm run build && npx wrangler deploy --env test
```

Check `/api/health`, sign up, and stop and resume sending. The demo script refuses remote databases on purpose.

The first platform administrator is appointed by hand in the database: set `is_platform_admin = 1` on that user.

## PRODUCTION

Only after the list in SECURITY.md is done and the owner approves. Same steps with `--env production`, its own database and its
own secret.

## Going back

- **Code:** `npx wrangler rollback --env <env>`.
- **Database:** migrations only go forward. Note the time before each migration; D1 Time Travel can restore to that minute, and
  loses everything written after it.
- **First, when messages are involved:** use the platform-wide stop.
