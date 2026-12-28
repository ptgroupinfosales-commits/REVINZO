# Known issues and limitations

## Simulated or missing

- Messages are never really sent. The mock provider only records them.
- ABOOKBEAUTY is a demo adapter with invented data. There is no real connection.
- 11 of the 22 modules are not built; see ROADMAP.
- No email verification and no password reset: there is no email provider. Invitation links are passed on by hand.
- Someone who loses both the phone and the recovery codes of two-step sign-in cannot get in without help by hand.
- A single user account can only be deleted together with its business.

## Behaviour to know

- Merging customers cannot be undone. Two profiles that both come from the booking system cannot be merged here.
- When merged profiles have different contact details, only those of the kept profile remain.
- One service per visit.
- An import holds at most 2,000 rows or 1 MB, and can be undone for 30 days.
- The first business you sign in to is your oldest one.
- Someone can block an account for 15 minutes with ten wrong passwords.
- Light theme only.

## Scale

- Return status is computed when it is read. With 10,000 customers and 80,000 visits the
  slowest pages took about 0.4 seconds locally; hosted times are not known. Store it when that becomes too slow.
- The schedule runs every minute and sends roughly 190 messages per run for all businesses together. More needs a queue.
- One run is limited to stay below about 1,000 database queries. That Cloudflare limit was not checked against current documentation;
  the free plan is expected to allow far fewer.

## Not verified

- Vietnamese, Dutch and Slovak texts were written by an AI and have not been checked by native speakers.
- Nothing has run on hosted Cloudflare. Password hashing is expected to need the paid Workers plan.
- Accessibility was built in (labels, keyboard, contrast) and is checked automatically with axe, but not tested with assistive technology.

## Project

- No automatic checks on GitHub yet, because they can cost money. Run `npm run check` and `npm run test:e2e` before merging.
- Wrangler recommends the newer `cf` command line tool. Moving to it needs the owner's approval.
- Locally the schedule does not run by itself; use "Process queue now".
