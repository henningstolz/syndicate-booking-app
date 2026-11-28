-- Correcting a tech log entry. An entry is still never changed in place (like paper, and because the airframe
-- total, the hours to the next check and the cost statements are built on it): a correction VOIDS the entry with
-- the reason "Corrected" and saves the corrected one in the same step, linked to it. Totals and costs follow, the
-- original stays in the log (struck through on the PDF), and the app shows it folded away under the new entry.
--
-- * `flight_entries.corrects_id`: the entry this one corrects (each entry can be corrected once; a correction can
--   itself be corrected later, giving a chain).
-- * `correct_flight_entry(entry, ...the same inputs as add_flight_entry...)`: allowed for the group's admins, and
--   for the member who logged the entry or was its captain (or logged / captained any earlier version of it). The
--   new entry goes through exactly the same checks as a new one; if any fails, nothing changes (the original is
--   not voided). The corrected entry keeps the check limit that applied when the flight was first logged.
-- * No "flight logged" email for a correction (the group heard about the flight already). A defect that is new or
--   changed in the correction is still emailed as usual.
--
-- Additive: run it BEFORE pushing the matching code.

alter table public.flight_entries
  add column corrects_id uuid references public.flight_entries (id);

-- An entry is corrected at most once.
create unique index flight_entries_corrects_once
  on public.flight_entries (corrects_id) where corrects_id is not null;

-- ------------------------------------------------------------------ the emails (0013), aware of corrections
create or replace function public.notify_flight_logged()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
  v_defect_recipients uuid[] := '{}';
  -- '' for a new entry; 'same_defects' or 'new_defects' while correct_flight_entry saves a correction.
  v_correction text := coalesce(current_setting('blocktime.flight_correction', true), '');
begin
  if v_correction = 'same_defects' then
    return null;
  end if;
  begin
    v_payload := jsonb_build_object(
      'captain', new.captain_name,
      'logged_by', case
        when new.created_by is distinct from new.captain_id
          then public.notification_member_name(new.group_id, new.created_by)
        else null
      end,
      'from', new.from_place,
      'to', new.to_place,
      'category', new.flight_category,
      'brakes_off', new.brakes_off,
      'flight_minutes', new.flight_minutes,
      'flight_deci', new.flight_deci,
      'defects', new.defects
    );
    if new.defects is not null then
      v_defect_recipients := public.enqueue_notification(
        new.group_id, 'defect_reported', new.created_by, v_payload
      );
    end if;
    if v_correction = '' then
      perform public.enqueue_notification(
        new.group_id, 'flight_logged', new.created_by, v_payload, v_defect_recipients
      );
    end if;
  exception when others then
    raise warning 'notification not queued: %', sqlerrm;
  end;
  return null;
end;
$$;

-- ----------------------------------------------------------------------------- correcting an entry
create function public.correct_flight_entry(
  p_entry_id uuid,
  p_from text,
  p_to text,
  p_category text,
  p_captain_id uuid,
  p_captain_name text,
  p_fuel_left numeric,
  p_fuel_right numeric,
  p_oil numeric,
  p_brakes_off timestamptz,
  p_airborne timestamptz,
  p_landed timestamptz,
  p_brakes_on timestamptz,
  p_defects text,
  p_times_utc boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_old public.flight_entries%rowtype;
  v_new_defects text := nullif(btrim(coalesce(p_defects, '')), '');
  v_result jsonb;
  v_new uuid;
begin
  select * into v_old from public.flight_entries where id = p_entry_id;
  if not found then
    return jsonb_build_object('result', 'not_found');
  end if;
  if v_me is null or not public.is_group_member(v_old.group_id) then
    return jsonb_build_object('result', 'not_allowed');
  end if;
  -- Admins, or whoever logged or captained this entry or any earlier version of it.
  if not public.is_group_admin(v_old.group_id) and not exists (
    with recursive chain as (
      select f.id, f.corrects_id, f.created_by, f.captain_id from public.flight_entries f where f.id = p_entry_id
      union all
      select f.id, f.corrects_id, f.created_by, f.captain_id
      from public.flight_entries f join chain c on f.id = c.corrects_id
    )
    select 1 from chain where chain.created_by = v_me or chain.captain_id = v_me
  ) then
    return jsonb_build_object('result', 'not_allowed');
  end if;
  if v_old.voided_at is not null then
    return jsonb_build_object('result', 'already_voided');
  end if;

  -- No "flight logged" email for a correction; a new or changed defect is still emailed.
  perform set_config(
    'blocktime.flight_correction',
    case when v_new_defects is not null and v_new_defects is distinct from v_old.defects then 'new_defects' else 'same_defects' end,
    true
  );

  -- All or nothing: if the corrected entry is refused, the original is not voided either.
  begin
    perform 1 from public.groups where id = v_old.group_id for update;

    update public.flight_entries
    set voided_at = now(), voided_by = v_me, void_reason = 'Corrected'
    where id = p_entry_id and voided_at is null;
    if not found then
      v_result := jsonb_build_object('result', 'already_voided');
      raise exception using errcode = 'P0001', message = 'correction_failed';
    end if;

    v_result := public.add_flight_entry(
      v_old.group_id, p_from, p_to, p_category, p_captain_id, p_captain_name,
      p_fuel_left, p_fuel_right, p_oil, p_brakes_off, p_airborne, p_landed, p_brakes_on, p_defects, p_times_utc
    );
    if v_result->>'result' is distinct from 'ok' then
      raise exception using errcode = 'P0001', message = 'correction_failed';
    end if;
    v_new := (v_result->>'id')::uuid;

    -- Linked to the original, and keeping the check limit that applied when the flight was first logged.
    update public.flight_entries
    set corrects_id = p_entry_id, check_limit_hours = v_old.check_limit_hours
    where id = v_new;

    perform public.recalc_airframe_hours(v_old.group_id);
  exception when sqlstate 'P0001' then
    perform set_config('blocktime.flight_correction', '', true);
    return v_result;
  end;

  perform set_config('blocktime.flight_correction', '', true);
  return jsonb_build_object('result', 'ok', 'id', v_new);
end;
$$;

revoke all on function public.correct_flight_entry(uuid, text, text, text, uuid, text, numeric, numeric, numeric, timestamptz, timestamptz, timestamptz, timestamptz, text, boolean) from public, anon;
grant execute on function public.correct_flight_entry(uuid, text, text, text, uuid, text, numeric, numeric, numeric, timestamptz, timestamptz, timestamptz, timestamptz, text, boolean) to authenticated;
