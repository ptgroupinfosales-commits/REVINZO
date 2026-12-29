# Resume here

State on 29 December 2026. Branch `develop/revinzo-v1`, pull request <https://github.com/ptgroupinfosales-commits/REVINZO/pull/1> (open, not
merged). `git log -1` shows the latest commit. Nothing is deployed.

**V1.1 is built, tested and documented. What remains needs the owner.**

| | Where |
| --- | --- |
| Summary in Vietnamese | [REPORT_V1.1_VI.md](REPORT_V1.1_VI.md) |
| Test results | [TEST_PLAN.md](TEST_PLAN.md) |
| Open points | [KNOWN_ISSUES.md](KNOWN_ISSUES.md), [SECURITY.md](SECURITY.md) |
| Measurements and the Free plan | [CLOUDFLARE_LIMITS.md](CLOUDFLARE_LIMITS.md) |

## Exact next steps

1. Owner: create the separate Cloudflare account and the API token; see *What the owner prepares* in [DEPLOYMENT.md](DEPLOYMENT.md).
2. Owner: switch on Workers Paid in that account (chosen for TEST on 29 December 2026; `WORKER_PLAN` is already `paid` there).
3. With approval: follow *TEST, step by step* in DEPLOYMENT. Then compare the hosted processor time with CLOUDFLARE_LIMITS.
4. Owner: Brevo account and verified sender. Real email needs separate approval.
5. Native speakers check the Vietnamese, Dutch and Slovak texts, account emails included.
6. Owner reviews the pull request.

## Cloud sessions of Claude Code

A personal environment named **REVINZO** exists since 29 December 2026 and can reach `api.cloudflare.com`. It has no token yet; one could not be saved from the
session. The owner adds it in the settings of that environment, under *Network secrets*: host `api.cloudflare.com`, type bearer. Commands then need
`NODE_USE_ENV_PROXY=1` and any placeholder in `CLOUDFLARE_API_TOKEN`, because the proxy fills in the real token. Not tried yet.

Before any new work: `npm install`, `npm run check`, `npm run test:e2e`. Never merge into `main` or deploy production without the owner.
