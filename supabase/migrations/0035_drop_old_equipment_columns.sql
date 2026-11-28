-- Clean-up after 0028: the equipment due dates moved from three fixed columns on `groups` to the per-group list
-- `aircraft_items` (live since 2026-11-20, every group's dates carried over then). Nothing reads or writes the
-- old columns any more (the app, the reminder job, the export, the reset script and the demo were checked), so
-- they are dropped. Their last values are still in the backups.
--
-- Safe to run before or after pushing the matching code: the live code does not use these columns.

alter table public.groups
  drop column if exists life_raft_due,
  drop column if exists life_vests_due,
  drop column if exists fire_extinguisher_due;
