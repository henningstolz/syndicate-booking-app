# Database setup

Migrations live in `migrations/` as plain SQL. On the **live** project, run
them by hand in the Supabase dashboard: **SQL Editor → New query**, paste a
file's contents, run it — in order, once each. On the **test** project,
`npm run db:migrate` applies them all (and only the new ones next time); try
every migration there first. See `docs/systems-and-accounts.md`.

1. `0001_init_schema.sql` — tables, indexes, and row-level security
2. `0002_seed_group.sql` — the real G-BBFD group row
3. `0003_add_member_display_name.sql` — adds `group_members.display_name`
   (run once; if you added yourself before this existed, also run:
   `update public.group_members set display_name = 'Henning' where display_name is null;`)
4. `0004_add_squawks.sql` — the shared group chat (`squawks` table; first called the message board)
5. `0005_add_aircraft_status.sql` — renewal/check status fields on `groups`,
   editable by admins (the Aircraft page)
6. `0006_group_creation_and_invites.sql` — anyone can create a group and
   becomes its founding admin; admins can invite others via a shareable
   `/join/<id>` link (the `invites` table + `get_invite_info` RPC)
7. `0007_fix_invite_and_claim_rls.sql` — fixes two RLS policies from 0006
   that had raw subqueries subject to their own table's RLS (a joining
   non-member couldn't see the invite they were trying to use; separately,
   a real security gap where any user with no group could self-claim admin
   of an *existing* group, not just a brand-new one)
8. `0008_mark_invite_used_function.sql` — replaces the raw UPDATE + RLS
   policy for marking an invite used (which reliably matched zero rows for
   reasons that resisted diagnosis) with a `mark_invite_used()` SECURITY
   DEFINER function, the same fix pattern as 0007
9. `0009_add_equipment_due_dates.sql` — life raft, life vests and fire
   extinguisher due dates on `groups` (the Aircraft page). Superseded by
   `aircraft_items` in 0028: the equipment list is now customisable per group
10. `0010_member_management.sql` — group and user management: members can
    be *removed* without losing history (`group_members.removed_at`), roles
    can be changed, anyone can leave, and a group can never end up without an
    admin (all enforced in SECURITY DEFINER functions). Invites gain a name
    label, a 14-day expiry and can be cancelled; joining through an invite is
    now one atomic `accept_invite()` call. Backwards compatible: run it
    *before* pushing the matching code. Tested by `npm run test:db`.

11. `0011_flight_log.sql` — the digital flight log: `flight_entries` (one row per
    flight; block/flight time and decimal hours are calculated by the database
    itself), airframe total hours and the next-check limit on `groups`, and
    functions to add an entry, void one (admin) and set the airframe hours
    (admin). Entries are never edited or deleted. Backwards compatible: run it
    *before* pushing the matching code, because every group page now selects
    the new `groups` columns.

12. `0012_flight_check_limit_snapshot.sql` — each flight entry remembers the check
    limit ("next check at N hours") that applied when it was logged
    (`check_limit_hours`, filled by a trigger), so "hours to check" stays right
    for old entries and old PDFs after a check resets the limit. Existing
    entries get the current limit. Backwards compatible: run it *before*
    pushing the matching code.

13. `0013_email_notifications.sql` — email notifications: members' choices
    (`notification_preferences`), a queue of emails to send (`notification_outbox`),
    triggers that queue an email when a booking is made or cancelled, a chat
    message is posted or a flight is logged, and the functions the server uses
    to claim and report on queued emails with a secret whose hash lives in
    `notification_worker`. Removing a member or leaving a group no longer emails
    once per cancelled booking. Backwards compatible: run it *before* pushing
    the matching code. After it, the secret must be added (see
    docs/systems-and-accounts.md, "Set up email notifications").

14. `0014_reminders.sql` — reminders sent by a timer: a booking reminder the
    evening before, and aircraft reminders for due dates (30 days, 7 days,
    overdue) and for the hours to the next check (10, 5, limit reached). Two
    more events members can switch (`booking_reminder`, `aircraft_reminder`),
    a `reminder_log` so each reminder is sent once, and `queue_reminders()`,
    which the daily job calls with the sender's secret. Backwards compatible:
    run it *before* pushing the matching code.

