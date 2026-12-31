# Cloudflare limits and measurements

Limits read on 28 December 2026 in Cloudflare's own documentation source (`cloudflare/cloudflare-docs` on GitHub). Check them again
before choosing a plan.

| | Free | Meaning for REVINZO |
| --- | --- | --- |
| Processor time | 10 ms per request and per job run, with some room for rare overruns | **Too little for passwords**, see below |
| Database queries | 1,000 per run | The job stops at 300 (Free) or 600 (Paid) |
| Rows read | 5 million per day | About 50 per message; for pages see *Rows read* below |
| Rows written | 100,000 per day; every index adds one | About 19 per message, so at most about 5,200 messages |
| Database size | 500 MB each, 5 GB per account | Enough for a pilot |
| Requests | 100,000 per day | Enough for a pilot |
| Outgoing requests | 50 per run | One per email |
| Schedules | 5 | One is used |
| Database restore | Last 7 days | |

Workers Paid starts at 5 US dollars per month and allows 30 seconds of processor time by default. After switching, deploy again.

## Measured

Processor time of our own code on the development machine (2.1 GHz Xeon), database excluded. **Hosted values will differ.** Repeat with
`node scripts/cpu.mjs [customers] [visits per customer]`.

| Work | Before: 500 customers | Before: 3,000 customers | Now: 500 customers | Now: 10,000 customers |
| --- | --- | --- | --- | --- |
| Sign up | 206 ms | 251 ms | 171 ms | 186 ms |
| Sign in | 189 ms | 176 ms | 168 ms | 163 ms |
| Session check | 0.6 ms | 0.5 ms | 0.6 ms | 0.7 ms |
| Overview | 9.4 ms | 46 ms | 0.8 ms | 1.4 ms |
| Recommendations | 7.3 ms | 48 ms | 1.8 ms | 2.3 ms |
| Campaign preview | 8.7 ms | 49 ms | 1.5 ms | 2.2 ms |
| Job that sends messages (Free limits) | 4.2 ms | not measured | 5.3 ms | 5.2 ms |

"Before" is version `03a4c67`, "now" keeps the visit figures of each customer in `customer_stats` and lets the database do the counting.

## Measured with many customers

29 December 2026, local machine, database included, six visits per customer, 200 other businesses beside it. Median of several requests in
milliseconds; *once* means a single measurement. Repeat with `node scripts/bench.mjs <customers> 6 50`. **Hosted times will be longer.**

| Request | 1,000 before | now | 10,000 before | now | 50,000 now |
| --- | --- | --- | --- | --- | --- |
| Overview | 43 | 23 | 254 | 59 | 276 |
| Recommendations | 43 | 30 | 258 | 78 | 294 |
| Customers, first page | 18 | 20 | 30 | 20 | 23 |
| Customers, search | 21 | 24 | 49 | 43 | 151 |
| Customers due to return | 41 | 22 | 277 | 47 | 171 |
| One customer | 18 | 19 | 27 | 17 | 18 |
| Reports | 76 | 44 | 601 | 328 | 1,950 |
| Loyalty | 38 | 19 | 495 | 44 | 146 |
| Loyalty, first count (once) | 70 | 65 | 1,107 | 730 | 3,095 |
| Campaign preview | 47 | 40 | 254 | 107 | 416 |
| Campaign submit (once) | 44 | 57 | 285 | 172 | 888 |
| Export (once) | 39 | 43 | 253 | 174 | 742 |
| First read after every visit changed (once) | – | 84 | – | 498 | 2,567 |

At 50,000 the old version could not submit a campaign to everyone at all: the list of recipients was too long for one database parameter.
There is therefore no complete "before" at that size.

**Rows, not time, are the limit on Free.** Counting reads at least one row per customer, so a business with 50,000 customers that changes all day
still needs Workers Paid. That is an estimate, not a measurement on Cloudflare.

### After answers are remembered (migration 0013)

29 December 2026, same machine, 50 other businesses. The overview, the recommendations and the reports are counted once and then answered from the
stored result until something changes, at most 15 minutes. For more than 5,000 customers the result may be a few minutes old after a change (5 minutes, reports 30);
the page shows the time.

