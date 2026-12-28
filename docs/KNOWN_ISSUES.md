# Known issues and limitations

## Simulated or missing

- Messages are never really sent. The mock provider only records them.
- ABOOKBEAUTY is a demo adapter with invented data. There is no real connection.
- 11 of the 22 modules are not built; see ROADMAP.
- No email verification and no password reset: there is no email provider. Invitation links are passed on by hand.
- No two-factor sign-in and no list of active sessions. No way to delete a whole business or user account in the app.

## Behaviour to know

- Search ignores capitals only for letters without accents: "zoë" finds "Zoë", but "ZOË" does not.
- Duplicates are listed, not merged. One of the profiles has to be deleted by hand.
- One service per visit.
- An import holds at most 2,000 rows or 1 MB, and can be undone for 30 days.
- The first business you sign in to is your oldest one.
- Someone can block an account for 15 minutes with ten wrong passwords.
- Light theme only.

## Scale

- Return status is computed when it is read. Expect to store it once a business has around 20,000 visits (estimate, not measured).
- The schedule handles all businesses one after the other, 50 messages per business per run. Many businesses need a queue.
- The app's main script is about 176 kB compressed. Splitting it per page is the next step for slow connections.

## Not verified

- Vietnamese, Dutch and Slovak texts were written by an AI and have not been checked by native speakers.
- Nothing has run on hosted Cloudflare. Password hashing is expected to need the paid Workers plan.
- Accessibility was built in (labels, keyboard, contrast) but not tested with assistive technology.

## Project

- No automatic checks on GitHub yet, because they can cost money. Run `npm run check` and `npm run test:e2e` before merging.
- Wrangler recommends the newer `cf` command line tool. Moving to it needs the owner's approval.
- Locally the schedule does not run by itself; use "Process queue now".
