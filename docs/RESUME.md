# Resume here

State on 29 December 2026. Branch `develop/revinzo-v1`, pull request <https://github.com/ptgroupinfosales-commits/REVINZO/pull/1> (open, not
merged). `git log -1` shows the latest commit. PRODUCTION does not exist.

**V1.1 is built, tested and documented. TEST runs on the Cloudflare Free plan as a demo with invented data.** Details in
[DEPLOYMENT.md](DEPLOYMENT.md).

| | Where |
| --- | --- |
| Summary in Vietnamese | [REPORT_V1.1_VI.md](REPORT_V1.1_VI.md) |
| Test results | [TEST_PLAN.md](TEST_PLAN.md) |
| Open points | [KNOWN_ISSUES.md](KNOWN_ISSUES.md), [SECURITY.md](SECURITY.md) |
| Measurements and the Free plan | [CLOUDFLARE_LIMITS.md](CLOUDFLARE_LIMITS.md) |

## State at the pause of 29 December 2026

- No half-finished code. Migrations 0001 to 0008 are applied locally and on TEST. TEST runs commit `654a8ea`; later commits up to this one only change documents.
- 247 of 247 unit and integration tests and 36 of 36 browser tests passed on that commit.
- TEST held 84 customers, 292 visits, 2 businesses and 4 users before and after migration 0008. Restore point from just before it, kept by
  Cloudflare for 7 days on the Free plan: `00000002-000000f2-00005150-003c92ba5b39c75324d08834aed949cd`. Restoring replaces the whole database, so only on the
  owner's word.
- Loyalty is off on TEST until an owner starts it.

## Unfinished: can be built for free

In this order. Each step: code, texts in four languages, tests, documents, commit, push, then TEST.

1. Security Control (20): a setting that makes two-step sign-in mandatory for the team of one business; an overview of security events for the owner.
2. Smart Loyalty (10): replace the link of a loyalty card that was passed on by mistake; optional expiry of points.
3. Smart Feedback (8): prepare an answer to the customer, sent through `services/delivery.ts` and simulated.
4. Store the return status when a business grows beyond about 10,000 customers; see KNOWN_ISSUES, *Scale*.

Not possible without an outside service or a decision of the owner: modules 4, 5, 6, 12, 14, 15, 16 and 22, and billing.

## For the owner

1. Sign in on TEST and try the new pages; signed-in pages of the hosted version have not been checked by the developer, who has no access code.
2. Renew the API token before 5 January 2027 if more deployments are needed. The running demo does not need it.
3. Native speakers check the Vietnamese, Dutch and Slovak texts, account emails included.
4. Review the pull request.
5. Later, only by the owner's decision: Workers Paid (*Moving to Workers Paid* in DEPLOYMENT), a Brevo account with a verified sender, real email.

## How to continue

1. `git fetch origin develop/revinzo-v1 && git checkout develop/revinzo-v1 && git pull`
2. `npm install`, then `npm run check`, then `npm run test:e2e`. Not at the same time: both use `dist`.
3. Read CLAUDE.md, KNOWN_ISSUES and ROADMAP, and start with the first unfinished item. A new migration gets number 0009; never edit an older one.
4. Before a migration on TEST: `npx wrangler d1 time-travel info DB --env test`, then `npx wrangler d1 migrations apply DB --env test --remote`.
5. Deploying from a cloud session does not touch the secrets. Never print or replace `APP_SECRET` or `TEST_ACCESS_CODE`.

## Cloud sessions of Claude Code

A personal environment named **REVINZO** exists since 29 December 2026 and can reach `api.cloudflare.com` and the address of TEST. The token is stored there as a
network secret and works.

Before any new work: `npm install`, `npm run check`, `npm run test:e2e`. Never merge into `main` or deploy production without the owner. Deploy TEST from there with
`npm run test-env:deploy-bundled`.