15. `0015_costs.sql` — hours and costs: `cost_rates` (the fixed monthly share and
    the hourly rate, each valid from a month, with history), `cost_items` (fuel
    and other shared costs, voided never edited), and `cost_statement()`, which
    works out a month for the caller (an admin sees everyone, a member sees
    only themselves). Backwards compatible: run it *before* pushing the
    matching code.

16. `0016_cost_rates_per_member_and_expenses.sql` — costs, second version: no
    shared fuel pot any more. `cost_rates` can hold a member's own rates (a
    `user_id`; an empty part follows the group's), `cost_expenses` holds what a
    member paid for the group (credited on their statement, voided never
    edited), and `cost_statement()` is replaced. Backwards compatible: the old
    `cost_items` table and functions stay until a later clean-up, and the
    statement still returns a `fuel_pence` of 0. Run it *before* pushing the
    matching code.

17. `0017_cleanup_old_join_policy_and_fuel_pot.sql` — removes what nothing uses
    any more: the old direct-insert "join via an open invite" policy (it never
    checked which invite the person held, so anyone who knew a group's id could
    join while an invite was open — a real gap, closed here), `has_valid_invite`,
    `mark_invite_used`, the pooled-fuel table `cost_items` with its functions,
    and the constant `fuel_pence` keys in `cost_statement()`. Backwards
    compatible. Try it on the test project first, then run it on the live one.

18. `0018_close_cost_months.sql` — closing a month: `cost_month_closures` (the
    statement saved as it stood, who/when/note, reopen history), `close_cost_month()`
    and `reopen_cost_month()` (admin), and `cost_statement()` now answers from the
    saved figures for a closed month (the live calculation moves to the internal
    `cost_statement_live()`) and adds `closed`, `can_close` and `drift`. Expenses
    can no longer be added to or voided in a closed month. Backwards compatible
    (the live page ignores the new fields). Try it on the test project first.

19. `0019_email_statements.sql` — emailed statements: the `statement_ready` email
    (on by default; members switch it in Settings), `close_cost_month()` gains an
    optional `p_notify` (default false) that queues one email per current member who
    wants it, each carrying only that member's own part of the saved statement, and
    the helper `cost_statement_member_view()` that picks a member's part (also used
    by `cost_statement()`), and `preview_statement_email()`, which queues the same
    email to the calling admin only so it can be checked first. Backwards compatible: the old three-argument call still
    works. Try it on the test project first.

20. `0020_cost_payments.sql` — payment tracking: `cost_payments` (amount, date, note;
    voided with a reason, never edited), `record_cost_payment()` (admin, closed
    months only) and `void_cost_payment()`, and `cost_statement()` now also returns
    every member's `paid_pence` / `balance_pence` and the month's `payments` (the
    previous version moves to the internal `cost_statement_base()`). Backwards
    compatible. Try it on the test project first.

21. `0021_calendar_feeds.sql` — calendar subscription: `calendar_feeds` (a private
    link per member and group; a member reads only their own), `create_calendar_feed()`
    / `revoke_calendar_feed()`, and `calendar_feed(token)`, the one thing the public
    feed address calls (callable without login; answers only for an active link of
    a current member). Backwards compatible: nothing live uses it yet. Try it on
    the test project first.

22. `0022_documents.sql` — documents and receipts (database side): `documents`
    (title, category, who, size and type taken from the file store), `add_document()`
    and `delete_document()`, the helpers the storage rules use, a `document_id` on
    expenses (`add_cost_expense()` takes an optional receipt; the old five-argument
    call still works) and `cost_statement_live()` returning each expense's receipt.
    Run it before 0023 and before pushing the code.
23. `0023_documents_storage.sql` — the file store: the private `documents` bucket
    (10 MB, photos/PDF/Office/text only) and the rules on who may read, upload and
    delete. Safe to run again; run it again after restoring into a fresh project.

