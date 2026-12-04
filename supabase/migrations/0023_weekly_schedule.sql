-- Weekly roster: who is scheduled each weekday. One row per weekday (0 = Sunday).
-- Not sandbox-specific. Admins edit it. Everyone signed in can read names through
-- weekly_roster(), because people-row policies do not show coworkers' names.
-- Initial days: Peter Mon/Tue/Sat/Sun, Imran Wed/Thu/Fri.
-- Lookup is by name or email. A missing person leaves those days empty.
-- Re-running fills only days that are still empty, so a later edit is kept.
-- Imran is often added after this file. The sample seed calls the same fill.

create table if not exists public.weekly_assignments (
  weekday smallint primary key check (weekday between 0 and 6),
  person_id uuid references public.people (id) on delete set null,
  updated_at timestamptz not null default now()
);

create index if not exists weekly_assignments_person_idx
  on public.weekly_assignments (person_id);

comment on table public.weekly_assignments is
  'Repeating weekly roster. weekday 0 is Sunday. Null person_id means nobody is assigned.';

create or replace function private.touch_weekly_assignment()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists weekly_assignments_touch on public.weekly_assignments;
create trigger weekly_assignments_touch
  before update on public.weekly_assignments
  for each row execute function private.touch_weekly_assignment();

revoke all on function private.touch_weekly_assignment() from public, anon, authenticated;

alter table public.weekly_assignments enable row level security;
alter table public.weekly_assignments force row level security;

drop policy if exists weekly_assignments_select on public.weekly_assignments;
create policy weekly_assignments_select on public.weekly_assignments
  for select to authenticated
  using ((select private.is_active()));

drop policy if exists weekly_assignments_admin on public.weekly_assignments;
create policy weekly_assignments_admin on public.weekly_assignments
  for all to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

grant select, insert, update, delete on public.weekly_assignments to authenticated;

create or replace function public.weekly_roster()
returns table (weekday smallint, person_id uuid, goes_by text)
language sql
stable
security definer
set search_path = public
as $$
  select d.weekday, w.person_id, p.goes_by
  from (values (0::smallint), (1), (2), (3), (4), (5), (6)) as d(weekday)
  left join public.weekly_assignments w on w.weekday = d.weekday
  left join public.people p on p.id = w.person_id
  where private.is_active()
  order by case when d.weekday = 0 then 7 else d.weekday end;
$$;

revoke all on function public.weekly_roster() from public, anon;
grant execute on function public.weekly_roster() to authenticated;

insert into public.weekly_assignments (weekday)
select g::smallint
from generate_series(0, 6) as g
on conflict (weekday) do nothing;

create or replace function private.fill_weekly_roster()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_peter uuid;
  v_imran uuid;
  v_count integer;
begin
  select count(*) into v_count
  from public.people
  where active
    and (
      lower(btrim(goes_by)) = 'peter'
      or lower(btrim(full_name)) = 'peter'
      or lower(full_name) like 'peter %'
    );
  if v_count = 1 then
    select id into v_peter
    from public.people
    where active
      and (
        lower(btrim(goes_by)) = 'peter'
        or lower(btrim(full_name)) = 'peter'
        or lower(full_name) like 'peter %'
      );
    update public.weekly_assignments
    set person_id = v_peter
    where weekday in (1, 2, 6, 0)
      and person_id is null;
  end if;

  select count(*) into v_count
  from public.people
  where active
    and (
      lower(btrim(email)) = 'imran7757@yahoo.com'
      or lower(btrim(goes_by)) = 'imran'
      or lower(full_name) like 'imran aslam%'
    );
  if v_count = 1 then
    select id into v_imran
    from public.people
    where active
      and (
        lower(btrim(email)) = 'imran7757@yahoo.com'
        or lower(btrim(goes_by)) = 'imran'
        or lower(full_name) like 'imran aslam%'
      );
    update public.weekly_assignments
    set person_id = v_imran
    where weekday in (3, 4, 5)
      and person_id is null;
  end if;
end;
$$;

revoke all on function private.fill_weekly_roster() from public, anon, authenticated;

select private.fill_weekly_roster();
