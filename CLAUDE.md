# Working on REVINZO

React + Vite app (`src/web`), Hono API on Cloudflare Workers with D1 (`src/worker`), shared rules and texts (`src/shared`).

## Limits set by the owner

- Work only in this repository. Never touch ABOOKBEAUTY, PT-GROUP Smart Publish or their databases.
- Never deploy, create Cloudflare resources, enable paid services, send real messages or use real customer data without
  the owner's explicit permission.
- Push to `develop/revinzo-v1`. Never merge into `main` yourself.
- Never delete a test or weaken a security check to get a green run.
- Unfinished modules stay `planned` or `simulated` in `src/shared/modules.ts`. Never present rules as AI or predictions.

## Commands

`npm run setup` · `npm run db:seed` · `npm run dev` · `npm run check` · `npm run test:e2e`

## Rules that keep the system safe

- The tenant id comes from the session (`requireTenant`) and from nowhere else. Every query on tenant data filters on
  `tenant_id`; an id of another tenant gives 404.
- Every business route names a permission with `allow(...)`. Hiding a button is not access control.
- Bind all SQL values. Only constants from our own code may be interpolated.
- Validate every body with a schema from `src/shared/schemas.ts` through `readBody`.
- Messages leave only through `services/delivery.ts`. Never call a provider from anywhere else: `finalCheck` and
  `passGate` enforce consent, suppression, frequency, quiet hours, approval and the emergency stop.
- Consent changes go through `consentStatements`, which writes evidence, state and suppression together.
- New personal data must be added to `exportCustomer` and `eraseCustomer`, with a test.
- Log only through `lib/log.ts`; never put personal data in audit metadata.
- Never edit a migration that has been committed. Add a new one.

## Texts

Every visible text is a key in `src/shared/i18n/en.ts`, `nl.ts`, `vi.ts` and `sk.ts`; TypeScript fails when one is missing.
Write short, plain sentences. The words for the same thing stay the same everywhere.

## Documentation

After a milestone update `docs/PROGRESS.md`, `docs/KNOWN_ISSUES.md` and, when a module changes, `docs/ROADMAP.md`.