24. `0024_feedback.sql` — feedback from members: `feedback` (nobody reads it through
    the app), `submit_feedback()` (members only, 5 an hour each) and
    `mark_feedback_emailed()`. Nothing live uses it yet.

25. `0025_platform_foundations.sql` — beta readiness, phase A. Database only; nothing in
    the app reads it yet and billing is not enforced. `group_plans` (one row per group:
    plan, billing status, cohort, trial and paid-until dates, discount; group admins can
    read their own, nobody writes it from the app), `plan_events` (append-only history of
    every change, no foreign keys), `platform_settings` (five switches, enforcement off),
    `platform_admins` (added by hand in the SQL editor) and `terms_acceptances`. The
    `admin_*` functions need a platform admin signed in with a second factor (aal2). A
    trigger gives every new group its plan row, and the migration backfills the existing
    groups (founding, `founding-2026`). Tested by `supabase/tests/platform.test.mjs`.

26. `0026_group_entitlement_inputs.sql` — beta readiness, phase B. One function,
    `get_group_entitlement_inputs(group_id)`, that any current member may call: the group's
    plan, billing status, trial end, paid-until and price lock, plus the platform settings.
    The app's entitlement check (`src/lib/entitlements`, `docs/entitlements.md`) uses it;
    billing is not enforced yet. Tested by `supabase/tests/entitlements.test.mjs`.

27. `0027_group_exports.sql` — beta readiness, phase D. `export_log` (who exported which group's
    data, when) and `log_group_export(group_id)`, which lets a current admin of the group start an
    export, at most 5 an hour, and writes the log entry. The export itself is built by the app from what
    the admin may already read (`src/lib/export`). Tested by `supabase/tests/exports.test.mjs`, which
    also proves a group with data in every table can be deleted.

28. `0028_aircraft_items.sql` — the Aircraft page's equipment list is now customisable per group.
    `aircraft_items` (name and due date; members read, admins add, rename, change and delete; at most
    30 per group) replaces the fixed `life_raft_due`, `life_vests_due` and `fire_extinguisher_due`
    columns (dropped in 0035). Every group, existing and
    new (a trigger), gets Life raft, Life vests, Fire extinguisher and First aid kit; existing dates and
    already-sent reminders are carried over. `queue_reminders()` now reads the items. **Run it before
    pushing the matching code.** Tested by `supabase/tests/aircraft-items.test.mjs`.

29. `0029_cost_billing_basis.sql` — a group can bill the hourly charge by block time (the default, as
    always) or by flight time, from a chosen month. `cost_billing_basis` (members read, admins choose
    through `set_cost_billing_basis()`; like the rates, a choice applies from its month onwards) and
    `cost_statement_live()` picks `block_deci` or `flight_deci` by the basis in force and reports it as
    `billing_basis`, so a closed month's saved statement records it too. Additive: run it before pushing
    the code. Tested by `supabase/tests/billing-basis.test.mjs` and the random-month comparison in
    `costs.test.mjs`, which covers both bases.

