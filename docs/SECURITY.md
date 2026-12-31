# Security

This describes what is built and what was checked. The reviews were done by the developer (an AI agent), not by an
independent party. No certification or legal compliance is claimed. **Get an independent review before real customer data is used.**

## Controls

| Topic | Control |
| --- | --- |
| Tenant isolation | Tenant id only from the session; membership checked on every request; composite foreign keys; other tenants' ids give 404 |
| Roles | A permission on every business route; the last owner cannot be removed; platform administrators have no route to customer data |
| Passwords | scrypt (N 16384, r 8, p 5), 10 characters or more, 14 for platform administrators; equal answer for unknown accounts |
| Email links | Random, stored only as a hash, work once. Sign-up and confirmation 24 hours, new password 30 minutes. A newer link replaces the older one |
| Known addresses | Sign-up and password reset answer the same for every address; the difference is only in the email, which leaves after the answer |
| New password | Ends every session and all open links, tells the owner by email, and still asks for a code when two-step sign-in is on |
| Sessions | Random token, stored only as a hash; `__Host-`, HttpOnly, Secure, SameSite=Lax; 7 days idle, 30 days in total, 12 hours in total for platform administrators; revoked on password change |
| Two-step sign-in | Mandatory for platform administrators, optional for others. Authenticator app (RFC 6238); secret encrypted with a key from `APP_SECRET`; each code works once; 8 single-use recovery codes, stored as hashes. Also asked when accepting an invitation. Needs a confirmed address |
| Platform administrators | Made only with a one-time link from `scripts/admin.mjs`, which needs the rights of the database. Always a new account, never an existing one. The link works once for 72 hours; only its hash is stored; the secret stands after the `#` and so reaches no log. Demo addresses (`example.com` and the like) never have these rights on a hosted environment, whatever the database says |
| Lost second step | Password, mailbox and 3 days of waiting; signing in with a code cancels it. Not available to platform administrators |
| Unconfirmed address | Cannot do what only an owner may do: export, delete, approve, manage the team |
| Consent | Offers by email need confirmation from the mailbox (setting, on by default). After an opt-out this is always required, and the team cannot bypass it. SMS and WhatsApp can only be switched on again through a link delivered to that number |
| Sensitive changes | Two-step settings, deleting a business or your own account, and giving someone access to a reseller ask for the password again, and for a code when two-step is on |
| CSRF | Origin check and a token on every signed-in write |
| XSS | React escaping, no raw HTML, only http(s) links, strict Content-Security-Policy without inline code |
| SQL injection | Bound values everywhere; only constants of our own are interpolated |
| Input | Schema for every body, size limits, CSV limits; exported formulas are defused |
| Rate limits | Sign-up, sign-in (network address and account), password reset, invitations and all public routes; an IPv6 /64 network counts as one address; keys are hashed |
| Email | Simulated by default. Real delivery is locked in the code (`REAL_EMAIL_APPROVED`), and also needs a complete Brevo setup and `EMAIL_LIVE` set to exactly `true`; outside production it only reaches listed addresses. No simulated mailbox in production |
| What happened to an email | Kept for 30 days with a keyed hash of the address, never the address, the text or a link. Reports of Brevo need a secret header, change only an email that was really sent to that same address, and are never logged. Opening and clicking are not asked for |
| TEST | Closed without the access code, public pages included; not listed by search engines |
| Public links | Signed unsubscribe and feedback links; reading a link never changes anything; check-ins need confirmation |
| Own account | Everyone can delete it, except the only owner of a business and platform administrators. Checked inside the statement, so two owners cannot leave at the same moment |
| Privacy | Export and deletion per customer, optional automatic deletion, raw import data removed after 30 days |
| Logs | One redacting logger; automatic request logs switched off |
| Emergency stop | Per business and for the platform; checked in the same statement that releases a message |

## Review of 28 December 2026

Read all routes, session code, delivery, imports, erasure and configuration; `npm audit` reported 0 known vulnerabilities; no
secrets found in the repository history.

| Finding | Severity | Result |
| --- | --- | --- |
| Cloudflare request logs would have stored full URLs, with customer searches and private links | Medium | Fixed: `invocation_logs` and traces off |
| Hosted cookie settings and secret check had no test | Low | Fixed: `test/integration/hosted.test.ts` |
| Ten wrong passwords block an account for 15 minutes, so an outsider can lock someone out | Low | Accepted |
| Email addresses are not verified; sign-up reveals that an address is in use | Medium | Fixed in V1.1 |
| A check-in confirmed by the team can restore consent after an opt-out, without proof that the person owns the address | Medium | Fixed in V1.1: confirmation from the mailbox |
| No two-factor sign-in | Medium | Fixed: mandatory for platform administrators since V1.1 |
| A changed `APP_SECRET` makes stored two-step secrets unreadable | Low | Open: recovery codes keep working; set two-step up again |
| Two profiles of one person could hold a consent and an opt-out at once | Low | Fixed: merging keeps the opt-out |
| Loyalty card links do not expire | Low | Accepted: the page shows a first name, points and rewards, and nothing can be spent there. A manager can replace the link, which ends all earlier ones |
| Links to ask for a visit do not expire | Low | Accepted: the page shows no name, only the open wish. At most 10 requests per customer a day, one open at a time |
| Unsubscribe and feedback links do not expire | Low | Accepted: an opt-out must keep working. The page shows only the channel choices |

