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
| Proposed prices and resellers, in Vietnamese | [COMMERCIAL_PLAN_VI.md](COMMERCIAL_PLAN_VI.md) |
| Measurements and the Free plan | [CLOUDFLARE_LIMITS.md](CLOUDFLARE_LIMITS.md) |

## State on 29 December 2026

- No half-finished code. Migrations 0001 to 0013 are applied locally and on TEST.
- Test results are in TEST_PLAN. TEST holds 84 customers, 292 visits, 2 businesses and 4 users, unchanged by the migrations.
- TEST runs commit `f52675b`, Worker version `11a7b33e-b7d6-4a0f-99f2-2162d1bc6c25`. Later commits only change documentation.
- Point before migration 0013, usable until 5 January 2027: bookmark `00000002-00000102-00005150-078d453b31233b65eaa43a1440ad807d`. The code of
  `b9af86a` also works without going back in the database.
- Restore points of the TEST database are kept by Cloudflare for 7 days on the Free plan. Restoring replaces the whole database, so only on the owner's word.
- Loyalty and the two-step rule are off on TEST until an owner switches them on.

## Unfinished

Nothing is half finished. Useful next, free of charge: bounce handling for a real email provider, a cheaper first count of the reports, and
closing the small gap when two people reach a plan limit at the same moment.

Not possible without an outside service or a decision of the owner: modules 4, 5, 6, 12, 14, 15, 16 and 22 for real (simulated under Settings → Upcoming
features), prices and payment, real messages.

## For the owner

1. Sign in on TEST and try the new pages; signed-in pages of the hosted version have not been checked by the developer, who has no access code.
2. Renew the API token before 5 January 2027 if more deployments are needed. The running demo does not need it.
3. Native speakers check the Vietnamese, Dutch and Slovak texts, account emails included.
4. Review the pull request.
5. Decide on the plans, prices and resellers: [COMMERCIAL_PLAN_VI.md](COMMERCIAL_PLAN_VI.md).
6. Later, only by the owner's decision: Workers Paid (*Moving to Workers Paid* in DEPLOYMENT), a Brevo account with a verified sender, real email.

## How to continue

1. `git fetch origin develop/revinzo-v1 && git checkout develop/revinzo-v1 && git pull`
2. `npm install`, then `npm run check`, then `npm run test:e2e` (about 4 minutes). Not at the same time: both use `dist`.
3. Read CLAUDE.md, KNOWN_ISSUES and ROADMAP, and start with the first unfinished item. A new migration gets number 0014; never edit an older one.
4. Before a migration on TEST: `npx wrangler d1 time-travel info DB --env test`, then `npx wrangler d1 migrations apply DB --env test --remote`.
5. Deploying from a cloud session does not touch the secrets. Never print or replace `APP_SECRET` or `TEST_ACCESS_CODE`.

## Cloud sessions of Claude Code

A personal environment named **REVINZO** exists since 29 December 2026 and can reach `api.cloudflare.com` and the address of TEST. The token is stored there as a
network secret and works.

Before any new work: `npm install`, `npm run check`, `npm run test:e2e`. Never merge into `main` or deploy production without the owner. Deploy TEST from there with
`npm run test-env:deploy-bundled`.