30. `0030_calendar_feed_scopes.sql` — two kinds of calendar link: `all` (the whole group's bookings, as
    before) and `mine` (only the member's own). `calendar_feeds.scope`; `create_calendar_feed()` and
    `revoke_calendar_feed()` take the kind (default `all`, so the code from before still works); one active
    link per member, group and kind; `calendar_feed(token)` returns only the member's own bookings for a
    `mine` link. Existing links become `all` links with the same address. Additive: run it before pushing
    the code. Tested by `supabase/tests/calendar-scopes.test.mjs`.

31. `0031_personal_reminders.sql` — personal reminders under Account, Reminders: `personal_reminders` (a
    name and an optional date each, per PERSON; only the owner reads or changes their rows; at most 30), and
    `ensure_personal_reminders()` which creates the starter items Medical, SEP/MEP Rating and IR/IMC Rating
    once (`personal_reminder_seed` remembers it). Additive: run it before pushing the code. Tested by
    `supabase/tests/personal-reminders.test.mjs`.

32. `0032_aircraft_downtime.sql` — aircraft downtime. `aircraft_downtime` (members read; admins add and remove
    through `create_aircraft_downtime()` / `remove_aircraft_downtime()`); a rule on `bookings` refuses a new
    booking that overlaps a period; adding a period reports the overlapping bookings first and, once confirmed
    with the same list, cancels them and queues one `booking_unavailable` email per affected member (not
    switchable off; the group is not emailed per booking); `calendar_feed()` lists the periods for a
    whole-group link. Changes how a booking is accepted: run it before pushing the code. Tested by
    `supabase/tests/aircraft-downtime.test.mjs`.

33. `0033_flight_times_utc.sql` — flight times typed in UTC (flights abroad). `flight_entries.times_utc` remembers
    that an entry's times were typed in UTC so the tech log and the monthly PDF show them as typed;
    `add_flight_entry()` takes it as a new last, optional argument (false if left out). The durations, the
    airframe total and the hours to the next check are worked out from the exact moments as before, so the same
    flight gives the same hours whichever way it was typed. Additive: run it before pushing the code. Tested by
    `supabase/tests/flight-utc.test.mjs`.

34. `0034_correct_flight_entry.sql` — correcting a tech log entry without editing it in place:
    `correct_flight_entry()` voids the entry ("Corrected") and saves the corrected one, linked to it by
    `flight_entries.corrects_id`, in one step (all or nothing; the same checks as a new entry). Allowed for admins
    and for whoever logged or captained the entry or an earlier version. The corrected entry keeps the check limit
    of the first logging; a correction emails no "flight logged" (a new or changed defect is still emailed).
    Additive: run it before pushing the code. Tested by `supabase/tests/flight-correct.test.mjs`.

35. `0035_drop_old_equipment_columns.sql` — clean-up: drops `groups.life_raft_due`, `life_vests_due` and
    `fire_extinguisher_due`, replaced by `aircraft_items` in 0028 and no longer read or written anywhere. Safe in
    either order with the code.

36. `0036_personal_reminder_emails.sql` — email reminders for personal dates: `queue_personal_reminders()` (the
    evening job's step next to `queue_reminders`) queues one `personal_reminder` email per person per day for
    dates 30 and 7 days away or passed within the last 30 days, each stage once (`personal_reminder_log`), to the
    person's own address, linked to their first group; `personal_reminder_settings` holds each person's switch
    (no row = on) set by `set_personal_reminder_emails()`. Additive: run it before pushing the code. Tested by
    `supabase/tests/personal-reminder-emails.test.mjs`.

## Adding members to a group

Two ways now:

- **The app itself**: any signed-up user with no group can create one at
  `/groups/new` (becomes its admin), and admins can create invite links,
  change roles and remove members from a group's **Settings** page — no SQL
  needed for any of it.
- **Manually, via SQL** (still useful for one-off fixes): swap in the real
  UID and name (find the UID at Dashboard → **Authentication → Users**):

   ```sql
   insert into public.group_members (group_id, user_id, role, display_name)
   select id, '<their-user-uid>', 'member', '<their-name>'
   from public.groups
   where slug = 'g-bbfd';
   ```

## Confirmation emails

Emails are sent through Resend (custom SMTP, sender
`noreply@mail.blocktime.group`, configured in Supabase under Authentication,
then SMTP Settings). The email templates could now be edited, but we still use
the **default, unmodified** "Confirm signup" email. It links through Supabase's
own verify endpoint, which
then redirects to the `emailRedirectTo` URL we pass at sign-up
(`/auth/callback`) with a `?code=` parameter.
[`src/app/auth/callback/route.ts`](../src/app/auth/callback/route.ts)
exchanges that code for a session and sets the cookies.

One thing worth checking if confirmation links don't work: Dashboard →
**Authentication → URL Configuration → Redirect URLs** needs to include
`http://localhost:3000/**` (and later, the production URL) — Supabase
rejects `emailRedirectTo` values that aren't on this allow-list.
