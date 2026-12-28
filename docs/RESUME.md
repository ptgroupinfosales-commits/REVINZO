# Resume here

Paused by the owner on 28 December 2026. Branch `develop/revinzo-v1`, pull request
<https://github.com/ptgroupinfosales-commits/REVINZO/pull/1> (open, not merged). Nothing is deployed.

**Latest code commit: `61341c4`.** The commit after it only adds this file and PROGRESS.md.

## Completed (V1.1, local only)

- Sign-up confirmed by email, password reset, confirmation of invited people. Links work once, expire and are stored as hashes.
  A reset ends every session. The answers do not show whether an address has an account.
- Two-step sign-in is mandatory for platform administrators. Recovery without a code takes 3 days and can be cancelled.
- Double opt-in for offers by email (setting, on by default). After an opt-out the customer must always confirm.
- Brevo adapter, tested with invented answers only. Email is simulated by default; real delivery needs `EMAIL_LIVE=true`.
- Screens and texts for all of this in four languages.
- Job limits per Cloudflare plan, a daily message limit, continuation and turns between businesses.
- TEST: access code, `noindex`, configuration, `npm run test-env:check`, `test-env:dry-run` and `test-env:deploy` (never run).
- Review by the developer (an AI agent, not independent). Fixed, with tests: a confirmation racing an opt-out, locking someone out with two-step
  sign-in on their address, hiding warnings by using up the email limit, IPv6 rate limits, unsubscribe links after merging customers.

## Latest test results — 28 December 2026

| Check | Result |
| --- | --- |
| Types and lint | No errors |
| Unit and integration | 211 of 211 passed |
| Browser | 29 of 29 passed |
| Build, dry-run for TEST and PRODUCTION | Passed |
| `npm audit` | 0 known vulnerabilities |

## Measured: Cloudflare Free

Processor time of our code on the development machine, database excluded (`node scripts/cpu.mjs [customers] [visits]`). Hosted
values will differ. The Free plan allows 10 ms per request and per job run.

| Work | 500 customers | 3,000 customers |
| --- | --- | --- |
| Sign in | 189 ms | 176 ms |
| Confirm sign-up | 193 ms | 193 ms |
| Overview | 9.4 ms | 46 ms |
| Campaign preview | 8.7 ms | 49 ms |
| Job that sends 10 messages | 4.2 ms | not measured |

- **Password hashing alone takes about 168 ms, some 17 times the limit.** The Free plan cannot be relied on for signing in, signing up or
  resetting a password. The hashing was not weakened. Workers Paid starts at 5 US dollars per month and was not activated.
- The job fits. One message costs about 18 written and 50 read database rows, so 100,000 written rows per day allow about 5,500
  messages for the whole account. Our limit is 2,000 per day.
- Limits checked in Cloudflare's documentation on GitHub: 1,000 database queries per run, 5 million rows read and 100,000 written
  per day, 500 MB per database, 50 outgoing requests per run, 5 schedules.

## Unfinished (WIP)

1. `docs/CLOUDFLARE_LIMITS.md` does not exist yet, but `src/worker/lib/limits.ts` refers to it. Use the section above.
2. Not updated for V1.1, so partly **outdated**: SECURITY, DEPLOYMENT, KNOWN_ISSUES, ROADMAP, ARCHITECTURE, TEST_PLAN, PRODUCT_SPEC, README,
   MORNING_REPORT. Where they differ from this file, this file is right.
3. Vietnamese report `docs/REPORT_V1.1_VI.md`.
4. Description of the pull request.
5. The TEST environment itself.

## Known issues

- Nothing has run on hosted Cloudflare, and no email has gone through Brevo.
- Email limits are shared by all accounts (150 account emails per day), so many fake requests could use them up.
- An invitation shows the inviter whether the address already has an account.
- In TEST, platform administrators can read the simulated mailbox, including links of other testers.
- The Vietnamese, Dutch and Slovak texts have not been checked by native speakers.
- Local demo: `admin@example.com` must set up two-step sign-in first.
- See also KNOWN_ISSUES.md.

## Exact next steps

1. Check that nothing changed: `npm install`, `npm run check`, `npm run test:e2e`.
2. Finish the documentation, the report and the pull request description (points 1 to 4 above).
3. Owner: create a separate Cloudflare account for REVINZO, and an API token with only *Workers Scripts: Edit* and *D1: Edit* and an end date.
   Provide `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` through the environment settings, never in chat or in the repository.
4. Owner: decide about Workers Paid.
5. After approval: create `revinzo-test-db`, put its id and the TEST address in `wrangler.jsonc`, apply the migrations, set the secrets `APP_SECRET` (32
   characters or more) and `TEST_ACCESS_CODE` (16 or more), run `npm run test-env:check`, then deploy TEST.
6. Brevo later: `BREVO_API_KEY`, `EMAIL_SENDER_ADDRESS`, `EMAIL_SENDER_NAME` and `EMAIL_ALLOWED_RECIPIENTS` as secrets. Real email needs separate approval.

Never merge into `main` or deploy production without the owner.
