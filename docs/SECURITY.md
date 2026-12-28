# Security

This describes what is built and what was checked. The review was done by the developer of V1 (an AI agent), not by an
independent party. No certification or legal compliance is claimed. **Get an independent review before real customer data is used.**

## Controls

| Topic | Control |
| --- | --- |
| Tenant isolation | Tenant id only from the session; membership checked on every request; composite foreign keys; other tenants' ids give 404 |
| Roles | A permission on every business route; the last owner cannot be removed; platform administrators have no route to customer data |
| Passwords | scrypt (N 16384, r 8, p 5), 10 characters or more; equal answer for unknown accounts |
| Sessions | Random token, stored only as a hash; `__Host-`, HttpOnly, Secure, SameSite=Lax; 7 days idle, 30 days in total; revoked on password change |
| Two-step sign-in | Optional authenticator app (RFC 6238); secret encrypted with a key from `APP_SECRET`; each code works once; 8 single-use recovery codes, stored as hashes. Also asked when accepting an invitation |
| Sensitive changes | Two-step settings and deleting a business ask for the password again, and for a code when two-step is on |
| CSRF | Origin check and a token on every signed-in write |
| XSS | React escaping, no raw HTML, only http(s) links, strict Content-Security-Policy without inline code |
| SQL injection | Bound values everywhere; only constants of our own are interpolated |
| Input | Schema for every body, size limits, CSV limits; exported formulas are defused |
| Rate limits | Sign-up, sign-in (address and account), invitations and all public routes; keys are hashed |
| Public links | Signed unsubscribe and feedback links; reading a link never changes anything; check-ins need confirmation |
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
| Email addresses are not verified; sign-up reveals that an address is in use | Medium | Open until there is an email provider. Keep public sign-up closed in production |
| A check-in confirmed by the team can restore consent after an opt-out, without proof that the person owns the address | Medium | Open. Evidence is stored; double opt-in is needed before real channels |
| No two-factor sign-in | Medium | Fixed: optional, off by default |
| A changed `APP_SECRET` makes stored two-step secrets unreadable | Low | Open: recovery codes keep working; set two-step up again |
| Two profiles of one person could hold a consent and an opt-out at once | Low | Fixed: merging keeps the opt-out |
| Unsubscribe and feedback links do not expire | Low | Accepted: an opt-out must keep working. The page shows only the channel choices |

## Before production

Independent review · data processing agreement and privacy text · rate limits on the Cloudflare edge · alerts on errors ·
backup restore exercised · make two-step sign-in mandatory for platform administrators.

Report a vulnerability privately to the repository owner, not in a public issue.
