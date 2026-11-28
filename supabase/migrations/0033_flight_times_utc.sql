-- Flight times in UTC: when flying abroad a pilot can type the four times of an entry in UTC instead of UK local
-- time (the default). The app turns what was typed into the exact moments, as before, so block time, flight time,
-- the airframe total and the hours to the next check are worked out exactly as for any other entry: the same
-- flight gives the same hours whichever way its times were typed.
--
-- * `flight_entries.times_utc` remembers that an entry's times were typed in UTC, so the tech log and the monthly
--   PDF can show them as typed, marked "UTC". Every existing entry was typed in UK local time (false).
-- * `add_flight_entry()` (0011) takes it as a new, last, optional argument (false if left out, so the code from
--   before this migration keeps working unchanged). Nothing else in the function changes; the month an entry
--   counts in is still the UK date of brakes off.
--
-- Additive: run it BEFORE pushing the matching code.

alter table public.flight_entries
  add column times_utc boolean not null default false;

drop function public.add_flight_entry(uuid, text, text, text, uuid, text, numeric, numeric, numeric, timestamptz, timestamptz, timestamptz, timestamptz, text);

create function public.add_flight_entry(
  p_group_id uuid,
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
  v_id uuid := gen_random_uuid();
  v_from text := upper(btrim(coalesce(p_from, '')));
  v_to text := upper(btrim(coalesce(p_to, '')));
  v_defects text := nullif(btrim(coalesce(p_defects, '')), '');
  v_captain_name text;
begin
  if auth.uid() is null or not public.is_group_member(p_group_id) then
    return jsonb_build_object('result', 'not_allowed');
  end if;

  if v_from = '' or v_to = '' then
    return jsonb_build_object('result', 'place_required');
  end if;
  if char_length(v_from) > 40 or char_length(v_to) > 40 then
    return jsonb_build_object('result', 'place_too_long');
  end if;
  if p_category is null or p_category not in ('PV', 'TG', 'PT') then
    return jsonb_build_object('result', 'category_invalid');
  end if;

  -- The captain is a current member (name taken from their membership) or a
  -- named guest.
  if p_captain_id is not null then
    select coalesce(display_name, 'Member') into v_captain_name
    from public.group_members
    where group_id = p_group_id and user_id = p_captain_id and removed_at is null;
    if not found then
      return jsonb_build_object('result', 'captain_invalid');
    end if;
  else
    v_captain_name := btrim(coalesce(p_captain_name, ''));
    if v_captain_name = '' then
      return jsonb_build_object('result', 'captain_required');
    end if;
    if char_length(v_captain_name) > 60 then
      return jsonb_build_object('result', 'captain_invalid');
    end if;
  end if;

  if p_fuel_left is null or p_fuel_right is null
     or p_fuel_left < 0 or p_fuel_left > 100
     or p_fuel_right < 0 or p_fuel_right > 100 then
    return jsonb_build_object('result', 'fuel_invalid');
  end if;
  if p_oil is null or p_oil < 0 or p_oil > 20 then
    return jsonb_build_object('result', 'oil_invalid');
  end if;

  if p_brakes_off is null or p_airborne is null or p_landed is null or p_brakes_on is null
     or not (p_brakes_off <= p_airborne and p_airborne <= p_landed
             and p_landed <= p_brakes_on and p_brakes_on > p_brakes_off) then
    return jsonb_build_object('result', 'times_order');
  end if;
  if p_brakes_on - p_brakes_off > interval '16 hours' then
    return jsonb_build_object('result', 'too_long');
  end if;
  if p_brakes_off > now() + interval '2 hours' then
    return jsonb_build_object('result', 'in_future');
  end if;

  if v_defects is not null and char_length(v_defects) > 2000 then
    return jsonb_build_object('result', 'defects_too_long');
  end if;

  -- Serialise log changes within a group (and the totals that follow).
  perform 1 from public.groups where id = p_group_id for update;

  begin
    insert into public.flight_entries (
      id, group_id, flight_date, from_place, to_place, flight_category,
      captain_id, captain_name, fuel_left_usg, fuel_right_usg, oil_qt,
      brakes_off, airborne, landed, brakes_on, defects, created_by, times_utc
    ) values (
      v_id, p_group_id, (p_brakes_off at time zone 'Europe/London')::date,
      v_from, v_to, p_category,
      p_captain_id, v_captain_name, round(p_fuel_left, 1), round(p_fuel_right, 1), round(p_oil, 1),
      date_trunc('minute', p_brakes_off), date_trunc('minute', p_airborne),
      date_trunc('minute', p_landed), date_trunc('minute', p_brakes_on),
      v_defects, auth.uid(), coalesce(p_times_utc, false)
    );
  exception
    when exclusion_violation then
      return jsonb_build_object('result', 'overlap');
    when check_violation then
      return jsonb_build_object('result', 'times_order');
  end;

  perform public.recalc_airframe_hours(p_group_id);
  return jsonb_build_object('result', 'ok', 'id', v_id);
end;
$$;

revoke all on function public.add_flight_entry(uuid, text, text, text, uuid, text, numeric, numeric, numeric, timestamptz, timestamptz, timestamptz, timestamptz, text, boolean) from public, anon;
grant execute on function public.add_flight_entry(uuid, text, text, text, uuid, text, numeric, numeric, numeric, timestamptz, timestamptz, timestamptz, timestamptz, text, boolean) to authenticated;
