# REVINZO by PT-GROUP

**Keep Customers. Grow Smarter.** — a multilingual retention platform for salons, nail studios, spas, barbershops,
restaurants, shops and other local businesses.

> **Status: V1.1, demo only.** TEST runs on Cloudflare Free behind an access code, with invented data. PRODUCTION does not exist. All messages and account emails are **simulated**. Sending real account email through
> Brevo is prepared but switched off. The ABOOKBEAUTY connection is a **demo adapter with invented data**.

## What works

Customer records with import, undo and export · explained return recommendations · campaigns with preview, owner
approval and simulated delivery · consent, unsubscribe and emergency stop · automatic care messages · private feedback ·
QR page with check-in · owner, manager, staff and platform roles · Vietnamese, English, Dutch and Slovak.
[docs/ROADMAP.md](docs/ROADMAP.md) lists all 22 modules and says which are not built.

## Run it on your computer

Needs Node.js 22.22 or newer. No Cloudflare account is needed.

```bash
npm install
npm run setup
npm run db:seed
npm run dev
```

Open <http://localhost:5173>. The demo password for every account is `demo-password-2026`:

| Account | Role |
| --- | --- |
| `owner@example.com` | Owner of Studio Demo, manager of Nails Demo |
| `manager@example.com` | Manager of Studio Demo |
| `staff@example.com` | Staff of Studio Demo |
| `nails@example.com` | Owner of Nails Demo (Vietnamese data) |
| `admin@example.com` | Platform administrator; asks you to set up two-step sign-in first |

Locally the schedule does not run by itself: use **Campaigns → Process queue now**.
Emails about accounts appear at <http://localhost:5173/mailbox>.
`npm run db:reset` empties the local database.

## Check it

| Command | What it does |
| --- | --- |
| `npm run check` | Types, lint, unit and integration tests, build |
| `npm run test:e2e` | Browser tests, with their own port and database |

A new machine needs `npx playwright install chromium` once before the browser tests.

## Documentation

[Product](docs/PRODUCT_SPEC.md) · [Architecture](docs/ARCHITECTURE.md) · [Roadmap](docs/ROADMAP.md) ·
[Security](docs/SECURITY.md) · [Tests](docs/TEST_PLAN.md) · [Progress](docs/PROGRESS.md) ·
[Known issues](docs/KNOWN_ISSUES.md) · [Cloudflare limits](docs/CLOUDFLARE_LIMITS.md) · [Deployment](docs/DEPLOYMENT.md) · [Rules for contributors and agents](CLAUDE.md)
