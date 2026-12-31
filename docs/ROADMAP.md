# Roadmap

*Available* means the V1 scope works end to end with simulated messages. *Partial* means a useful part works. *Planned* means
**not built**; the server refuses to enable it. *Simulation* is also **not built**: owners and managers can try the idea with invented people
under Settings → Upcoming features, except in production.

| # | Module | Status | Works now | Missing | Needs first |
| --- | --- | --- | --- | --- | --- |
| 1 | Customer CRM | Available | Profiles, visits, tags, segments, merging duplicates, import, export | – | – |
| 2 | Growth Manager | Available | Recommendations, segments with examples, campaigns, results, comparison group | – | 1 |
| 3 | Smart Rebook | Partial | Rebooking reminder; the customer asks for a day from the message or the loyalty card, the team plans the visit | Choosing a free time directly | 2, 7 |
| 4 | Smart Fill | Simulation | – | Offers for empty times | 19 live, 2 |
| 5 | Smart Recovery | Simulation | – | Abandoned booking follow-up | 19 live, 17 |
| 6 | Smart Confirm | Simulation | – | Confirmations and replies | 19 live, 14 |
| 7 | Smart Care | Available | Seven kinds of automatic messages, also come-back and birthday | – | 1, 17 |
| 8 | Smart Feedback | Partial | Private rating, summary, open complaints, person responsible, internal note, one answer to the customer | Replies of the customer in the app | 7, 14 |
| 9 | Smart Reviews | Partial | Own review link, shown after every rating and usable in messages; never rewarded | Reading reviews of Google and others | 8 |
| 10 | Smart Loyalty | Available | Points ledger, rewards, corrections, optional expiry, personal card page with a replaceable link | – | 1 |
| 11 | Smart QR | Available | Page, check-in, opt-out, entry for invited friends | – | 1, 17 |
| 12 | Smart Wallet | Simulation | – | Apple and Google passes | 10 |
| 13 | Smart Referral | Available | Personal link, points for both after the first visit, monthly limit | – | 10, 11 |
| 14 | Smart Inbox | Simulation | – | Replies in one place | 16 |
| 15 | AI Assistant | Simulation | – | Drafts with human approval | 2, 14 |
| 16 | Smart Channel | Simulation | – (Brevo email and Twilio SMS are written, locked and never tried with a real account) | Real campaign email, SMS, WhatsApp; cost limits | 17 |
| 17 | Consent Center | Available | Consent, evidence, confirmation by email, suppression, limits | – | 1 |
| 18 | Analytics | Available | Overview, monthly report, return by service and team member, comparison group per campaign | – | 1 |
| 19 | Smart Sync | Partial | CSV, demo adapter; adapter for a proposed HTTP format, unused | Real booking system API | 1 |
| 20 | Security Control | Available | Audit log, security events, two-step sign-in (mandatory for platform administrators, by choice for a business), account recovery, device list, emergency stop, business deletion | – | – |
| 21 | SaaS Management | Partial | Several businesses per person, provisional prices and limits set by an administrator, trials, requests, history, resellers with an estimated commission, modules, suspension, search, activity log | Payment, invoices, VAT, renewal, payout | – |
| 22 | White Label | Simulation | – | Own brand and domain, bulk prices for resellers | 21 |

Proposed prices and reseller options: [COMMERCIAL_PLAN_VI.md](COMMERCIAL_PLAN_VI.md). Nothing of it is switched on.

## Order

1. **V1.1 — ready for a pilot:** built: verification, password reset, double opt-in, Brevo adapter, limits per Cloudflare plan. Still
   to do: real email (prepared and locked, needs a Brevo account and the owner's domain), native review of the translations.
2. **V1.2 — live bookings:** official ABOOKBEAUTY API, then Smart Confirm and Smart Fill.
3. **V2 — growth:** loyalty, referral, own review link and comparison groups are built. Still to do: SMS and WhatsApp, inbox, wallet.
4. **V3 — scale:** plans are built. Still to do: payment, AI drafts with approval, white label.

Design rules: rewards use an append-only ledger with limits per person; experiments keep a random
group that receives nothing; AI may propose and explain, a person approves.
