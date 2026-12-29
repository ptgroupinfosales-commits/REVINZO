# Resume here

State on 29 December 2026. Branch `develop/revinzo-v1`, pull request <https://github.com/ptgroupinfosales-commits/REVINZO/pull/1> (open, not
merged). `git log -1` shows the latest commit. Nothing is deployed.

**V1.1 is built, tested and documented. The TEST database exists; the Worker waits for Workers Paid.** Details in [DEPLOYMENT.md](DEPLOYMENT.md).

| | Where |
| --- | --- |
| Summary in Vietnamese | [REPORT_V1.1_VI.md](REPORT_V1.1_VI.md) |
| Test results | [TEST_PLAN.md](TEST_PLAN.md) |
| Open points | [KNOWN_ISSUES.md](KNOWN_ISSUES.md), [SECURITY.md](SECURITY.md) |
| Measurements and the Free plan | [CLOUDFLARE_LIMITS.md](CLOUDFLARE_LIMITS.md) |

## Exact next steps

1. Done: separate Cloudflare account and API token (ends 5 January 2027).
2. **Owner: switch on Workers Paid in that account** (chosen for TEST on 29 December 2026; `WORKER_PLAN` is already `paid` there).
3. Then: set the two secrets and deploy with `npm run test-env:deploy-bundled` (approved by the owner for TEST once the plan supports it). Then compare the hosted processor time with CLOUDFLARE_LIMITS.
4. Owner: Brevo account and verified sender. Real email needs separate approval.
5. Native speakers check the Vietnamese, Dutch and Slovak texts, account emails included.
6. Owner reviews the pull request.

## Cloud sessions of Claude Code

A personal environment named **REVINZO** exists since 29 December 2026 and can reach `api.cloudflare.com`. The token is stored there as a
network secret and works. To open TEST from a session, `revinzo-test.revinzo.workers.dev` must be allowed there too.

Before any new work: `npm install`, `npm run check`, `npm run test:e2e`. Never merge into `main` or deploy production without the owner.
