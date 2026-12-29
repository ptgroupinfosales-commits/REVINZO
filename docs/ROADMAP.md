# Roadmap

*Available* means the V1 scope works end to end with simulated messages. *Partial* means a useful part works. *Planned* means
**not built**; the server refuses to enable it.

| # | Module | Status | Works now | Missing | Needs first |
| --- | --- | --- | --- | --- | --- |
| 1 | Customer CRM | Available | Profiles, visits, tags, segments, merging duplicates, import, export | – | – |
| 2 | Growth Manager | Available | Recommendations, campaigns, results | Controlled experiments | 1 |
| 3 | Smart Rebook | Partial | Rebooking reminder | Booking a time from the message | 2, 7 |
| 4 | Smart Fill | Planned | – | Offers for empty times | 19 live, 2 |
| 5 | Smart Recovery | Planned | – | Abandoned booking follow-up | 19 live, 17 |
| 6 | Smart Confirm | Planned | – | Confirmations and replies | 19 live, 14 |
| 7 | Smart Care | Available | Five kinds of automatic messages | – | 1, 17 |
| 8 | Smart Feedback | Partial | Private rating, open complaints | Assigning and answering | 7 |
| 9 | Smart Reviews | Planned | – | Equal, unrewarded review requests | 8 |
| 10 | Smart Loyalty | Planned | – | Points ledger, rewards, fraud limits | 1, 11 |
| 11 | Smart QR | Available | Page, check-in, opt-out | Loyalty and referral entry | 1, 17 |
| 12 | Smart Wallet | Planned | – | Apple and Google passes | 10 |
| 13 | Smart Referral | Planned | – | Referral links, fraud limits | 1, 11 |
| 14 | Smart Inbox | Planned | – | Replies in one place | 16 |
| 15 | AI Assistant | Planned | – | Drafts with human approval | 2, 14 |
| 16 | Smart Channel | Planned | – (Brevo is prepared for account emails only) | Real campaign email, SMS, WhatsApp; cost limits | 17 |
| 17 | Consent Center | Available | Consent, evidence, confirmation by email, suppression, limits | – | 1 |
| 18 | Analytics | Partial | Overview, campaign result | Reports; incremental visits with a control group | 1 |
| 19 | Smart Sync | Partial | CSV, demo adapter | Real booking system API | 1 |
| 20 | Security Control | Partial | Audit log, emergency stop, two-step sign-in (mandatory for platform administrators), account recovery, device list, business deletion | Alerts, a mandatory setting per business | – |
| 21 | SaaS Management | Partial | Businesses, modules, suspension | Plans and billing | – |
| 22 | White Label | Planned | – | Own brand and domain, resellers | 21 |

## Order

1. **V1.1 — ready for a pilot:** built: verification, password reset, double opt-in, Brevo adapter, limits per Cloudflare plan. Still
   to do: TEST environment, real email, native review of the translations.
2. **V1.2 — live bookings:** official ABOOKBEAUTY API, then Smart Confirm and Smart Fill.
3. **V2 — growth:** SMS and WhatsApp, inbox, loyalty, referral, reviews.
4. **V3 — scale:** control groups and incremental visits, AI drafts with approval, billing, white label.

Design rules for later: rewards use an append-only ledger with limits per person and device; experiments keep a random
group that receives nothing; AI may propose and explain, a person approves.
