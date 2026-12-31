# Morning report — second work session, 28 December 2026

> **Later correction (V1.1):** the query limit was checked: it is 1,000 per run, also on the Free plan. The open points about password reset and
> lost recovery codes are solved. Current state: PROGRESS.md and REPORT_V1.1_VI.md.

Everything ran locally with simulated messages and invented data. Nothing was deployed or merged into `main`, and no other
project was touched.

**The "overnight development instructions" were not found** in the conversation, the repository or on GitHub. The work below
follows the open points from KNOWN_ISSUES and ROADMAP instead.

## Done

| Topic | Before | Now |
| --- | --- | --- |
| Background job | Visited every business on every run | Visits only businesses with work, longest waiting first, within a fixed number of database queries |
| Duplicate customers | Listed only | Can be merged. Consent is never widened; an opt-out on either profile stays |
| Search | Accents had to match | "nguyen duc" finds "Nguyễn Đức", in any word order |
| Sign-in | Password only | Optional two-step sign-in with an authenticator app and recovery codes |
| Devices | Not visible | List of places where you are signed in, and sign out everywhere else |
| Leaving REVINZO | Not possible in the app | The owner can delete the business with all its data |
| Accessibility | Not tested | Automatic checks on 30 screens; the 4 problems found are fixed |

## Measured

One business with 10,000 customers and 80,000 visits, next to 200 other businesses. Local machine, median of five runs unless
one run is stated. A hosted environment will give other numbers. Repeat with `node scripts/bench.mjs`.

| | Before | Now |
| --- | --- | --- |
| Scheduled job (one run) | about 2.9 s, 50 messages per business every 5 minutes | about 1.6 s, up to 240 messages in total every minute (868 database queries) |
| Sending one batch (one run) | 50 messages in 1.27 s | 100 messages in 0.54 s |
| Script downloaded for the first page, compressed | 176 kB | 118 to 123 kB |
| Customer search | 37 ms | 58 ms, the price of searching without accents |
| Overview | 372 ms | 358 ms |

## Tests

156 of 156 unit and integration tests, 23 of 23 browser tests, types and lint clean, 0 known vulnerabilities in `npm audit`.

## Mistakes found in the new code, and fixed

- The list of duplicates became extremely slow with many customers. The tests passed; the benchmark showed it.
- A long campaign would have held up the planning of automatic messages. There is a test for it now.
- One run of the job used exactly 1,000 database queries. The budget is lower now.

## Open

- Nothing has run on hosted Cloudflare. The query limit the job is built for (about 1,000 per run) comes from memory and must be
  checked against the current Cloudflare documentation.
- No password reset, because there is no email provider. Someone who loses both phone and recovery codes needs help by hand.
- No independent security review, and no check of the Vietnamese, Dutch and Slovak texts by native speakers.

## Needed from the owner

1. The overnight instructions, if they exist.
2. The Cloudflare account for the TEST environment.
3. The choice of an email provider.
4. A review of the pull request.
