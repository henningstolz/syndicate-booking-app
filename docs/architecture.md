# Blocktime: architecture

How the app is put together and why. For the accounts and services behind it,
and for step-by-step "how do I…" tasks, see
[systems-and-accounts.md](systems-and-accounts.md). The original product brief
is [project-brief.md](project-brief.md).

_Last updated 8 October 2026._

## In one paragraph

Blocktime is a multi-tenant web app for small groups that share an aircraft.
One Next.js project serves both the public homepage (`/`) and the signed-in
app (`/<group>/…`). Supabase holds the database and handles sign-in. Vercel
runs the Next.js code. Everything a group stores carries a `group_id`, and the
database itself refuses to show one group's rows to another group's members.

## The big picture

```
                         blocktime.group
                               │
   Browser (phone/desktop) ────┤
                               ▼
                    ┌────────────────────┐
                    │  Vercel            │   builds & hosts the Next.js code;
                    │  Next.js 16 app    │   every push to GitHub `main`
                    └─────────┬──────────┘   deploys automatically
                              │  sign-in + data (as the signed-in user)
                              ▼
                    ┌────────────────────┐
                    │  Supabase (London) │   Postgres database, row-level
                    │  database + auth   │   security, email/password sign-in
                    └─────────┬──────────┘
                              │  sign-up confirmation emails
                              ▼
                    ┌────────────────────┐
                    │  Resend (SMTP)     │   sends as
                    │                    │   noreply@mail.blocktime.group
                    └────────────────────┘

   Someone writes to hello@blocktime.group
        → ImprovMX forwards it → your personal inbox
        → you reply from Gmail "send as" hello@ → sent through Resend

   GitHub (henningstolz/syndicate-booking-app) ── push to main ──► Vercel
```

There is no separate API server, no analytics and no file storage. The app is
a set of server-rendered pages plus form actions that talk to Supabase. The
only background work is two daily Vercel jobs (notification emails and
reminders, see "Email notifications"), and, outside the app, GitHub's nightly
database backup. This picture shows the live system; "Two systems: test and
live" below adds the test side and the backups.

## Tech stack

| Layer | Choice | Notes |
| --- | --- | --- |
| Framework | Next.js 16 (App Router, Turbopack), React 19, TypeScript | Next 16 differs from older versions: `middleware` is now `proxy`, and `<Image priority>` is `preload`. Read `node_modules/next/dist/docs/` before changing framework-level code. |
| Styling | Tailwind CSS v4 | Homepage colours are `bt-*` tokens in `src/app/globals.css`. |
| Fonts | Inter (app), Hanken Grotesk (homepage only), IBM Plex Mono (shared) | Fonts are scoped to the element they are applied to. |
| Database and sign-in | Supabase (Postgres + Auth) via `@supabase/ssr` | Region: London. |
| Hosting | Vercel | Auto-deploys from GitHub `main`. |
| Email out | Resend (SMTP for Supabase's sign-up emails and Gmail's "send as"; its web API for notification emails) | |
| Email in | ImprovMX | Forwarding only, no mailbox. |
| PDF | `pdf-lib` (npm) | Pure JavaScript, so it runs on Vercel with no font files. Uses the standard PDF fonts, so characters outside Western European text print as "?". |

## How a page request works

1. **`src/proxy.ts`** runs on nearly every request. It calls Supabase to
   refresh the sign-in session, so server code always sees a valid (or
   correctly expired) user.
2. **Pages are server components.** They create a Supabase client from the
   request's cookies (`src/lib/supabase/server.ts`) and read data **as the
   signed-in user**. There is no admin key anywhere in the app.
3. **Writes are server actions** (`actions.ts` next to each page). They check
   the input, write as the signed-in user, then `revalidatePath` so the page
   shows the change.
4. **Row-level security (RLS) is the real gatekeeper.** Even if page code had
   a bug, Postgres only returns or accepts rows the user is allowed to touch.
5. **State lives in the URL** (`?view=`, `?metric=`, `?year=`, `?start=`,
   `?month=`) using plain links. There is almost no client-side JavaScript.

Signed-out visitors to `/<group>/…` are sent to `/login`. A signed-in user
with no group lands on `/pending`, which offers "Create a group".

