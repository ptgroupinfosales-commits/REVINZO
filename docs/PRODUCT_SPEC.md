# Product specification — V1.1

REVINZO shows a local business which customers are due to return, explains why, and helps to invite them back with
permission. Every message needs consent and an owner's approval.

## People

| Role | Can |
| --- | --- |
| Staff | See and edit customers, visits and consent; confirm QR check-ins |
| Manager | Also: growth, imports, prepare campaigns and automatic messages, feedback, QR page, sync, **stop** sending |
| Owner | Also: approve messages, resume sending, export and delete data, settings, team, audit log |
| Reseller | A separate area: name, plan, price and estimated commission of the businesses that joined. No customers, messages or team |
| Platform administrator | Businesses, prices, plans, modules, resellers, own activity log and the platform-wide stop. No access to customer records or messages |

## Features

| | Feature | Behaviour |
| --- | --- | --- |
| A | Onboarding | Business type, country, time zone and language; services with return times are filled in for review |
| – | Accounts | Sign-up confirmed by email, new password by email, two-step sign-in, recovery after 3 days, list of devices |
| B | Roles | Owner, manager, staff through invitation links; one person can work for several businesses |
| C | CRM | Profiles, tags, search, status filter, visit history, preferred staff, saved segments, duplicate warning and list; CSV import with check, evidence and undo; CSV export |
| D | Retention | See below |
| E | Overview | What to do now, visits and returning customers against the previous 30 days, visits per week |
| F | Campaigns | Audience, four languages, live preview, schedule, approval, cancellation, simulated delivery, retry |
| G | Consent | Per channel and purpose, with evidence; offers by email confirmed by the customer; unsubscribe page; suppression list; quiet hours; frequency limit |
| H | Care | Before and after a visit, thank-you, rebooking reminder, come-back message, birthday, feedback request. All off until an owner enables them |
| – | Loyalty and referral | Points per completed visit, rewards given at the desk, corrections with a reason, a personal card page, points for inviting someone new |
| – | Reports | Visits per month, return after the first visit, by service and team member; a random comparison group per campaign |
| – | Several businesses | One list with the main figures, adding a business; data stays separate |
| I | QR | Permanent address, business information, booking link, check-in confirmed by the team, opt-out |
| J | Sync | Standalone, CSV, or the ABOOKBEAUTY **demo** adapter; history, errors and data age |

## Plans

**Provisional prices, for TEST only. Nothing is charged.** The owner of a business asks for a plan and a platform administrator sets it. Prices, limits,
modules and whether a plan is offered are changed under Platform → Plans and prices. The table shows the values at the start, without VAT.

| Plan | Per month | Per year | Customers | Team members | Messages per month | Modules |
| --- | --- | --- | --- | --- | --- | --- |
| Pilot (every business until a plan is set) | – | – | No limit | No limit | No limit | All that are built |
| Free | €0 | – | 100 | 2 | 100 | QR, analytics, and the basics every business has |
| Starter | €19 | €190 | 1,000 | 5 | 1,000 | Also growth, rebooking, care, feedback, reviews |
| Growth | €39 | €390 | 10,000 | 15 | 10,000 | Also loyalty, referral, sync |
| Pro | €79 | €790 | No limit | No limit | 50,000 | Same as Growth |

A smaller or ended plan never deletes anything: existing customers and members stay, only new ones are refused. After its last day a plan
becomes Free. An administrator can still switch single modules on or off for one business.

- **New limits** count at once for every business on the plan. **Agreed prices** stay with the business; a new list price does not change them.
- **Trial**: free, needs a last day, then becomes Free. An administrator can let new businesses start with one; the standard is still the pilot.
- From 14 days before the end, or when customers or messages reach 90 %, the owner sees a notice on the overview.
- Going back to Free is the way to cancel. Payment, invoices and automatic renewal are not built.

## Resellers

- A platform administrator adds a reseller, their commission and the people with access. Those need a confirmed address and two-step sign-in.
- A business joins through the sign-up link of the reseller or by entering the code itself, and can leave at any time.
- The commission is an estimate per month: agreed price × percentage, for the agreed number of months. Trials, own, suspended and ended
  businesses count as zero. Nothing is paid out. Coming back to the same reseller does not start the months again.

## Return rules

No predictions: a fixed set of rules, and the reason is always shown.

1. **Own rhythm** — the median time between visits, once there are at least 3 gaps.
2. **Service** — otherwise the return time the business set for the last service.
3. **Default** — otherwise 42 days.

A customer is *due* from 3 days before the expected date and *inactive* after at least 90 days without a visit and twice
their usual interval. A future booking always takes them off the list. A past booking without a result also does, until
someone records what happened. All numbers can be changed in Settings.

When visit data from a connected system is too old, REVINZO stops recommending and holds messages that depend on it.

## Messages

Draft → waiting for approval → scheduled → sending → completed, or cancelled at any point before the end. Submitting
freezes the text and the list of people; the owner approves exactly that. Just before sending each message is checked
again: approval, emergency stop, consent, opt-out, new booking or visit, data age, quiet hours and frequency.

The campaign result counts customers who visited after a message. It is shown as an observation, not as proof that the
message caused the visit.

## Principles

- Feedback is private. Asking for public reviews (planned) must reach all customers equally, without rewards.
- No legal compliance is claimed. The tools support good practice; the business remains responsible.