## Review of V1.1

Read again: accounts, email links, two-step sign-in, consent, merging, delivery, limits. Two automatic checks now guard every change
(`test/unit/guards.test.ts`): each database query on data of a business names that business, and each business route asks for a permission.

| Finding | Severity | Result |
| --- | --- | --- |
| Unsubscribe links in old messages stopped working after two profiles were merged | High | Fixed |
| Recording consent by hand could lift an opt-out | High | Fixed |
| A confirmation could restore consent when an opt-out arrived at the same moment | Medium | Fixed: checked inside the transaction |
| An inviter could make an account on someone else's address and lock that person out with two-step sign-in | Medium | Fixed: needs a confirmed address |
| Using up the email limit could hide the warning about a changed password | Medium | Fixed: warnings are exempt |
| A single IPv6 connection offers countless addresses and so passed the rate limits | Medium | Fixed |
| *Process queue now* did not count towards the daily limit | Low | Fixed |
| Many fake requests from different networks can use up the daily limit of account emails | Medium | Open: needs a limit or challenge on the Cloudflare edge before public sign-up opens |
| An invitation shows whether the invited address already has an account | Low | Accepted: the page must ask for the right password |
| Platform administrators can read the simulated mailbox of TEST, including links of other testers | Low | Accepted for TEST; does not exist in production |
| On TEST, whoever signs up can open the sign-up link in the same browser, so an address on TEST proves nothing | Low | Accepted: invented people only, behind the access code; does not exist in production or with real email |
| Consent brought in by an import is taken from the file | Low | Accepted: evidence is stored, and it never lifts an opt-out |

## Review of 29 December 2026: plans, simulations, adapters

- Only platform administrators set plans, and both sides log it. A business can only ask. Requests carry no price and no contact details.
- Simulations have one table of their own. A test compares nine real tables before and after, and another refuses any other table in the code.
- The simulated email of a new account is shown only to the browser that signed up (signed cookie, one hour) or to the signed-in person,
  and never in production or with a real transport.
- Real messages have several locks: a constant in the code, two settings, complete secrets and, outside production, a list of allowed
  recipients. An incomplete setup sends nothing; messages wait. Provider answers are never stored or logged.
- After a timeout a message ends as failed instead of being sent twice.

Done by the developer (an AI). It is not an independent review.

## Review of 29 December 2026: isolation and failures

- A test calls every route that takes an id with the ids of another business, in the address and in the body. None was accepted, and all rows of that
  business stayed the same. Every business route refuses a visitor without a session.
- 25 kinds of strange input were sent into every field of most writing routes. No server error remained; one was found and fixed.
- The database was made to fail at every single step of a sending run and of five kinds of changes. No message went out twice to a provider
  that cannot recognise repeats, and no change was left half done.
- Remembered figures hold counts and customer ids, never names or addresses.

Done by the developer (an AI). It is not an independent review.

## Review of 29 December 2026: prices and resellers

- Prices and limits can only be changed by a platform administrator with two-step sign-in. Every change is logged with the old and the new values,
  and an outdated page cannot overwrite a newer change.
- A reseller sees name, plan, price, dates and estimated commission of businesses that joined themselves. Tests compare the exact list of fields and
  refuse any other table in that code. Suspending a reseller or removing a person works with the next request.
- The reseller area needs two-step sign-in. Only owners can join or leave a reseller, and they are told what the reseller sees.
- Limits of customers and members are now also enforced inside the database, tried with 12 requests at the same moment.
- 16 kinds of strange input in every field of the new administrator routes: no server error.
- Accepted: whoever has a reseller link can read the name of the reseller.

Done by the developer (an AI). It is not an independent review.

## Review of 30 December 2026: administrator account

- An administrator chooses the password alone; nobody else, the developer included, ever sees it. The access code of TEST is needed as well as the link.
- Tried in tests: the link used twice at once, an old link, a link replaced by a newer one, an address that has an account, a demo address, a short
  password, a demo account marked as administrator in the database.
- An administrator may set up two-step sign-in without a confirmed address, because the link was handed over by the owner of the database.
- The list of businesses as CSV holds plans and prices, no people. Formulas in names are defused, and each download is logged.
- One free trial per person, kept with the account. Someone with several email addresses can still get several.

Done by the developer (an AI). It is not an independent review.

## Before production

Independent review · data processing agreement and privacy text · rate limits on the Cloudflare edge · alerts on errors ·
backup restore exercised on the hosted database (done locally) · a paid Workers plan · in Brevo: verified sender, click tracking off (may need Brevo support), delivery reports, use of the key.

Report a vulnerability privately to the repository owner, not in a public issue.
