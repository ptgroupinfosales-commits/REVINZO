# Architecture

```
Browser ── one origin ──► Cloudflare Worker
                            ├─ static files (dist/, React app)
                            ├─ /api/*  Hono routes → services → D1
                            └─ every minute: care planning, outbox, clean-up
                                                     │
                                                     ▼
                                       MessageProvider (chosen in providers/registry.ts, mock only)

Account emails and consent confirmations: EmailTransport (simulated, or Brevo)
```

| Folder | Content |
| --- | --- |
| `src/shared` | Rules without I/O (retention, segments, CSV, schedule, templates), schemas, permissions, modules, texts |
| `src/worker/lib` | Sessions, permissions, crypto, rate limits, audit, redacted logging |
| `src/worker/routes` | HTTP only: permission, validation, response |
| `src/worker/services` | Business logic and SQL |
| `src/worker/providers` | Interfaces and mocks for messages and booking systems |
| `src/worker/email` | Account emails and confirmations. Separate from campaigns |
| `src/web` | React app |
| `migrations` | D1 schema, applied in order |

## Decisions

| Decision | Reason |
| --- | --- |
| One database, `tenant_id` on every row, composite foreign keys | Simple to run. The database itself refuses a link between two tenants |
| Tenant from the session, membership read on every request | An id in a request can never select a business; removed members lose access at once |
| Own sessions in D1, only token hashes stored | No paid identity service; sessions can be revoked |
| Visit figures per customer stored in `customer_stats`; the return status is computed from them in SQL when read | Fast with many customers. Triggers mark what changed and the next read refreshes it, so the figures cannot stay wrong. The status depends on today and on the settings, so it is not stored |
| Figures of the overview, recommendations and reports are remembered per business until its data changes | Triggers raise a version, so nobody can forget it in the code. Only counts and customer ids are stored |
| The rules for the return status exist twice: in SQL and in `test/reference` | Tests compare both on random histories |
| Outbox table instead of a queue service | No paid product; atomic with the data; easy to inspect |
| The job picks businesses with work, longest waiting first, within a query budget | One run has a database query limit; no business can block the others |
| Plan limits checked in the code and again by database triggers | Two people saving at the same moment cannot pass a limit |
| Limits follow the Cloudflare plan | A run that stops continues later. See CLOUDFLARE_LIMITS |
| Account emails do not use the campaign outbox | A paused or limited campaign must not block a password reset, and the other way round |
| Links are stored as hashes and spent inside the transaction | A copy of the database opens nothing; using a link twice at once works once |
| An account starts only after the emailed link and the chosen password | Nobody can prepare an account on somebody else's address |
| Old ids of merged customers are kept | Unsubscribe links in sent messages must keep working |
| Merging copies consent evidence and keeps an opt-out from either profile | Evidence is append-only; merging must never widen consent |
| Unique idempotency key per message | Repeating a job cannot create a second message |
| Final gate in a single SQL statement | The emergency stop and a withdrawn consent win, even during a run |
| Campaign content and recipients frozen on submission | The owner approves exactly what goes out |
| Check-ins need confirmation by the team | A public form cannot create customers or consent |
| Erasure keeps anonymous visits and keyed hashes | Statistics stay correct; the person stays opted out and is not synced back |
| Plain Vite build served by `wrangler dev` | Local runs behave like the hosted Worker, including security headers |

## Outbox

`queued → leased → dispatching → sent | failed | skipped | cancelled`. A worker leases rows for two minutes. Temporary
errors are retried after 5, 10 and 20 minutes, at most 4 attempts. If a run stops after handing a message to the provider,
it is retried only when the provider supports idempotency keys; otherwise it ends as `unknown_outcome`, never as a duplicate.

## Extension points

- **Message channel** — add a `ChannelProvider` in `providers/live-providers.ts` and choose it in `providers/registry.ts`. Brevo email and
  Twilio SMS are written but locked: `REAL_MESSAGES_APPROVED` is `false` in the code, so no setting can switch them on. The email header `List-Unsubscribe` must use `/api/public/unsubscribe/<token>` (one-click POST);
  `/u/<token>` is the page for people.
- **Account email** — implement `email/transport.ts`. Return a code, never the provider's answer, because it can contain addresses.
- **Booking system** — implement `providers/sync-adapter.ts`. `http-booking-adapter.ts` reads a format that REVINZO proposes; nobody has agreed
  to it and nothing uses it. The sync service handles matching,
  duplicates, errors and data age.
- **Module** — add it to `src/shared/modules.ts`, guard its routes with `requireModule`, add a migration and texts. The server
  refuses to enable a module that is `planned` or `simulated`.
- **Simulation of a module** — pure steps in `src/shared/domain/lab.ts`, one state per business in `lab_states`. It reads and writes no other
  table, and `/api/lab` answers 404 in production.
- **Plan** — prices, limits and modules are rows in `plan_catalog`, changed by platform administrators. A business without a row in `subscriptions` is a pilot without limits.
- **Reseller** — `requireReseller` takes the reseller from the signed-in person. `services/resellers.ts` holds the only query on businesses; a test refuses
  any table with customers, messages or names of people in it.
- **Requests for a visit** — `services/booking-requests.ts` decides when the form is used. `{{booking_link}}` leads to the booking page of the business, else to
  the form (`/b/<token>`), else to the QR page.
- **Language** — add the code to `LANGUAGES` and a dictionary; the compiler lists what is missing.

## Recovery

| Problem | What to do |
| --- | --- |
| Remembered figures look wrong | `DELETE FROM cached_answers`; the next view counts again |
| Wrong messages are going out | *Stop all sending* (business) or the platform stop. Queued messages stay; cancel the campaign, then resume |
| Wrong import | *Undo import*, within 30 days. Records changed or used since are kept |
| A run crashed | Nothing: leases expire after two minutes and the next run continues |
| Bad database change on a hosted environment | Restore with D1 Time Travel; see DEPLOYMENT |
| `APP_SECRET` lost or leaked | Replacing it ends all unsubscribe and feedback links **and the opt-out hashes no longer match**. Stop all sending first; rebuild opt-outs from the consent records before resuming. Those of erased people cannot be rebuilt |
