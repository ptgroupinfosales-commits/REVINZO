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

## Exact next steps

1. Owner: set an own `TEST_ACCESS_CODE` in the Cloudflare dashboard; without it nobody can enter.
2. Owner: renew the API token before 5 January 2027 if more deployments are needed. The running demo does not need it.
3. Later, only by the owner's decision: Workers Paid; see *Moving to Workers Paid* in DEPLOYMENT.
4. Owner: Brevo account and verified sender. Real email needs separate approval.
5. Native speakers check the Vietnamese, Dutch and Slovak texts, account emails included.
6. Owner reviews the pull request.

## Cloud sessions of Claude Code

A personal environment named **REVINZO** exists since 29 December 2026 and can reach `api.cloudflare.com` and the address of TEST. The token is stored there as a
network secret and works.

Before any new work: `npm install`, `npm run check`, `npm run test:e2e`. Never merge into `main` or deploy production without the owner. Deploy TEST from there with
`npm run test-env:deploy-bundled`.
