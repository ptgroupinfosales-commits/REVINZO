# Cloudflare limits and measurements

Limits read on 28 December 2026 in Cloudflare's own documentation source (`cloudflare/cloudflare-docs` on GitHub). Check them again
before choosing a plan.

| | Free | Meaning for REVINZO |
| --- | --- | --- |
| Processor time | 10 ms per request and per job run, with some room for rare overruns | **Too little for passwords**, see below |
| Database queries | 1,000 per run | The job stops at 300 (Free) or 600 (Paid) |
| Rows read | 5 million per day | About 50 per message |
| Rows written | 100,000 per day; every index adds one | About 18 per message, so at most about 5,500 messages |
| Database size | 500 MB each, 5 GB per account | Enough for a pilot |
| Requests | 100,000 per day | Enough for a pilot |
| Outgoing requests | 50 per run | One per email |
| Schedules | 5 | One is used |
| Database restore | Last 7 days | |

Workers Paid starts at 5 US dollars per month and allows 30 seconds of processor time by default. After switching, deploy again.

## Measured

Processor time of our own code on the development machine (2.1 GHz Xeon), database excluded. **Hosted values will differ.** Repeat with
`node scripts/cpu.mjs [customers] [visits per customer]`.

| Work | 500 customers, 4,000 visits | 3,000 customers, 24,000 visits |
| --- | --- | --- |
| Sign up | 206 ms | 251 ms |
| Sign in | 189 ms | 176 ms |
| Session check | 0.6 ms | 0.5 ms |
| Customer list, one customer | about 1 ms | about 1 ms |
| Ask for a new password | 0.9 ms | 1.0 ms |
| Overview | 9.4 ms | 46 ms |
| Recommendations | 7.3 ms | 48 ms |
| Campaign preview | 8.7 ms | 49 ms |
| Job with nothing to do | below 0.1 ms | below 0.1 ms |
| Job that sends 10 messages (Free limits) | 4.2 ms | not measured |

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
3. The overview, recommendations and campaign preview reach 10 ms at roughly 500 customers.

**Recommendation:** Free is enough for a demo with a few testers. Workers Paid before anyone depends on it. The owner decided on 29 December 2026
to stay on Free for now.

## Our own limits

In `src/worker/lib/limits.ts`, chosen by `WORKER_PLAN`. Anything other than `paid` means Free.

| Per run | Free | Paid |
| --- | --- | --- |
| Database queries | 300 | 600 |
| Businesses | 10 | 500 |
| Messages | 10 | 1,000 |
| Messages for one business before the next has its turn | 5 | 30 |
| Customers checked for a rebooking reminder | 150 | 2,000 |
| **Messages per day, all businesses** | 2,000 | 1,000,000 |

- Whoever waited longest goes first. Unfinished work continues in the next minute.
- The place reached in a long customer list is stored, so a run that stops loses nothing.
- Leases and unique keys prevent a second message when two runs overlap.
- Emails about accounts and confirmations have their own limits: 150 and 120 per day, below the 300 of Brevo's free plan.
