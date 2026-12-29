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
2. Owner: decide about Workers Paid. On the Free plan signing in is not reliable.
3. With approval: follow *TEST, step by step* in DEPLOYMENT. Then compare the hosted processor time with CLOUDFLARE_LIMITS.
4. Owner: Brevo account and verified sender. Real email needs separate approval.
5. Native speakers check the Vietnamese, Dutch and Slovak texts, account emails included.
6. Owner reviews the pull request.

Before any new work: `npm install`, `npm run check`, `npm run test:e2e`. Never merge into `main` or deploy production without the owner.
