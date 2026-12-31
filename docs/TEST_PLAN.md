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
| Phone, tablet, desktop | `e2e/layout`: 38 pages, and 6 for administrators and resellers, in 4 languages on a phone, a tablet upright and sideways, and a desktop, without sideways scrolling, script errors or blocked content |
| Database migrations | `qr-sync` "are applied, repeatable and leave a consistent database"; `test/unit/migrations`: every step from the first version with data, broken off half way, same structure as new |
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
| Brevo adapter with invented answers, email texts and buttons, the lock, IPv6 limits | `test/unit/email` |
| Delivery reports, blocked addresses, limits, the check of the Brevo account | `test/integration/email-delivery`, `e2e/platform-email` |
| Business in every query, permission on every route, check before deploying | `test/unit/guards` |
| Free plan limits, daily limit, continuing where a run stopped | `jobs` |
| Stored return status equals the rules, also after every kind of change | `scale`, compared with `test/reference/retention.ts` |
| Plans: limits, end date, requests, administration | `plans`; `e2e/account` |
| Prices and limits set by an administrator, agreed prices, trials, limits at the same moment, resellers and their separation | `catalog`; `e2e/reseller` |
| Requests for a visit: link, planning twice at once, merging, erasure, no reminder meanwhile | `booking-requests`; `e2e/booking` |
| Deleting your own account, invitations by email | `own-account`; `e2e/booking` |
| Simulations: isolation, not in production, no real records | `lab`; `test/unit/lab`; `e2e/lab` |
| Real adapters stay locked; invented answers | `test/unit/providers` |
| Confirming an invitation and a sign-up with simulated email | `hosted`, `account-email`; `e2e/account` |
| Rows read per page, remembered answers, changes visible at once | `reads` |
| Database fails at every single step: no message twice, nothing half done | `recovery` |
| 25 kinds of strange input in every field, ids of another business on every route, no session | `robustness` |
| Processor time | `node scripts/cpu.mjs`, by hand |

## Last results — 30 December 2026

| Check | Result |
| --- | --- |
| Types and lint | No errors, no warnings |
| Unit and integration | 385 of 385 passed |
| End to end | 79 of 79 passed |
| Build, dry-run for TEST | Passed |
| `npm audit` | 0 known vulnerabilities |

The first V1 run of the browser tests had 4 failures out of 16. One was a real fault: the New campaign page crashed in current
Chromium, because of how the tabs scrolled into view. It was fixed. Two led to dates being written day first in English as
well. One was a mistake in the test. No test was removed or weakened to pass.

## Going back, tried on 29 and 30 December 2026

- Rehearsal on 30 December 2026 with the same bundle that TEST runs, on a local computer in TEST mode with its own code and secret, phone size, Vietnamese: the
  administrator link through the access code, wrong code, demo address and short password refused, two-step set-up, link refused the second time; then sign-up
  through the screens and 34 signed-in pages without an error or sideways scrolling. This is not the hosted version itself.
- The work of an administrator was rehearsed the same way on 30 December 2026, 48 checks passed: list prices, a request granted, an agreed price kept when the
  list changes, limits, trial, suspending, a reseller from invitation to commission,
  the platform stop, search, CSV, modules, the start of new businesses, the activity list and signing in with a recovery code. Every administrator route answers "not found" to owners, managers,
  staff and resellers (`admin`). The account of the owner on TEST was only read, never signed in to.
- The version before migration 0016 (`6ed5d23`) ran its own tests on the database with it: 337 of 339 passed. One failure only compares the list of
  migration names. The other, a two-step test, did not come back in three more runs; the likely cause is a test helper that made a code just before it
  expired, now corrected. In 62 rounds of three sign-ins at once with the same code, exactly one got in each time.
- The version before migration 0014 (`95fb872`) ran its own tests on the database with it: 309 of 311 passed. The two
  failures compare the list of migration names and of shared tables. The code can be rolled back without touching the database.
- The version before migration 0013 (`b9af86a`) ran its own tests on the database with migration 0013: 284 of 285 passed. The one failure compares the list
  of migration names. The code can therefore be rolled back without touching the database.
- A local export was restored into an empty database: 50 tables and 897 rows were identical, the structure too. This was not tried on hosted TEST.

## Found by the new tests and fixed

- The page with segments failed when no segment had any rule.
- Undoing an import counted too many restored records after migration 0013, because triggers were counted as well.

## Not covered

Safari and Firefox · screen readers and other assistive technology · many users at the same time on hosted
Cloudflare · Brevo and other real providers. The hosted TEST and its schedule were checked by hand; see CLOUDFLARE_LIMITS.