**Several groups.** The group name in the header becomes a menu when someone
belongs to two or more groups (`GroupSwitcher.tsx`), with a "Start another
group" entry. The group you last used is remembered in a cookie
(`bt_last_group`, holding only the group's web address) so the next sign-in
opens it; if that group is gone or the cookie is missing, the oldest group
is opened (`lib/pick-group.ts`, `lib/user-home.ts`). Visiting a group you are
not in, leaving a group, or being removed from one sends you to another of
your groups, or to `/pending` if you have none.

## Routes

| Path | What it is |
| --- | --- |
| `/` | Public homepage (hero film, board illustration, features, privacy teaser, footer) |
| `/privacy` | Privacy page |
| `/demo` and `/demo/...` | The demo group: the real app on invented data, no sign-up, nothing saved to the database (see "The demo" below). `/demo/reset` clears a visitor's own demo changes |
| `/login` | Sign in / sign up (email and password) |
| `/auth/callback` | Receives the `?code=` from a confirmation or password-reset email and turns it into a session. Only follows a plain site path in `?next=` (see `src/lib/safe-next-path.ts`) |
| `/forgot-password` | Asks for an email and sends a reset link. Always answers the same, whether or not the address has an account |
| `/reset-password` | Choose a new password. Reached from the reset email, or from "Change password" under Account. Signs out every other device |
| `/pending` | Signed in but not in any group yet |
| `/groups/new` | Create a group (you become its admin) |
| `/join/<inviteId>` | Accept an invitation link |
| `/<group>` | Dashboard: aircraft info, next booking, warning banner if something is due |
| `/<group>/calendar` | Booking calendar: List and Month views, block-booking presets |
| `/<group>/chat` | The group chat: a shared message feed where anyone posts to everyone (not only defects). Old URLs `/squawks`, `/board` and `/tech-log?view=notes` redirect here |
| `/<group>/tech-log` | The flight log: one entry per flight added with "+ Entry", with calculated flight/block time and running airframe hours. "Monthly PDF" picks a month and downloads it. The From / To fields suggest airfields as you type a code or a name (UK and Europe), and entries and the PDF show the airfield names next to the codes. The list is `public/airfields-eu.json` (downloaded once by the phone, searched on the phone; a static file, so no function runs) and the same file in `src/data/` for the server; both are built from OurAirports' public-domain data by `scripts/data/build-airfields.mjs` (rerun about once a year). What is stored stays the code |
| `/<group>/tech-log/pdf?month=YYYY-MM` | The monthly flight log as an A4 landscape PDF (route handler, members only). Built by `src/lib/flight-log-pdf.ts` with the `pdf-lib` library |
| `/<group>/costs` | Hours and costs, a month at a time (`?month=YYYY-MM`): your statement with the flights behind it, the month's group totals; for admins everyone's statements, the group rates and members' own rates (with history), the expenses members paid, and closing or reopening the month |
| `/<group>/documents` | The group's shared files: upload a photo, PDF, Word/Excel or text file (up to 10 MB; photos are shrunk in the browser), choose a category, filter by category, open or download, delete (the uploader or an admin). Receipts attached to expenses show here too (category Receipts) |
| `/<group>/documents/<id>/file` | Opens or downloads one document: the database only shows it to members of its group, then a signed link to the file that expires after 5 minutes is made and the browser is redirected to it. `?download=1` forces a download |
| `/<group>/costs/pdf` | A month's cost statement as an A4 PDF (`?month=YYYY-MM`): your own, or for admins `&member=<id>` for one member or `&member=all` for everyone with a summary page. Made from `cost_statement()`, so a closed month prints the saved figures; an open month is marked provisional. A member can only ever get their own (a request for another member's is refused) |
| `/cal/<secret>.ics` | A member's calendar subscription (iCalendar), of one of two kinds: the whole group (every confirmed booking from 60 days back, their own marked "You", with who booked and the note) or only their own bookings. Public address, no login: the 64-character secret is the credential, answered by `calendar_feed()`; unknown or switched-off links get a 404 |
| `/manifest.webmanifest`, `/pwa-icon/192.png`, `/pwa-icon/512.png`, `/apple-icon`, `/icon` | What makes Blocktime installable ("Add to Home Screen"): the manifest (`src/app/manifest.ts`) and the icons, drawn from shapes by `src/lib/app-icon.tsx` (a three-blade propeller seen from the front, with an amber spinner) |
| `/open` | Where the installed app opens (the manifest's `start_url`): a signed-in member goes to their group, anyone else to sign-in |
| `/<group>/reports` | Upcoming bookings, and "Bookings per member" donut chart |
| `/<group>/aircraft` | **Status** tab: renewal and check due dates, hours and the equipment list; admins can edit. **Availability** tab (`/aircraft/availability`): the periods the aircraft is unavailable (maintenance, a defect, the annual); everyone sees them, admins add (with a confirmation list of the bookings that would be cancelled) and remove them |
| `/<group>/members` | Read-only member list |
| `/<group>/account` | Everything personal, behind the round initials button at the top right (menu: Account, Settings for admins, Sign out). **Profile** tab: your name, password, putting Blocktime on your phone, starting another group, leaving the group. **Notifications** tab (`?tab=notifications`): choose which events email you, and send yourself a test email (admins also "Send due reminders now"). **Calendar** tab (`?tab=calendar`): your private calendar links, one for the whole group and one for only your own bookings. **Reminders** tab (`?tab=reminders`): your own expiry dates (medical, ratings, your own additions) with the days remaining, and an Edit button; a note on the dashboard shows the ones that are expired or due within 30 days |
| `/<group>/settings` | The group's own settings, admins only (other members see a short note pointing to Members and Account): change roles, remove members, create and cancel invite links, edit the group's details. The old `?tab=notifications` and `?tab=calendar` addresses (still in earlier emails) redirect to Account |
| `/api/cron/notify` | Called each morning by Vercel (needs the `CRON_SECRET` setting) to send any email left in the queue |
| `/api/cron/reminders` | Called each evening by Vercel (about 17:00-18:00 UK): queues the reminders that are due and sends them |

The signed-in routes sit in the `(app)/[groupSlug]` folder; the public ones in
`(marketing)`. Folder names in parentheses don't appear in URLs.

## Data model

All tables are in the `public` schema, all have RLS switched on, and every one
is scoped to a group.

| Table | Holds | Notes |
| --- | --- | --- |
| `groups` | One row per flying group: slug, name, registration, type, base, plus the aircraft due dates | Due-date columns are listed once in `STATUS_FIELDS` (`src/lib/aircraft-status.ts`). |
| `group_members` | Who belongs to which group, role (`admin` or `member`), display name, and `removed_at` | Links to Supabase's `auth.users`. A removed member keeps their row (so history keeps their name and colour) but `removed_at` is set and the access rules treat them as outside the group. |
| `bookings` | Start, end, note, status (`confirmed` or `cancelled`), who booked | A database rule makes overlapping confirmed bookings in one group impossible. Cancelling only changes the status; nothing is deleted. A multi-day booking is one row. |
| `squawks` | The chat's messages: author, message, time | The table keeps its original name; only the screens say "Chat". |
| `flight_entries` | The flight log: date, from/to, category (PV/TG/PT), captain, fuel in each tank, oil, the four clock times, defects, who entered it | **Never edited or deleted** (like paper): an admin *voids* a wrong entry with a reason, and it stops counting. Block and flight minutes and their decimal hours are generated columns, so every screen agrees. Each entry also remembers the check limit that applied when it was logged (`check_limit_hours`), so "hours to check" stays right after a check resets the limit. A database rule makes overlapping flights impossible. Times are typed in UK local time by default, or in UTC with the toggle in the form (flights abroad); either way they are stored as exact moments, so every duration and total is the same, and `times_utc` only decides how the tech log and the monthly PDF show them (UTC entries marked "UTC", or "Z" in the PDF). The month an entry counts in is the UK date of brakes off. **Correcting** an entry (`correct_flight_entry`, admins and whoever logged or captained it or an earlier version) voids it with the reason "Corrected" and saves the corrected entry linked by `corrects_id`, in one step; the tech log folds the original away under the new entry, the PDF prints it struck through like any void. |
| `cost_rates` | The fixed monthly share and the hourly rate (whole pence), each valid from a month. A row with no `user_id` is the group's default; a row with a `user_id` is that member's own (an empty part follows the group's, 0 is a real zero) | Append-only: a new row for a month replaces older ones from then on, old rows stay as history. A statement uses the rates in force for ITS month. Members read the group's rows and their own, never other members'. |
| `documents` | What an uploaded file is: title, category (general, aircraft, insurance, manuals, receipts, other), original file name, type, size, who uploaded it, and where it is in the file store (`<group id>/<random id>.<ext>`) | Members of the group read it, minus deleted ones (RLS); written only by `add_document` (checks the file really is in the store and was uploaded by the caller; size and type come from the store) and `delete_document` (uploader or admin; the record is hidden and the server removes the file). Expenses link a receipt through `cost_expenses.document_id`. |
| `feedback` | A message a member sent with the Feedback button: type (bug, idea, other), message (3 to 2000 characters), the page and device it came from, when, and whether the email went out | Nobody can read it through the app (RLS on, no policy; the owner reads it in the Supabase dashboard); written only by `submit_feedback` (members of the group; at most 5 an hour each) and `mark_feedback_emailed`. |
| `aircraft_items` | The group's equipment list on the Aircraft page: a name and a due date each (life raft, life vests, fire extinguisher, first aid kit to start with, then whatever the admins add or rename), in the order they were added | Members read it (RLS); group admins add, rename, change the date of and delete items (RLS). At most 30 per group and a name of 1 to 60 characters (database rules); an item cannot move to another group. Every new group gets the four starter items from a trigger. Reminders and the dashboard banner treat each item like the built-in due dates. (The fixed columns `groups.life_raft_due`, `life_vests_due` and `fire_extinguisher_due` it replaced were dropped in 0035.) |
| `export_log` | Who exported which group's data and when (group, person, time; never the contents) | No policy and no rights for the app's users; written by `log_group_export`, which also checks the caller is an admin of the group and allows at most 5 an hour. |
| `group_plans` | A group's plan (`founding`, `standard`, `complimentary`), billing status, cohort, trial end, paid-until, price lock, discount, billing reference. One row per group, created by a trigger. Not used by the app yet (billing is not enforced) | Group admins can read their own group's row; nobody writes it from the app. Changed only by `admin_update_group_plan`. |
| `plan_events` | Append-only history: group created, plan changed, setting changed, with old and new values, who and the reason | No policy and no rights for the app's users; a trigger refuses every update, delete and truncate. No foreign keys, so it outlives a deleted group (ids and plan values only, no names). Read through `admin_list_plan_events`. |
| `platform_settings` | Five platform-wide switches: billing enforcement (off), default plan and cohort for new groups, paid-beta cut-off date, grace period days | No policy; read by `get_platform_settings()`, changed by `admin_update_setting`. |
| `platform_admins` | Who may use the `admin_*` functions | No policy; filled by hand in the SQL editor (see `docs/runbook-migrations.md`). |
| `terms_acceptances` | Which version of the terms or privacy page a person accepted, for which group, when. No IP address | A person adds and reads their own rows; the same version is stored once. |
| `personal_reminders` | A person's own dates under Account, Reminders (medical, ratings, anything they add): name, optional date, order, and for the IR/IMC starter item the warning text "EXPIRED - DO NOT FLY IMC!". Belongs to the PERSON, not a group | A person reads, adds, changes and deletes only their own rows (RLS); nobody else sees them (not group admins, other members or the platform admin) and they are not in any group export. At most 30 per person, labels 1 to 60 characters, a row cannot move to another person, and the warning text can only be set by `ensure_personal_reminders()`, which makes the three starter items once (Medical, SEP/MEP Rating, IR/IMC Rating; `personal_reminder_seed` remembers it, so deleting them all does not bring them back). Deleted with the account. **Emails** (0036): the evening job also runs `queue_personal_reminders()`, one email per person per day for dates 30 and 7 days away and once after one has passed (within 30 days), each stage once (`personal_reminder_log`), to the person only, linked to their first group's Reminders tab; the switch on that tab (`personal_reminder_settings`, no row = on) turns them off. |
| `calendar_feeds` | A member's private calendar link for a group: the secret (64 hex characters), its kind (`all` = the whole group's bookings, `mine` = only their own), created, revoked | A member reads only their own row (RLS); written only by `create_calendar_feed` and `revoke_calendar_feed` (both take the kind, `all` if left out; a member has at most one active link of each kind, and a new one revokes the old one of the same kind). Stops working when the member leaves the group. The secret is stored as is (members need to see it again); it is in the encrypted backups only. |
| `cost_billing_basis` | Whether a group bills the hourly charge by block time (brakes off to on) or flight time (airborne to landed): one row per choice, with the first day of the month it applies from and `block` or `flight` | Members read it (RLS); written only by `set_cost_billing_basis` (admins). Like the rates, a choice applies from its month until the next one, so earlier months keep their basis and a closed month keeps its saved figures (which record the basis as `billing_basis`). No row means block time, which every group used before 0029. Rows are never edited or deleted. |
| `cost_payments` | A payment recorded against a member and a CLOSED month: amount in whole pence (positive = the member paid the group, negative = paid back), the date, an optional note | Admins read all, a member reads their own (RLS); written only by `record_cost_payment` / `void_cost_payment`; voided with a reason, never edited. A member's balance is their statement total minus their payments. |
| `cost_month_closures` | A closed month: the statement saved exactly as it stood (everyone's numbers, flights and expenses, as JSON), who closed it, when, an optional note, and, if reopened, who/when/why | Admins read it (RLS); written only by `close_cost_month` / `reopen_cost_month`. One open closure per group and month; a reopened one stays as history. |
| `cost_expenses` | Something a member paid for the aircraft out of their own pocket: who paid, date, description, amount (whole pence) | Admins and the payer read it (RLS); voided with a reason, never edited. Credited on the payer's statement for the month of its date. (The earlier shared-fuel table `cost_items` was removed in 0017.) |
| `notification_preferences` | Which events a member wants emailed, per group (only explicit choices; the rest follow the defaults in `notification_default()`) | Defaults: bookings, cancellations, chat and defects on; flights logged off. The app's list (`src/lib/notifications.ts`) is checked against the database's in the tests. |
| `aircraft_downtime` | A period an admin marked the aircraft unavailable: from, to, reason (maintenance, defect, annual, other), an optional note, who and when; removed ones keep `removed_at` | Members read it (RLS); written only by `create_aircraft_downtime` and `remove_aircraft_downtime` (admins). **Maintenance takes precedence over bookings:** (1) a rule on `bookings` refuses any new confirmed booking that overlaps a period (error `aircraft_unavailable`, with the reason as detail), under the same per-group lock the function takes, so two things at the same moment cannot slip past each other; (2) adding a period first only REPORTS the confirmed bookings that overlap it (`needs_confirmation`), and cancels them (the whole booking, even if only partly inside) only when called again with the same list (`bookings_changed` if it differs); (3) each affected member with an address gets ONE `booking_unavailable` email, queued directly so their own email choices cannot switch it off, and the usual `booking_cancelled` email to the whole group is suppressed (`blocktime.suppress_notifications`). Removing a period frees the aircraft; cancelled bookings stay cancelled. Shown on the calendar (month and list), the dashboard (on now or within 14 days), the whole-group calendar link (not the own-bookings one) and in the export. |
| `notification_outbox` | The queue of emails to send: recipient, event, details, attempts, sent time | Not readable through the API at all. Sent rows are deleted after 30 days, unsent after a week. |
| `reminder_log` | Which reminders have already been sent (`booking:<id>`, `aircraft:<item>:<due date>:<stage>`) | Not readable through the API. Booking entries are cleared after 30 days; aircraft ones are kept, which is what stops a reminder repeating. |
| `notification_worker` | The hash of the sender's secret | Not readable through the API. |
| `invites` | Invite links: group, role, a name label, who made it, expiry (14 days), cancelled-at, who used it and when | One use per link. Not tied to an email address: whoever holds the link can use it once. |

Postgres functions marked `SECURITY DEFINER` run with the table owner's
rights, so a policy can look at rows the user can't see. They exist to avoid
the traps described below.

- Access checks: `is_group_member`, `is_group_admin` (both ignore removed
  members), `group_has_no_members` (lets the creator of a brand-new group
  claim its first admin seat).
- Invites: `get_invite_info` (public, so the join page can show the group's
  name), `accept_invite` (validate, add or re-add the member, mark used, all
  in one step), `revoke_invite`. **Joining is only possible through
  `accept_invite`**: there is no insert policy for joining (the old one only
  asked whether any invite was open, so it was removed in 0017).
- Membership changes: `set_member_role`, `remove_member`, `leave_group`,
  `set_my_display_name`. They return a result such as `ok` or `last_admin`
  instead of failing. **A group can never be left without an admin**: the
  database refuses to demote, remove or let leave the last one. Removing or
  leaving also cancels that person's *future* bookings.

- Costs: `set_cost_rate`, `set_member_cost_rate`, `add_cost_expense` and `void_cost_expense` (admin only), `close_cost_month`, `reopen_cost_month`, `record_cost_payment` and `void_cost_payment` (admin only), and `cost_statement(group, month)`, which returns one month as JSON for the caller (from the saved figures if the month is closed, otherwise from the internal live calculation `cost_statement_live`). The rule: each member pays the **fixed monthly share** (anyone in the group at any point in the month) plus the **hourly rate** for the hours charged to them (**block time** by default, or **flight time** if the group chose that from a month on: `cost_billing_basis`, which every statement reports as `billing_basis`), minus the **expenses** they paid for the group; the share and rate are the member's own if an admin set them, otherwise the group's. A flight is charged to its captain, or for a guest captain to the member who logged it, at that person's hourly rate. Everything is whole pence; each flight's charge is rounded half up. A total below zero means the group owes the member money. **Closing a month** freezes it: the admin closes a finished month (never the current one, and not one without rates), the whole statement is saved, and from then on members see their own part of the saved figures and admins everyone's, with a "closed" label. Flights can still be logged or voided in a closed month (the flight log must stay complete) but do not change the saved figures; the admin is shown the difference (`drift`). Expenses cannot be added to, or voided in, a closed month. Changing rates cannot alter it either. Reopening needs a reason, is recorded, and returns the month to the live calculation. **Payments** can only be recorded against a closed month (so the amount is final), by an admin; `cost_statement()` (a wrapper over the internal `cost_statement_base`) adds every member's `paid_pence` and `balance_pence` and the month's `payments` (an admin sees all, a member their own). Payments stay with the month when it is reopened. `src/lib/costs.ts` holds an identical twin of the live calculation, used by the demo; a test compares it with the database on hundreds of random months, with member rates and expenses.
- Notifications: triggers on bookings, chat messages and flights queue one email per member who wants it (never the person who did it, never a removed member, at most 20 an hour per person; a failure to queue never blocks the booking, post or flight). `set_notification_preferences` saves a member's choices. `claim_notifications`, `mark_notification_sent` and `mark_notification_failed` are how the server works through the queue; they only answer to the sender's secret.
- Flight log: `add_flight_entry` (validates everything and returns a result
  such as `ok`, `overlap`, `times_order`), `void_flight_entry` (admin),
  `set_airframe_hours` (admin: "the total is X right now, the next check is at
  Y"), `minutes_to_deci` (the paper table's rounding), and the internal
  `recalc_airframe_hours`. **Airframe total hours = baseline + the flight time
  of every non-voided entry**; the group keeps a cached total and the hours to
  the next check (= check limit minus total), recalculated on every change.
  Flight time (airborne to landed) drives the airframe hours; block time
  (brakes off to brakes on) is stored for the cost sharing to come.

These rules are tested in `supabase/tests/` (`npm run test:db`), which applies
every migration to a throwaway in-memory Postgres; the pure helpers in
`src/lib` (time maths, redirects) are tested by `npm run test:unit`;
`npm test` runs both. `npm run test:demo` crawls every demo page on a running dev server. Run them after changing a migration or those helpers.

The database change history is the numbered files in `supabase/migrations/`
(0001 to 0036).

## Code map

```
src/
  proxy.ts                    session refresh on every request
  app/
    layout.tsx                root layout, fonts, site metadata
    (marketing)/              homepage and /privacy, with its own layout (Hanken font)
      _components/            Hero, HeroFilm, BoardSection, Features, Footer, …
    (app)/[groupSlug]/        the signed-in app: layout + AppShell (nav), one folder per page
    login/  join/  groups/  pending/  auth/callback/
    platform-admin/           the platform owner's page (404 for everyone else), see docs/platform-admin.md
    accept-terms/  (marketing)/terms  the one-time acceptance screen and the terms page (only where the legal switch is on)
  lib/
    supabase/                 server, browser and proxy Supabase clients
    groups.ts                 getGroupBySlug (select list built from STATUS_FIELDS)
    aircraft-status.ts        the due-date fields and their overdue/due-soon logic
    datetime.ts               all UK-time handling (see below)
    flight-times.ts           flight/block time and decimal-hour maths (also used live in the form), month helpers
    flight-log-pdf.ts         the monthly PDF, drawn like the paper log (self-contained, takes ready-made text)
    notifications.ts          the events a member can be emailed about, with the defaults (shared with the tests)
    notify/                   the notification emails: wording (email.ts), the send loop (send-core.ts), Resend and the queue (send.ts), send-after-the-reply (flush.ts)
    costs.ts                  money formatting and parsing, and the statement calculation (the database's twin, used by the demo and tested against it)
    flight-totals.ts          running airframe totals and hours to check, used by the PDF (pure, tested)
    platform-admin/           the platform admin page's pure helpers: group list and summary, plan form, the access guard (see docs/platform-admin.md)
    legal.ts, legal-server.ts   terms and privacy versions, the LEGAL_DOCS_LIVE switch, who must accept (see docs/systems-and-accounts.md)
    export/                   the group data export: CSV, the file builders, paging (pure, tested)
    entitlements/             may this group write right now? plan definitions, the pure rules, the database answer, `assertCanWrite` (off while billing is not enforced; see docs/entitlements.md)
    demo/                     the demo group: invented data, stand-in database client, the visitor's cookie (see "The demo")
    member-colors.ts          the colour palette for members
    booking-durations.ts, slugify.ts
public/video/                 the hero film and its poster (fingerprinted file names)
scripts/encode-hero-video.sh  turns raw footage into the hero film
supabase/migrations/          the database history, run by hand
design/                       homepage design reference (film.mov is not tracked)
docs/                         this documentation and the product brief
```

## Rules worth knowing before you change things

These each cost a debugging round once.

1. **UK time.** Servers run in UTC. Never build a date from user-typed times
   with `new Date(string)`. Use `londonWallTimeToUtc`, and step through days
   with `addLondonCalendarDays` (a fixed 24 hours goes wrong on the days the
   clocks change). All helpers are in `src/lib/datetime.ts`.
2. **RLS pitfalls.**
   - A subquery against an RLS-protected table inside a policy is itself
     filtered by RLS, which silently gives wrong answers (one was a real
     security hole). Use a `SECURITY DEFINER` function instead.
   - `insert … returning` (supabase-js `.select()` after `.insert()`) must also
     pass the SELECT policy. When the user can't see the row yet, generate the
     id in code and skip `.select()`.
   - If a write mysteriously changes zero rows, move it into a
     `SECURITY DEFINER` function rather than debugging for hours.
3. **1000-row limit.** Supabase returns at most 1000 rows per response and
   does not warn. Reads that need everything must page (see
   `reports/distribution.ts`).
4. **Adding a due date to the Aircraft page:** equipment items (life raft, first
   aid kit, ...) are rows in `aircraft_items` that group admins edit themselves,
   so nothing needs building for those. The few fixed fields (annual, insurance,
   next check, hours to the next check) are entries in `STATUS_FIELDS` plus a
   column on `groups`; **run that migration before pushing the code**, because
   every group page selects those columns and would otherwise fail to load.
5. **Names.** The feature is "Tech log" everywhere you can see it. The table,
   the table is still called `squawks`. That is
   deliberate; renaming them would need a migration and gains nothing.
6. **SVG `<title>`** in React 19 must be one string (use a template literal).
7. **Charts** are server-rendered SVG with no chart library.

## Environments and configuration

A handful of settings drive the app. They are read from environment variables,
and no secrets are committed to Git.

| Variable | Meaning | Where it's set |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Address of the Supabase project | `.env.local` (your Mac) and Vercel |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase's public "publishable" key. Safe to expose; RLS protects the data | `.env.local` and Vercel |
| `TEST_DATABASE_URL` | Connection string of the TEST project, for `npm run db:migrate` only | `.env.local` only |
| `SITE_URL` | The site's own address, used in sign-up email links and notification emails | `.env.local` and Vercel (Production and Preview) |
| `RESEND_API_KEY` | A Resend key that may only send, for the notification emails | Vercel only (not on your Mac) |
| `NOTIFY_TOKEN` | The long random secret the server uses to claim queued emails; its hash is in `notification_worker` | Vercel only |
| `CRON_SECRET` | Lets Vercel's daily job call `/api/cron/notify` | Vercel only |
| `NOTIFY_FROM` | Optional sender, default `Blocktime <notifications@mail.blocktime.group>` | Vercel only |

`.env.local.example` shows the shape without values.

There are **two Supabase projects**: the live one (set in Vercel) and a test
one (set in `.env.local` on your Mac, which also has `TEST_DATABASE_URL` for
`npm run db:migrate`). The test project holds only made-up data. The live
values are kept in `.env.live` for the rare case they are needed locally. See
the runbook, "The test database".

## Feedback

A **Feedback** button sits under the last item of the side menu (and in the phone's
menu drawer). It opens a small panel: choose "Something's wrong", "I have an idea" or
"Something else", write, send. The server action (`feedback-actions.ts`) first saves
the message with `submit_feedback()` (members only, at most 5 an hour each, so nobody
can flood the inbox), then emails it to **hello@blocktime.group** through Resend
(`src/lib/feedback-email.ts` builds the email: the message first, then who, group,
page, device, time), with the member's own address as the **reply-to**, so replying
to the email answers them. If the email cannot be sent, the member is told to write to
hello@ and the saved copy remains. In the demo nothing is saved or sent.

## File storage (documents and receipts)

Files live in **Supabase Storage**, in a private bucket called `documents`
(migration 0023): 10 MB per file, only photos (JPEG, PNG, WebP, HEIC), PDF, Word,
Excel, plain text and CSV. A file's name is `<group id>/<random id>.<ext>`, so the
first folder says which group it belongs to, and the storage rules use that:

- members of the group may **read** (list and make signed links) and **upload**
  into their group's folder, one level deep, while the group has room (200 MB per
  group, counted over everything in its folder); nobody can overwrite or rename a
  file (there is no update rule);
- the member who uploaded a file, or an admin of the group, may **delete** it.

The browser uploads **straight to the store** with the member's own session (the
server could not take a big file through Vercel's request limit), after shrinking a
photo to at most 2400 pixels (`src/lib/upload-document.ts`). It then calls
`add_document()`. Downloads go through `/<group>/documents/<id>/file`, which makes a
five-minute signed link, so the file itself never passes through our server.
Expense receipts are uploaded the same way when chosen on the Add expense form and
registered by the server when the expense is added; if the expense is refused the
receipt is removed again. A file uploaded but never registered (a closed tab) stays
in the store and counts toward the group's space; it is not shown anywhere.

The storage rules are not in the database backup. Migration 0023 can be run again
safely (it replaces the bucket settings and the rules), and the nightly backup also
copies the files themselves (see "Backups").

### Opening files in the installed phone app

The app on a phone's home screen has no browser bar and no back button, so a PDF or
photo that simply opens would take over the screen with no way back. Two things
prevent that (`src/lib/open-file.ts`, `src/components/FileLink.tsx`,
`src/lib/file-links.ts`):

- **Generated PDFs** (statements, the monthly flight log): in the installed app the
  file is fetched and handed to the phone's share sheet (Save to Files, Print, Mail,
  WhatsApp...), a popup that returns to the app. In a normal browser these are plain
  links. If the phone only allows the share sheet right after a tap, the button turns
  into "Tap to save or share" and a second tap opens it.
- **Uploaded documents and receipts:** the page links straight to the file store's own
  address (a signed link made when the page is built, valid for an hour), not through
  our address. A link to another address opens in the phone's in-app browser with a
  Done button. The `/documents/<id>/file` route remains for downloads, the demo and
  anything that has no direct link.

## Two systems: test and live

There are two complete copies of the back end. The **live** one serves your
real members. The **test** one holds only made-up data and exists so that
changes can be tried, and broken, safely. The code is a single codebase; which
database it talks to depends only on its environment variables (the test
project in `.env.local` on your Mac, the live project in Vercel).

```
 TEST SIDE (safe to break)
 ┌──────────────────┐  works against   ┌───────────────────────────┐
 │  Your Mac        │ ───────────────► │ Supabase: blocktime-test  │
 │  dev site, tests │                  │ made-up data only         │
 └────────┬─────────┘                  └───────────────────────────┘
          │ git push                                ▲
          ▼                                         │ restore drill (by hand,
 ┌──────────────────┐  nightly job     ┌────────────┴──────────────┐  Actions)
 │  GitHub          │ ───────────────► │ Private backups repo      │
 │  code + jobs     │                  │ encrypted, 30 days +      │
 └────────┬─────────┘                  │ 12 months                 │
          │ deploy                     └────────────▲──────────────┘
          ▼                                         │ pg_dump, read only
 LIVE SIDE (real members and flights)               │
 ┌──────────────────┐  as the signed-in ┌───────────┴──────────────┐
 │  Vercel          │ ────────────────► │ Supabase: blocktime      │
 │  builds + hosts  │  user             │ real data                │
 └──────────────────┘                   └───────────▲──────────────┘
                                                    │ migrations, run by hand
                                        ┌───────────┴──────────────┐
                                        │ SQL editor               │
                                        └──────────────────────────┘
```

The two sides are joined in exactly two places, both deliberate and manual:
**running a migration's SQL on the live project** (in its SQL editor) and
**`git push`** (which makes Vercel deploy the code). Nothing else reaches live.
`npm run db:migrate` and `npm run db:reset-test` refuse to touch the live
project, and the restore drill refuses to restore into it.

### How a change reaches live

```
 TEST SIDE
 1. Write it          2. Automatic tests       3. Try on test
    code + migration     npm test, throwaway      npm run db:migrate, then use
                         in-memory database       the change on the local site
                                │
 LIVE SIDE (real data, so in this order)
 4. SQL on live       5. Push to GitHub        6. Check live
    run the migration    Vercel deploys in        confirm the new objects exist,
    by hand, FIRST       about a minute           crawl the public demo
```

1. **Write it.** The code, and, if the database changes, a numbered file in
   `supabase/migrations/`.
2. **Automatic tests.** `npm test` runs the unit tests and the database tests
   (about 1,400 checks) against a throwaway in-memory Postgres. When the backup
   tooling or a migration changes, GitHub also runs the backup self-test.
3. **Try it on test.** `npm run db:migrate` applies the migration to the test
   project, and the change is used on the local site. A broken migration shows
   up here, on made-up data.
4. **SQL on live.** The migration's SQL is run by hand in the live project's SQL
   editor. This comes **before** the push: the new code may expect something the
   database does not have yet.
5. **Push.** Vercel builds and deploys the code.
6. **Check live.** For example, ask the live API whether the new column,
   function or table exists, and run the demo crawl against
   `https://blocktime.group` (`BASE=… npm run test:demo`).

Because step 4 happens before step 5, every migration is written to work with
**both the old and the new code** (for example, a column is added before code
uses it, and old objects are only dropped in a later clean-up migration, as
0017 did for the fuel pot). That way the live site keeps working between the
two steps.

### What protects live, and what does not

- A bad change to the code: Vercel keeps the previous deploy, which can be
  restored in one click.
- A bad migration: it is tried on the test project first. If one still goes
  wrong on live, the latest nightly backup is the way back, and a restore has
  been practised (see "Backups").
- **Not covered:** step 4 is manual, so nothing stops a forgotten or wrong file
  (it is checked afterwards, as in step 6). The test project is built from the
  migrations rather than copied from live, so it shows whether a change is
  correct, not how it behaves with a year of real data (the restore drill can
  put a copy of live data there for a short while; empty it again afterwards).
  The test project sends no notification emails, so emails can only be tried
  live. And a Supabase free project pauses when unused, which would take the
  site down if it happened to the live one.

## Backups

A GitHub Actions job (`.github/workflows/backup.yml`, nightly) reads the live
database with `scripts/backup/backup.sh` (and, once the `BACKUP_S3_*` secrets exist, copies the stored files with `backup-files.sh` and checks the count and total size against the database) (`pg_dump` of the `public` schema, plus
the sign-in tables `auth.users` and `auth.identities`), restores it into a
throwaway Postgres inside the job with `scripts/backup/restore.sh`, and compares
the copy with the original using `scripts/backup/fingerprint.sh` (row counts and
checksums of columns, security policies, constraints, and who can run each
function or use each table). Only a verified backup is encrypted (AES-256,
`encrypt.sh`) and stored as a release in the private `blocktime-backups`
repository; `retention.mjs` keeps 30 daily and 12 monthly. The same scripts are
run against a pretend database built from the migrations by
`backup-selftest.yml`, which also checks that a deleted row, a wrong passphrase
and a non-empty target are all caught. Secrets: `BACKUP_DATABASE_URL`,
`BACKUP_PASSPHRASE`, `BACKUP_REPO_TOKEN`, `BACKUP_REPO` (Actions secrets).

## Email

| Direction | Path |
| --- | --- |
| App → member (sign-up confirmation, password reset) | Supabase Auth → Resend SMTP → `noreply@mail.blocktime.group` |
| Public → you | `hello@blocktime.group` → ImprovMX forwards → your personal inbox |
| You → public | Gmail "Send mail as" `hello@blocktime.group` → `smtp.resend.com`, using a separate sending-only key |

Group invitations are **not emailed**: an admin copies a link and sends it
themselves.

## Email notifications

How an email gets from an action to an inbox:

1. Someone books, cancels, posts in the chat or logs a flight. A database
   trigger writes one row per member who wants that event into
   `notification_outbox` (in the same step as the action itself).
2. The server action finishes and replies, then (using Next.js `after`) calls
   `flushNotifications()` (`src/lib/notify/send.ts`). It claims waiting rows
   from the database with the sender's secret, writes each email
   (`src/lib/notify/email.ts`; everything a member typed is escaped), sends it
   through Resend, and reports sent or failed.
3. A failed email stays queued and is tried again by the next action and by the
   daily job (`vercel.json` calls `/api/cron/notify`). It is tried at most five
   times and never after a day.

**Reminders** work the same way but start from a timer. Each evening
`/api/cron/reminders` calls `queue_reminders()` in the database (with the
sender's secret), which queues:

- a **booking reminder** to the person who made each booking that starts
  tomorrow (UK date, so the clocks changing cannot move it; not for bookings
  made in the last three hours, cancelled ones, or removed members);
- an **aircraft reminder** to every member who wants it, when a due date
  (annual, insurance, next check, and every item in the group's equipment list)
  reaches 30 days, 7 days or is overdue, or the hours to the next check reach
  10, 5 or the limit. Items that fall due the same day share one email.

`reminder_log` makes each reminder fire once; the aircraft entries include the
due date (or the check's hours limit), so a renewal or a completed check starts
a fresh countdown. Admins also have "Send due reminders now" on the
Notifications tab, which runs the same job for their group. Vercel's free plan
runs a daily job once a day at a fixed time, so the "evening before" is one time
for everyone, and the plan allows two daily jobs (the morning retry and the
evening reminders use both).

**Statement emails** start from an admin action. `close_cost_month()` (when the
"Email each member their statement" box is ticked, i.e. `p_notify` is true; it is false by default) queues one
`statement_ready` email per current member who wants it. Each queued row's
payload is that member's own part of the saved statement (their line, flights
and expenses, the rates, who closed the month): nothing of anyone else's. When
the server sends it, `src/lib/notify/statement-email.ts` prints the PDF from
that payload with the same code as the download (`statement-pdf-input.ts`,
`statement-pdf.ts`) and attaches it (base64, through Resend's `attachments`).
If the PDF cannot be made, the email still goes without it. Closing again after
a reopen says "updated". `preview_statement_email()` queues the same email to the
calling admin only (marked "Preview"), for any month they have a statement in, so
the real email and PDF can be checked before members get theirs. The queued payload holds financial figures, so it
follows the queue's usual clean-up (sent rows deleted after 30 days).

Why the sender needs a secret rather than a database master key: reading other
members' email addresses is something the app deliberately cannot do as a
normal user. The secret opens only the queue (claim and mark), so if it ever
leaked, the worst case is someone reading or suppressing queued emails, not
reaching the data. The demo never queues or sends anything.

Sending email needs Resend's web API: the free plan allows about 100 emails a
day and 3,000 a month (check your plan), shared with the sign-up emails.

## DNS (all records are managed in Vercel)

`blocktime.group` uses Vercel's nameservers (`ns1/ns2.vercel-dns.com`), so every
record is in one place: Vercel → Domains → blocktime.group.

| Purpose | Where in DNS |
| --- | --- |
| The website | Root and `www` (Vercel sets these; `www` redirects to the root) |
| Receiving `hello@` | MX and SPF records on the root, pointing at ImprovMX |
| Sending from `mail.blocktime.group` | Records Resend created for that subdomain |
| Sending as `hello@blocktime.group` | Records Resend created for the root domain (a DKIM key, plus MX/SPF on a `send` subdomain) |

Don't delete records you don't recognise. Each group above is needed for
something to keep working.

## The demo

The homepage's "Try the demo" button opens `/demo`: the **real app** (same
pages, same components) running on an invented group, "Demo Flying Group", with
made-up members, bookings, chat messages, flights and aircraft dates. No
sign-up, and **it never touches the database**, so it also works while
Supabase is paused or down, and cannot be filled with junk by bots.

How it works:

- **Switched on by the address alone.** `src/proxy.ts` sets an internal header
  for requests whose path starts with `/demo` (and removes any copy a visitor
  sends), then skips the database session. `createClient()` in
  `src/lib/supabase/server.ts` sees the header and returns a stand-in client
  instead of the real one. A real group's address can never run on demo data
  and vice versa. The web address `demo` (and the site's own page names) are
  reserved, so no real group can take them (`src/lib/slugify.ts`).
- **The stand-in client** (`src/lib/demo/engine.ts`) answers the questions the
  pages ask (filters, ordering, paging, the one join the app uses) from the
  invented data (`src/lib/demo/data.ts`), generated relative to today from a
  fixed seed, so it always looks current and identical. It asks the same
  database rules as the real one: overlapping bookings and flights are
  refused, flights are validated, totals and hours to the next check are
  recalculated, a voided flight stops counting.
- **A visitor's own changes** (a booking, a chat message, a logged flight, a
  void or cancellation) are kept in a small cookie (`bt_demo`, sent only to
  `/demo`, expires after a day, room for about ten changes) and laid over the
  fixed data. After that the demo says to choose "Reset demo". Settings and
  aircraft edits are not saved; they say so.
- **The visitor is "Alex", the demo's admin**, so every page is shown as an
  admin sees it. A banner says it is a demo and offers Reset demo and Create
  your group.

**Rule for future work:** the demo only understands the queries the app makes
today. If you add a page or a new kind of query, the demo stops with a clear
error instead of guessing. Run `npm run test:demo` (with `npm run dev` going):
it visits every demo page. New columns also need adding to
`TABLE_COLUMNS` and the data in `src/lib/demo/data.ts`; new write actions
either work in the demo (see `engine.ts`) or are blocked there the way
`settings/actions.ts` does.

## Not built yet

- Structured defects (open/resolved, rectification, engineer sign-off): defects are free text on a flight entry for now.
- On the PDF: the lower defects/rectification/engineer section of the paper sheet (not printed).
- Calendar subscription: it is read-only (bookings are made in the app); two-way sync and a choice between "everyone's bookings" and "mine only" are not built.
- Documents: no folders, search, renaming, or editing of a title after upload (delete and upload again); no previews or thumbnails in the list; a file uploaded but never registered is not cleaned up.
- Costs, chosen to keep on the list: **payment reminders** (an email to members who haven't paid a closed month, by hand or automatically after some days) and **bank details** on the statement and its email. Also: a visible history of voided payments, charging a pilot extra for something specific (landing fees by flight), pro-rata fixed shares for part months, carrying a late correction into the next month as an adjustment (today a closed month is reopened instead).
- A daily summary email instead of one email per event.
- **Pilot currency reminders** (rating, medical, licence, 90-day currency), chosen to keep on the list: needs each pilot's own dates stored.
- A limit on how many groups one person can create (today anyone signed in can create any number).
- Supabase's free plan pauses an unused project; a paid plan would remove that risk and add its own backups.
- Self-service account deletion (done by hand in Supabase today). Members can
  leave a group, but their login stays.
- Installable app: done as a plain "Add to Home Screen" web app (manifest, icons, no service worker). Not built, on purpose: offline use and push notifications (a service worker, stored device subscriptions and a sending service; on iPhone push only works for an installed app).
- Colour palette retune for red-green colour blindness (rose and lime are too
  close).
