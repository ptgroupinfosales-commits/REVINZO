# Test plan

| Layer | Tool | Runs against |
| --- | --- | --- |
| Unit | Vitest | Pure rules in `src/shared`, translations |
| Integration | Vitest with the Cloudflare plugin | The real API and migrations on a local D1 database |
| End to end | Playwright, Chromium | The built app in `wrangler dev`, own port and empty database |

```bash
npm run check
```

```bash
npm run test:e2e
```

## Required coverage

Files are in `test/integration` unless they start with `e2e` or `test/unit`.

| Requirement | Where |
| --- | --- |
| Cross-tenant access prevention | `accounts` "hides every record of another business", "is enforced by the database as well"; `e2e/crm` |
| Role enforcement | `accounts` "limits staff and managers", "applies a role change and a removal immediately"; `e2e/crm` |
| Customer creation and search | `customers` "creates, normalizes, finds and tags"; `e2e/crm` |
| CSV validation | `customers` "validates every row", "refuses unusable files"; `e2e/crm` |
| Duplicate detection | `customers` "warns about duplicates"; `e2e/crm` |
| Import rollback | `customers` "rolls back what was added but keeps records used since"; `e2e/crm` |
| Return recommendations | `test/unit/retention`; `customers` "lists due and inactive customers with reasons" |
| Future booking exclusion | `customers` "skips booked ones"; `messaging` "skips people who booked or came back after approval" |
| Consent withdrawal | `messaging` "respects consent withdrawn after approval", "… in the instant before sending" |
| Unsubscribe enforcement | `messaging` "unsubscribes with one click", "survives deleting and re-importing"; `e2e/messaging` |
| Duplicate message prevention | `messaging` "does not duplicate with overlapping runs", "recovers from a crash after sending" |
| Campaign preview and approval | `messaging` "previews who is included", "sends nothing before an owner approves"; `e2e/messaging` |
| Campaign cancellation | `messaging` "cancels a scheduled campaign", "cancels in the middle of sending"; `e2e/messaging` |
| Emergency shutdown | `messaging` "stops everything at once", "has a platform-wide stop"; `e2e/messaging` |
| QR landing pages | `qr-sync` "has a permanent code and a public page"; `e2e/messaging` |
| Mobile responsiveness | `e2e/mobile`: 38 pages in 4 languages without sideways scrolling, script errors or blocked content |
| Database migrations | `qr-sync` "are applied, repeatable and leave a consistent database" |
| Data export and deletion | `customers` "exports everything about one person", "erases a person everywhere"; `e2e/crm` |
| Stale sync protection | `messaging` "holds back visit-based messages while data is stale"; `e2e/messaging` |

## Added since V1

| Subject | Where |
| --- | --- |
| Job budget, turns between businesses | `jobs` |
| Changes made while a batch is running | `messaging` "notices a booking, a new address or a deletion" |
| Two-step sign-in, devices, business deletion, merging, search | `security`; `e2e/crm` |
| Accessibility rules (axe) | `e2e/accessibility` |
| Speed with many customers | `node scripts/bench.mjs`, by hand |

## Added in V1.1

| Subject | Where |
| --- | --- |
| Sign-up, password reset, recovery, confirmed address | `account-email`; `e2e/account` |
| Confirmed consent, opt-outs, merged profiles | `consent-confirmation`; `e2e/account` |
| Access to TEST, cookies, no simulated mailbox in production | `hosted` |
| Two-step rule of a business, security events | `security`; `e2e/account` |
| Points ledger, spending at the same moment, referral limits, card page, separation of businesses | `loyalty`; `e2e/loyalty` |
| Replaced card links, also after merging; expiry of points | `loyalty`; `e2e/loyalty` |
| Answer to feedback: once, respects opt-outs, sent as typed | `growth-tools`; `e2e/loyalty` |
| Come-back and birthday messages, comparison group, reports, feedback follow-up, several businesses | `growth-tools`; `test/unit/experiment`; `e2e/loyalty` |
| Brevo adapter with invented answers, email texts, IPv6 limits | `test/unit/email` |
| Business in every query, permission on every route, check before deploying | `test/unit/guards` |
| Free plan limits, daily limit, continuing where a run stopped | `jobs` |
| Stored return status equals the rules, also after every kind of change | `scale`, compared with `test/reference/retention.ts` |
| Plans: limits, end date, requests, administration | `plans`; `e2e/account` |
| Simulations: isolation, not in production, no real records | `lab`; `test/unit/lab`; `e2e/lab` |
| Real adapters stay locked; invented answers | `test/unit/providers` |
| Confirming an invitation and a sign-up with simulated email | `hosted`, `account-email`; `e2e/account` |
| Processor time | `node scripts/cpu.mjs`, by hand |

## Last results — 29 December 2026

| Check | Result |
| --- | --- |
| Types and lint | No errors, no warnings |
| Unit and integration | 285 of 285 passed |
| End to end | 40 of 40 passed |
| Build, dry-run for TEST | Passed |
| `npm audit` | 0 known vulnerabilities |

The first V1 run of the browser tests had 4 failures out of 16. One was a real fault: the New campaign page crashed in current
Chromium, because of how the tabs scrolled into view. It was fixed. Two led to dates being written day first in English as
well. One was a mistake in the test. No test was removed or weakened to pass.

## Not covered

Safari and Firefox · screen readers and other assistive technology · many users at the same time on hosted
Cloudflare · Brevo and other real providers. The hosted TEST and its schedule were checked by hand; see CLOUDFLARE_LIMITS.
