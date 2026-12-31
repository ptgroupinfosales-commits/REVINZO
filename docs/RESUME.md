# Resume here

State on 31 December 2026. Branch `develop/revinzo-v1`, pull request <https://github.com/ptgroupinfosales-commits/REVINZO/pull/1> (open, not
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

## State on 31 December 2026

- No half-finished code. Migrations 0001 to 0017 are applied locally and on TEST.
- Test results are in TEST_PLAN. TEST holds 84 customers, 292 visits, 2 businesses and 5 users, one of them the administrator.
- TEST runs commit `beede01`, Worker version `d71fac86-1222-4c82-9987-647929003d0d`. Later commits only change documentation.
- Point before migration 0017, usable until 7 January 2027: bookmark `00000007-00000000-00005152-d4cd4fa1e4246d0f1ec750f815025e0e`.
- Account email with Brevo is prepared, never tried with Brevo itself, and locked (`REAL_EMAIL_APPROVED = false`). TEST has no Brevo secret. The steps are in
  DEPLOYMENT under *Brevo, only after approval*.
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

Nothing is half finished in the code.

**Waiting: a separate Brevo account for REVINZO.** The owner reported on 31 December 2026 that Brevo support still has to approve it. Until the owner says it is
approved, do nothing with Brevo: no key, no secret, no webhook, no sender, and never the Brevo account of another project. After that: *Brevo, only after
approval* in DEPLOYMENT, step 2 onwards. Real email needs the owner's separate approval even then.

Possible without it: keeping files longer in the browser when static files are deployed the normal way. A cheaper first count of the reports was tried and not worth it (CLOUDFLARE_LIMITS).

Not possible without an outside service or a decision of the owner: modules 4, 5, 6, 12, 14, 15, 16 and 22 for real (simulated under Settings → Upcoming
features), payment and invoices, real messages.

## For the owner

1. Sign in on TEST and try the new pages; signed-in pages of the hosted version have not been checked by the developer, who has no access code.
2. Renew the API token before 5 January 2027 if more deployments are needed. The running demo does not need it.
3. Native speakers check the Vietnamese, Dutch and Slovak texts, account emails included.
4. Review the pull request.
5. The prices €0, 19, 39 and 79 are provisional. Decide on the final prices and the terms for resellers: [COMMERCIAL_PLAN_VI.md](COMMERCIAL_PLAN_VI.md).
6. Later, only by the owner's decision: Workers Paid (*Moving to Workers Paid* in DEPLOYMENT), real email. For that: a free Brevo account, an own sender domain, and Brevo's answer about click tracking (DEPLOYMENT).

## How to continue

1. `git fetch origin develop/revinzo-v1 && git checkout develop/revinzo-v1 && git pull`
2. `npm install`, then `npm run check`, then `npm run test:e2e` (about 4 minutes). Not at the same time: both use `dist`.
3. Read CLAUDE.md, KNOWN_ISSUES and ROADMAP, and start with the first unfinished item. A new migration gets number 0018; never edit an older one.
4. Before a migration on TEST: `npx wrangler d1 time-travel info DB --env test`, then `npx wrangler d1 migrations apply DB --env test --remote`.
5. Deploying from a cloud session does not touch the secrets. Never print or replace `APP_SECRET` or `TEST_ACCESS_CODE`.

## Handoff to Claude Code on the owner's computer

Everything is on GitHub; nothing has to be copied from the cloud session. Node 22.22 or newer is needed.

1. In a new folder, away from the other projects:
   `git clone --branch develop/revinzo-v1 https://github.com/ptgroupinfosales-commits/REVINZO.git`. If there is a copy already, look at `git status` first
   and do not throw away changes; then use step 1 above.
2. `npm install`, `npx playwright install chromium`, `npm run setup` (makes a local secret and database), `npm run db:seed`, `npm run dev`.
3. `npm run check` (expected: 386 tests), then `npm run test:e2e` (expected: 79).

Differences from the cloud:

- Scripts and browser tests start Wrangler and Vite with the Node that is running (`scripts/tool.mjs`), not with `npx`, which failed on Windows. Tested on
  Linux only, also in a folder with a space in its name and with Windows line endings; the first run on the owner's computer still has to confirm it.
- Development needs no Cloudflare access. The local secret in `.dev.vars` is not the one of TEST; never copy one over the other.
- The computer can be signed in to the Cloudflare account of **another project**. Before any command with `--remote` or a deployment, `CLOUDFLARE_ACCOUNT_ID` and
  `CLOUDFLARE_API_TOKEN` of the REVINZO account must be set, and `npx wrangler whoami` must show that account. The owner enters them; never in chat or in a file
  of the repository.
- A cloud session and the computer must not work on the branch at the same time. Pull first, push at the end.

After a deployment of TEST, compare: `/api/health` answers, `/api/platform` gives 403 without the access code, `npx wrangler secret list --env test` shows only
`APP_SECRET` and `TEST_ACCESS_CODE` (and later the four for Brevo), and the counts above are unchanged. Read only, without showing the address of the administrator.

Rules of the owner: work only on REVINZO, never on ABOOKBEAUTY or PT-GROUP Smart Publish; TEST only, no production; Cloudflare Free, nothing paid; invented data
and simulated messages; no change to the administrator, passwords, access code or secrets; never merge into `main`. This handoff ends with a stop: deploy only
when the owner asks for it again.

First message for the local session:

> Read CLAUDE.md and docs/RESUME.md in this REVINZO folder. Check git status and that the branch is develop/revinzo-v1, up to date with GitHub. Run npm run check.
> Do not deploy, do not touch Brevo or any secret, and do not open other projects. Report the state in Vietnamese and wait for my instructions.

## Cloud sessions of Claude Code

A personal environment named **REVINZO** exists since 29 December 2026 and can reach `api.cloudflare.com` and the address of TEST. The token is stored there as a
network secret and works.

Before any new work: `npm install`, `npm run check`, `npm run test:e2e`. Never merge into `main` or deploy production without the owner. Deploy TEST from there with
`npm run test-env:deploy-bundled`.
