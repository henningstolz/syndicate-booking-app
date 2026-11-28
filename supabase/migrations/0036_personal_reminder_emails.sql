-- Email reminders for personal dates (Account, Reminders; migration 0031): like the aircraft reminders, each date
-- is reminded 30 days before, 7 days before, and once after it has passed (only if it passed in the last 30 days,
-- so a long-expired rating somebody keeps on the list does not start emailing). One email per person per day,
-- listing every item that reached a stage; each stage is sent once, and a new date starts a new countdown.
--
-- * `personal_reminder_settings`: one optional row per person with their switch, "Email me before these run
--   out". No row means on. A person reads and sets only their own (through `set_personal_reminder_emails`).
-- * `personal_reminder_log`: what was already sent (like reminder_log for the groups). Nobody reads it through
--   the app.
-- * `queue_personal_reminders(token, now)`: the evening job's new step, next to queue_reminders. The email goes to
--   the person's own address and links to their Reminders tab in their first group (the oldest membership they
--   still have); a person in no group gets none. The email cannot be confused with a group's: it is only about
--   their own dates, and no one else is told anything.
--
-- Additive: run it BEFORE pushing the matching code.

create table public.personal_reminder_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  emails boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.personal_reminder_settings enable row level security;

create policy "people can view their own reminder settings"
  on public.personal_reminder_settings for select
  using (user_id = auth.uid());

-- Switch the email reminders on or off for the caller.
create function public.set_personal_reminder_emails(p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return jsonb_build_object('result', 'not_allowed');
  end if;
  insert into public.personal_reminder_settings (user_id, emails, updated_at)
  values (auth.uid(), coalesce(p_enabled, true), now())
  on conflict (user_id) do update set emails = excluded.emails, updated_at = now();
  return jsonb_build_object('result', 'ok');
end;
$$;

revoke all on function public.set_personal_reminder_emails(boolean) from public, anon;
grant execute on function public.set_personal_reminder_emails(boolean) to authenticated;

create table public.personal_reminder_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);

alter table public.personal_reminder_log enable row level security;
revoke all on table public.personal_reminder_log from anon, authenticated;

-- The evening job's step for personal dates. p_now is only there so the tests can pretend it is another day.
create function public.queue_personal_reminders(p_token text, p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (p_now at time zone 'Europe/London')::date;
  v_emails integer := 0;
  u record;
  r record;
  v_group uuid;
  v_email text;
  v_items jsonb;
  v_days integer;
  v_stage text;
begin
  if not public.notification_worker_ok(p_token) then
    return jsonb_build_object('result', 'not_allowed');
  end if;

  -- Everyone with a date in a reminder window, who has not switched the emails off.
  for u in
    select distinct pr.user_id
    from public.personal_reminders pr
    left join public.personal_reminder_settings s on s.user_id = pr.user_id
    where pr.due_date is not null
      and pr.due_date - v_today between -30 and 30
      and coalesce(s.emails, true)
    order by pr.user_id
  loop
    -- Their first group (for the link and the email's heading) and their address; nobody to write to, no email.
    select m.group_id into v_group
    from public.group_members m
    where m.user_id = u.user_id and m.removed_at is null
    order by m.created_at, m.group_id
    limit 1;
    select au.email into v_email from auth.users au where au.id = u.user_id;
    if v_group is null or v_email is null or v_email = '' then
      continue;
    end if;

    v_items := '[]'::jsonb;
    for r in
      select pr.id, pr.label, pr.due_date, pr.expired_text
      from public.personal_reminders pr
      where pr.user_id = u.user_id
        and pr.due_date is not null
        and pr.due_date - v_today between -30 and 30
      order by pr.due_date, pr.position, pr.id
    loop
      v_days := r.due_date - v_today;
      v_stage := case
        when v_days < 0 then 'expired'
        when v_days <= 7 then '7'
        else '30'
      end;
      insert into public.personal_reminder_log (user_id, key)
      values (u.user_id, 'personal:' || r.id::text || ':' || r.due_date::text || ':' || v_stage)
      on conflict do nothing;
      if found then
        v_items := v_items || jsonb_build_object(
          'item', r.label, 'due', r.due_date, 'days', v_days, 'stage', v_stage, 'warning', r.expired_text
        );
      end if;
    end loop;

    if jsonb_array_length(v_items) > 0 then
      insert into public.notification_outbox (group_id, recipient_user_id, recipient_email, event, payload)
      values (v_group, u.user_id, v_email, 'personal_reminder', jsonb_build_object('items', v_items));
      v_emails := v_emails + 1;
    end if;
  end loop;

  return jsonb_build_object('result', 'ok', 'personal_reminders', v_emails);
end;
$$;

revoke all on function public.queue_personal_reminders(text, timestamptz) from public, anon, authenticated;
grant execute on function public.queue_personal_reminders(text, timestamptz) to anon, authenticated;
