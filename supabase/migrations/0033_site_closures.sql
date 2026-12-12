-- Admin-only building closures. A range is inclusive. Techs can read it.
-- A closed date is not a visit, a coverage day, or a missed shift.
-- Not applied to the hosted project by this file.

create table if not exists public.site_closures (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  is_sandbox boolean not null default false,
  site_id uuid not null references public.sites (id) on delete cascade,
  starts_on date not null,
  ends_on date not null,
  note text,
  idempotency_key uuid unique,
  check (ends_on >= starts_on)
);

create index if not exists site_closures_site_dates
  on public.site_closures (site_id, starts_on, ends_on);

drop trigger if exists sites_stamp_site_closures on public.site_closures;
create trigger sites_stamp_site_closures
  before insert or update of site_id on public.site_closures
  for each row execute function private.stamp_sandbox_from_site();

alter table public.site_closures enable row level security;

drop policy if exists site_closures_select on public.site_closures;
create policy site_closures_select on public.site_closures
  for select to authenticated
  using (
    private.is_admin()
    or (
      private.is_active()
      and private.can_see_site(site_id)
      and is_sandbox = private.in_practice()
    )
  );

drop policy if exists site_closures_admin on public.site_closures;
create policy site_closures_admin on public.site_closures
  for all to authenticated
  using (private.is_admin())
  with check (private.is_admin());

revoke all on public.site_closures from public, anon;
grant select on public.site_closures to authenticated;

create or replace function private.site_closed_on(p_site uuid, p_date date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.site_closures c
    where c.site_id = p_site
      and p_date between c.starts_on and c.ends_on
  )
$$;

revoke all on function private.site_closed_on(uuid, date) from public, anon, authenticated;

create or replace function public.save_site_closure(
  p_id uuid,
  p_site uuid,
  p_start date,
  p_end date,
  p_note text,
  p_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.site_closures;
begin
  if not private.is_admin() then
    raise exception 'Not allowed.';
  end if;
  if p_site is null or p_start is null or p_end is null or p_key is null then
    raise exception 'Pick a site and the dates.';
  end if;
  if p_end < p_start then
    raise exception 'The last day has to be on or after the first day.';
  end if;
  if not exists (select 1 from public.sites where id = p_site) then
    raise exception 'site not found';
  end if;

  if p_id is null then
    select * into v_row from public.site_closures where idempotency_key = p_key;
    if found then
      return to_jsonb(v_row);
    end if;
  end if;

  if exists (
    select 1
    from public.site_closures c
    where c.site_id = p_site
      and c.id is distinct from p_id
      and c.starts_on <= p_end
      and c.ends_on >= p_start
  ) then
    raise exception 'That site already has a closure in those dates.';
  end if;

  if p_id is null then
    insert into public.site_closures (site_id, starts_on, ends_on, note, idempotency_key, created_by)
    values (p_site, p_start, p_end, nullif(trim(coalesce(p_note, '')), ''), p_key, auth.uid())
    returning * into v_row;
  else
    update public.site_closures
    set site_id = p_site,
        starts_on = p_start,
        ends_on = p_end,
        note = nullif(trim(coalesce(p_note, '')), ''),
        idempotency_key = coalesce(idempotency_key, p_key)
    where id = p_id
    returning * into v_row;
    if not found then
      raise exception 'Closure not found.';
    end if;
  end if;

  return to_jsonb(v_row);
end;
$$;

create or replace function public.remove_site_closure(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not private.is_admin() then
    raise exception 'Not allowed.';
  end if;
  if p_id is null then
    raise exception 'Pick a closure.';
  end if;
  delete from public.site_closures where id = p_id;
  if not found then
    raise exception 'Closure not found.';
  end if;
end;
$$;

revoke all on function public.save_site_closure(uuid, uuid, date, date, text, uuid) from public, anon;
revoke all on function public.remove_site_closure(uuid) from public, anon;
grant execute on function public.save_site_closure(uuid, uuid, date, date, text, uuid) to authenticated;
grant execute on function public.remove_site_closure(uuid) to authenticated;

create or replace function private.reject_closed_visit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if private.is_admin() then
    return new;
  end if;
  if new.service_date is not null and private.site_closed_on(new.site_id, new.service_date) then
    raise exception 'Building closed, no visit';
  end if;
  return new;
end;
$$;

revoke all on function private.reject_closed_visit() from public, anon, authenticated;

drop trigger if exists service_sessions_reject_closed on public.service_sessions;
create trigger service_sessions_reject_closed
  before insert on public.service_sessions
  for each row execute function private.reject_closed_visit();

create or replace function public.request_coverage(
  p_site uuid,
  p_date date,
  p_note text,
  p_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person uuid;
  v_row public.schedule_overrides;
begin
  if not private.can_write() then
    raise exception 'Not allowed.';
  end if;
  if p_site is null or p_date is null or p_key is null then
    raise exception 'Pick a site and a date.';
  end if;
  if not private.can_see_site(p_site) and not private.is_admin() then
    raise exception 'Not allowed at that site.';
  end if;
  if private.site_closed_on(p_site, p_date) then
    raise exception 'Building closed, no visit';
  end if;
  v_person := private.current_person_id();
  if v_person is null then
    raise exception 'Sign in again.';
  end if;

  select * into v_row from public.schedule_overrides where idempotency_key = p_key;
  if found then
    return to_jsonb(v_row);
  end if;

  insert into public.schedule_overrides (
    site_id, service_date, coverage_requested, requested_by, claimed_by, note, idempotency_key, created_by
  ) values (
    p_site,
    p_date,
    true,
    v_person,
    null,
    nullif(trim(coalesce(p_note, '')), ''),
    p_key,
    auth.uid()
  )
  on conflict (site_id, service_date) do update
    set coverage_requested = true,
        requested_by = excluded.requested_by,
        claimed_by = null,
        note = coalesce(excluded.note, public.schedule_overrides.note),
        idempotency_key = coalesce(public.schedule_overrides.idempotency_key, excluded.idempotency_key)
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

create or replace function public.claim_coverage(
  p_site uuid,
  p_date date,
  p_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person uuid;
  v_row public.schedule_overrides;
begin
  if not private.can_write() then
    raise exception 'Not allowed.';
  end if;
  if p_site is null or p_date is null or p_key is null then
    raise exception 'Pick a site and a date.';
  end if;
  if not private.can_see_site(p_site) and not private.is_admin() then
    raise exception 'Not allowed at that site.';
  end if;
  if private.site_closed_on(p_site, p_date) then
    raise exception 'Building closed, no visit';
  end if;
  v_person := private.current_person_id();
  if v_person is null then
    raise exception 'Sign in again.';
  end if;

  select * into v_row from public.schedule_overrides where idempotency_key = p_key;
  if found then
    return to_jsonb(v_row);
  end if;

  update public.schedule_overrides
  set coverage_requested = false,
      claimed_by = v_person,
      idempotency_key = coalesce(idempotency_key, p_key)
  where site_id = p_site
    and service_date = p_date
    and coverage_requested = true
  returning * into v_row;

  if not found then
    raise exception 'No open coverage request for that day.';
  end if;

  return to_jsonb(v_row);
end;
$$;
