# Known issues and limitations

## Simulated or missing

- Messages are never really sent. The mock provider only records them.
- ABOOKBEAUTY is a demo adapter with invented data. There is no real connection.
- 8 of the 22 modules are not built; see ROADMAP. Simulations show the idea with invented people. Their suggested replies are fixed rules, not AI.
- Prices are provisional and for TEST only. There is no payment, invoice, VAT or automatic renewal. Commission of resellers is an estimate.
- Buying in bulk and white label for resellers are not built.
- Brevo campaign email and Twilio SMS are written and tested with invented answers only. The code refuses to use them. Not written: WhatsApp,
  payment and AI, because the provider, the costs and the rules still have to be chosen. Bounce handling exists for account emails, not yet for campaigns.
- Account emails and confirmations are simulated and locked in the code. The Brevo adapter, the check of the account and the delivery reports were tested with
  invented answers, never with Brevo itself. The form of the reports comes from Brevo's own library and an open-source one, not from a real report.
- Brevo may send clicks in account emails through its own servers, and on cheap plans there seems to be no switch. The real address also stands in the email as
  text. Settle this with Brevo before going live.
- Brevo's Free plan allows 300 emails per day in total. Campaigns by email would need their own allowance.

## Behaviour to know

- Browser translation is switched off on purpose. It translated only what was on the screen at that moment, so new parts stayed in the other
  language. A language other than the four of the app is therefore not possible, also for customers on the QR page.
- Names of services, tags and templates appear as the business typed them. A message preview is in the customer's language and says which.
- In TEST the customer pages (QR, unsubscribe, preferences) also need the access code. Outside TEST they do not.
- Merging customers cannot be undone. Two profiles that both come from the booking system cannot be merged here.
- When merged profiles have different contact details, only those of the kept profile remain.
- A platform administrator who loses the phone and the recovery codes needs help from whoever runs the database: take the rights away and make a new link
  (`npm run admin`, see DEPLOYMENT).
- Consent for offers by email waits until the customer opens the link; at most 3 requests per address in 7 days and 40 per business per day.
- Signing up must be finished within 24 hours, with the password chosen at the start.
- One service per visit.
- A request for a visit is a wish, not a booking. The app knows no opening hours or free times, and does not tell the customer about the answer: the
  team contacts the customer. The form replaces the QR page in messages only when the business has no booking link of its own.
- Whoever has the link in a message can send or withdraw a request for that customer. The page shows no name. Replacing the
  loyalty card link of a customer also ends these links. Requests are deleted after 180 days.
- Deleting your own account leaves what you did in the activity log, without a name. The only owner must appoint another owner or delete the business first.
- On TEST invitation emails are only simulated; the owner still passes the link on.
- An import holds at most 2,000 rows or 1 MB, and can be undone for 30 days.
- The first business you sign in to is your oldest one.
- Someone can block an account for 15 minutes with ten wrong passwords.
- Light theme only.
- When static files are deployed the normal way (not the bundled way that TEST uses), the browser asks again for every file. Before keeping them longer, a
  missing file must answer "not found" there too; now it answers with the start page.
- When a business requires two-step sign-in, someone who came through an invitation must confirm their email address first. On TEST the simulated
  email is shown to that person in the app.
- Security events are shown in the app. No message is sent about them.
- Points are counted when someone looks at them, so there is no job for it. Points expire only when the owner sets a time; the customer sees
  the day on the card page, but gets no message about it.
- Visits before the loyalty program started, or while it was off, earn nothing.
- Points already spent stay spent when the visit behind them is corrected; the balance can then be below zero.
- Whoever has the link of a loyalty card sees the first name and the points. A manager can replace the link.
- An answer to feedback counts as a service message, not as advertising: it needs no consent to offers, but respects an opt-out and a block.
  Whether that fits your country is for the owner to check. Replies of the customer do not reach the app.
- Two people can still invite each other with invented new customers. Points only come after a recorded visit, and at most 10 invitations
  per customer count in 30 days.
- A comparison group needs at least 30 customers in each group before the app draws a conclusion.
- Months in the reports follow the present clock of the business, so a visit around midnight can fall in the next month after a clock change.
- New kinds of automatic messages are not added to existing businesses by themselves; choose them under Automatic messages.

- An emergency stop lets at most 5 messages finish that were already on their way.
- The overview, recommendations and reports show the time of the count. Above 5,000 customers they can be up to 5 minutes old (reports 30).
- A trial starts once per person. Someone who deletes the account and signs up again gets another one.
- A new plan limit counts at once, also for businesses that are already above it. They keep everything but cannot add more.
- Messages have their own monthly limit per plan; the daily limits of the Cloudflare plan count as well.
- Messages of a month are counted from the day this version was installed.
- Several people of one business share one simulation.

## Scale

- Tested locally with 50,000 customers and 300,000 visits: every page works. The first report takes about 2 seconds, the first loyalty count about 3, and
  the first page after a change to all visits about 2.6. Everything else stays below one second. Hosted times are not known.
- The first report after a change reads all visits of the last year; the following ones are remembered. See CLOUDFLARE_LIMITS.
- With paid limits the schedule sends at most 500 messages per minute for all businesses together (measured with the simulated provider; a real one is
  slower). More needs a queue. With Free limits it is 10 per minute
  and 2,000 per day.
- On the Free plan customers without visits are deleted automatically at most 10 at a time, every 6 hours.
- **On Cloudflare Free a sign-in, sign-up or password reset fails now and then**, above all when several people do it at once: the password hash
  needs about 17 times the allowed processor time. Wait a minute and try again. See CLOUDFLARE_LIMITS.

## Not verified

- Vietnamese, Dutch and Slovak texts were written by an AI and have not been checked by native speakers.
- Tablets are checked with the screen size of an iPad in Chromium, not with Safari.
- Hosted Cloudflare was tried with one tester, few requests and 60 customers, not with many users or large businesses.
- Accessibility was built in (labels, keyboard, contrast) and is checked automatically with axe, but not tested with assistive technology.

## Project

- No automatic checks on GitHub yet, because they can cost money. Run `npm run check` and `npm run test:e2e` before merging.
- Wrangler recommends the newer `cf` command line tool. Moving to it needs the owner's approval.
- Locally the schedule does not run by itself; use "Process queue now".