| Milliseconds | 1,000 | 10,000 | 50,000 |
| --- | --- | --- | --- |
| Overview, remembered | 16 | 16 | 15 |
| Recommendations, remembered | 21 | 23 | 26 |
| Reports, remembered | 19 | 16 | 16 |
| Recommendations, first count (once) | 36 | 88 | 264 |
| Reports, first count (once) | 50 | 324 | 1,768 |
| First read after every visit changed (once) | 104 | 516 | 2,481 |

**Rows read**, 1,000 customers with 6,000 visits, local database:

| Request | Before | Now, unchanged data |
| --- | --- | --- |
| Overview | 14,006 | 18 |
| Reports | 80,016 | 7 |
| Recommendations | 11,502 | below 4,000 |
| Customers, first page | 1,233 | 209 |
| Plan | 1,006 | 7 |

The first count after a change still reads as much as before. `test/integration/reads.test.ts` fails when these pages read more again.

**Reports, first count:** another way of counting (one pass instead of three) was tried on 30 December 2026. It gave the same months, reads 59,002 rows instead of 80,003,
but was slower (606 against 538 ms with 20,000 customers, both in a separate SQLite), so the present one stays. Sorting the visits per customer alone reads 25,001.

## Measured on hosted TEST, Free plan

29 December 2026, invented data (60 customers), called from the United States with the database in Western Europe. Small samples from one
day: Cloudflare gives no promise about them.

| What | Result |
| --- | --- |
| Sign-ins in quick succession, about one per second | 16 of 18 worked, 2 were stopped by Cloudflare (503) |
| Sign-ins every 5 seconds | 14 of 14 worked |
| All requests in the first ten minutes or so, from Cloudflare's own figures | 875, of which 2 stopped for using too many resources |
| Processor time of successful requests | half below 0.3 ms, highest 1 % around 174 ms |
| Overview, recommendations, customers, preview | 68 of 68 worked, median answer 0.6 to 0.7 seconds |
| Simulated campaign | 7 of 7 recorded by the schedule |

Cloudflare thus tolerates single overruns, but stops them when they come close together. The app then says that the server is busy.

## What this means

1. **The Free plan cannot be relied on for signing in, signing up or resetting a password.** The password hash (scrypt, N 16384, r 8, p 5)
   takes about 168 ms, some 17 times the limit. Most attempts succeed at a calm pace, but any of them can end in an error. Weaker hashing was not considered acceptable. The built-in alternative, PBKDF2, is limited by Cloudflare to 100,000
   rounds, which is below current advice.
2. The background job fits the Free plan with the limits below.
3. The overview, recommendations and campaign preview stay below 5 ms of our own processor time up to 10,000 customers.

**Recommendation:** Free is enough for a demo with a few testers. Workers Paid before anyone depends on it. The owner decided on 29 December 2026
to stay on Free for now.

## Our own limits

In `src/worker/lib/limits.ts`, chosen by `WORKER_PLAN`. Anything other than `paid` means Free.

| Per run | Free | Paid |
| --- | --- | --- |
| Database queries | 300 | 600 |
| Businesses | 10 | 500 |
| Messages | 10 | 500 |
| Messages for one business before the next has its turn | 5 | 50 |
| **Messages per day, all businesses** | 2,000 | 1,000,000 |

- Whoever waited longest goes first. Unfinished work continues in the next minute.
- Reminders to return are planned for all customers of a business in one statement.
- Leases and unique keys prevent a second message when two runs overlap.
- Emails about accounts and confirmations have their own limits: 150 and 120 per day, below the 300 of Brevo's free plan. Warnings about security go out above them. Platform → Email shows the use.

## Loading on a slow phone connection

30 December 2026, local, median of five, connection slowed to 1.6 Mbit/s and 150 ms delay, phone size.

| | Before | After |
| --- | --- | --- |
| Overview, second visit | 1.5 s, 17 KB | 1.0 s, 6 KB |
| Overview, first visit | 2.6 s | 2.5 s |

The files of the app are now kept by the browser, because their names change with their content. The page with simulations no longer loads the checks of the
server (96 → 10 KB before compression).
