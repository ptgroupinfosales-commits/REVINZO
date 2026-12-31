# Resume here

State on 30 December 2026. Branch `develop/revinzo-v1`, pull request <https://github.com/ptgroupinfosales-commits/REVINZO/pull/1> (open, not
merged). `git log -1` shows the latest commit. PRODUCTION does not exist.

**V1.1 is built, tested and documented. TEST runs on the Cloudflare Free plan as a demo with invented data.** Details in
[DEPLOYMENT.md](DEPLOYMENT.md).

| | Where |
| --- | --- |
| Summary in Vietnamese | [REPORT_V1.1_VI.md](REPORT_V1.1_VI.md) |
| Test results | [TEST_PLAN.md](TEST_PLAN.md) |
| Open points | [KNOWN_ISSUES.md](KNOWN_ISSUES.md), [SECURITY.md](SECURITY.md) |
| Prices and resellers, in Vietnamese | [COMMERCIAL_PLAN_VI.md](COMMERCIAL_PLAN_VI.md) |
| Measurements and the Free plan | [CLOUDFLARE_LIMITS.md](CLOUDFLARE_LIMITS.md) |

## State on 30 December 2026

- No half-finished code. Migrations 0001 to 0016 are applied locally and on TEST.
- Test results are in TEST_PLAN. TEST holds 84 customers, 292 visits, 2 businesses and 5 users, one of them the administrator.
- TEST runs commit `d64ae7c`, Worker version `69aa0cdd-b89e-43e6-b373-a419fe97cd3b`. Later commits only change documentation.
- Point before migration 0016, usable until 6 January 2027: bookmark `00000005-00000008-00005151-10a61991022bd14922d7ee3b699a500b`. The code of
  `6ed5d23` also works without going back in the database.
- Restore points of the TEST database are kept by Cloudflare for 7 days on the Free plan. Restoring replaces the whole database, so only on the owner's word.
- The form to ask for a visit is not used by the demo businesses, because both have an own booking link (`example.com`). Emptying that link under
  Settings → Business shows it.
- Loyalty and the two-step rule are off on TEST until an owner switches them on.
- Administrator: the owner made an own account on 30 December 2026, with two-step sign-in and 8 recovery codes, and confirmed the address
  the same day; the link is spent and no invitation is open (checked on 31 December 2026). It is the only one.
  **Never reset, change or sign in to it, and never give administrator rights to a demo account**; the server refuses the latter too. If the owner is locked out: DEPLOYMENT.

## Unfinished

Nothing is half finished. Useful next: bounce handling, once a real email provider is chosen, and keeping files longer in the browser when static files
are deployed the normal way. A cheaper first count of the reports was tried and not worth it (CLOUDFLARE_LIMITS).

Not possible without an outside service or a decision of the owner: modules 4, 5, 6, 12, 14, 15, 16 and 22 for real (simulated under Settings → Upcoming
features), payment and invoices, real messages.

## For the owner

1. Sign in on TEST and try the new pages; signed-in pages of the hosted version have not been checked by the developer, who has no access code.
2. Renew the API token before 5 January 2027 if more deployments are needed. The running demo does not need it.
3. Native speakers check the Vietnamese, Dutch and Slovak texts, account emails included.
4. Review the pull request.
5. The prices €0, 19, 39 and 79 are provisional. Decide on the final prices and the terms for resellers: [COMMERCIAL_PLAN_VI.md](COMMERCIAL_PLAN_VI.md).
6. Later, only by the owner's decision: Workers Paid (*Moving to Workers Paid* in DEPLOYMENT), a Brevo account with a verified sender, real email.

## How to continue

1. `git fetch origin develop/revinzo-v1 && git checkout develop/revinzo-v1 && git pull`
2. `npm install`, then `npm run check`, then `npm run test:e2e` (about 4 minutes). Not at the same time: both use `dist`.
3. Read CLAUDE.md, KNOWN_ISSUES and ROADMAP, and start with the first unfinished item. A new migration gets number 0017; never edit an older one.
4. Before a migration on TEST: `npx wrangler d1 time-travel info DB --env test`, then `npx wrangler d1 migrations apply DB --env test --remote`.
5. Deploying from a cloud session does not touch the secrets. Never print or replace `APP_SECRET` or `TEST_ACCESS_CODE`.

## Cloud sessions of Claude Code

A personal environment named **REVINZO** exists since 29 December 2026 and can reach `api.cloudflare.com` and the address of TEST. The token is stored there as a
network secret and works.

Before any new work: `npm install`, `npm run check`, `npm run test:e2e`. Never merge into `main` or deploy production without the owner. Deploy TEST from there with
`npm run test-env:deploy-bundled`.
