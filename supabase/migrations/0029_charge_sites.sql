-- A reimbursement can name any combination of kiosks, or all of them.
-- The amount stays one charge. Payroll still sums that amount once.
-- Not applied to the hosted project by this file.

alter table public.charges
  add column if not exists all_sites boolean not null default false;

create table if not exists public.charge_sites (
  charge_id uuid not null references public.charges (id) on delete cascade,
  site_id uuid not null references public.sites (id),
  primary key (charge_id, site_id)
);

create index if not exists charge_sites_site_idx
  on public.charge_sites (site_id);

alter table public.charge_edits
  add column if not exists previous_all_sites boolean,
  add column if not exists new_all_sites boolean,
  add column if not exists previous_site_ids uuid[],
  add column if not exists new_site_ids uuid[];

-- Old "All kiosks" rows have no site. A named site stays that one kiosk.
update public.charges
set all_sites = true
where site_id is null
  and trip_log_id is null
  and all_sites = false;

insert into public.charge_sites (charge_id, site_id)
select id, site_id
from public.charges
where site_id is not null
on conflict do nothing;

alter table public.charge_sites enable row level security;

drop policy if exists charge_sites_select on public.charge_sites;
create policy charge_sites_select on public.charge_sites
  for select to authenticated
  using (
    private.is_admin()
    or exists (
      select 1
      from public.charges c
      where c.id = charge_id
        and c.person_id = private.current_person_id()
        and c.is_sandbox = private.in_practice()
    )
  );

drop policy if exists charge_sites_admin on public.charge_sites;
create policy charge_sites_admin on public.charge_sites
  for all to authenticated
  using (private.is_admin())
  with check (private.is_admin());

revoke all on public.charge_sites from public, anon;
grant select on public.charge_sites to authenticated;

create or replace function private.charge_site_ids(p_charge uuid)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(cs.site_id order by cs.site_id), '{}'::uuid[])
  from public.charge_sites cs
  where cs.charge_id = p_charge
$$;

create or replace function private.apply_charge_sites(
  p_charge uuid,
  p_all boolean,
  p_sites uuid[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_charge public.charges;
  v_sites uuid[];
  v_site uuid;
  v_sandbox boolean;
  v_admin boolean;
begin
  select * into v_charge from public.charges where id = p_charge for update;
  if not found then
    raise exception 'Charge not found.';
  end if;
  v_admin := private.is_admin();
  if p_all then
    update public.charges
      set all_sites = true,
          site_id = null
      where id = p_charge;
    delete from public.charge_sites where charge_id = p_charge;
    return;
  end if;

  v_sites := private.distinct_sites(p_sites);
  if coalesce(array_length(v_sites, 1), 0) = 0 then
    raise exception 'Pick at least one kiosk.';
  end if;
  foreach v_site in array v_sites
  loop
    if not private.can_see_site(v_site) and not v_admin then
      raise exception 'Not allowed at that site.';
    end if;
    select s.is_sandbox into v_sandbox from public.sites s where s.id = v_site;
    if not found then
      raise exception 'site not found';
    end if;
    if v_sandbox is distinct from v_charge.is_sandbox and not v_admin then
      raise exception 'Switch practice mode to match that site.';
    end if;
  end loop;

  update public.charges
    set all_sites = false,
        site_id = case when array_length(v_sites, 1) = 1 then v_sites[1] else null end
    where id = p_charge;
  delete from public.charge_sites where charge_id = p_charge;
  insert into public.charge_sites (charge_id, site_id)
  select p_charge, unnest(v_sites);
end;
$$;

revoke all on function private.charge_site_ids(uuid) from public, anon, authenticated;
revoke all on function private.apply_charge_sites(uuid, boolean, uuid[]) from public, anon, authenticated;

create or replace function public.add_charge(
  p_amount numeric,
  p_sites uuid[],
  p_all boolean,
  p_note text,
  p_receipt_url text,
  p_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person uuid;
  v_row public.charges;
begin
  if not private.can_write() then
    raise exception 'Not allowed.';
  end if;
  if p_amount is null or p_amount <= 0 or p_key is null then
    raise exception 'Enter a positive amount.';
  end if;
  v_person := private.current_person_id();
  if v_person is null then
    raise exception 'Sign in again.';
  end if;

  select * into v_row from public.charges where idempotency_key = p_key;
  if found then
    return to_jsonb(v_row);
  end if;

  insert into public.charges (
    person_id, site_id, amount, note, receipt_url, paid, is_sandbox, all_sites, idempotency_key, created_by
  ) values (
    v_person,
    null,
    p_amount,
    nullif(trim(coalesce(p_note, '')), ''),
    nullif(trim(coalesce(p_receipt_url, '')), ''),
    false,
    private.in_practice(),
    false,
    p_key,
    auth.uid()
  )
  returning * into v_row;

  perform private.apply_charge_sites(v_row.id, coalesce(p_all, false), p_sites);
  select * into v_row from public.charges where id = v_row.id;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.add_charge(
  p_amount numeric,
  p_site uuid,
  p_note text,
  p_receipt_url text,
  p_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.add_charge(
    p_amount,
    case when p_site is null then '{}'::uuid[] else array[p_site] end,
    p_site is null,
    p_note,
    p_receipt_url,
    p_key
  );
end;
$$;

create or replace function public.edit_charge(
  p_id uuid,
  p_amount numeric,
  p_sites uuid[],
  p_all boolean,
  p_note text,
  p_receipt_url text,
  p_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person uuid;
  v_row public.charges;
  v_admin boolean;
  v_note text;
  v_receipt text;
  v_previous_amount numeric;
  v_previous_site uuid;
  v_previous_note text;
  v_previous_receipt text;
  v_previous_paid boolean;
  v_previous_all boolean;
  v_previous_ids uuid[];
begin
  if not private.can_write() then
    raise exception 'Not allowed.';
  end if;
  if p_id is null then
    raise exception 'Pick a charge.';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter a positive amount.';
  end if;

  v_person := private.current_person_id();
  if v_person is null then
    raise exception 'Sign in again.';
  end if;
  v_admin := private.is_admin();

  select * into v_row from public.charges where id = p_id for update;
  if not found then
    raise exception 'Charge not found.';
  end if;
  if v_row.voided then
    raise exception 'That charge was voided.';
  end if;
  if v_row.trip_log_id is not null then
    raise exception 'Change a milk run from the trip, not the charge.';
  end if;

  if not v_admin then
    if v_row.person_id is distinct from v_person then
      raise exception 'Not allowed.';
    end if;
    if v_row.paid then
      raise exception 'Ask an admin to change a paid charge.';
    end if;
    if not public.charge_same_toronto_day(v_row.created_at, now()) then
      raise exception 'Ask an admin to change this. The same-day edit window has ended.';
    end if;
    if v_row.is_sandbox is distinct from private.in_practice() then
      raise exception 'Switch practice mode to match that charge.';
    end if;
  end if;

  v_note := nullif(trim(coalesce(p_note, '')), '');
  v_receipt := nullif(trim(coalesce(p_receipt_url, '')), '');
  v_previous_amount := v_row.amount;
  v_previous_site := v_row.site_id;
  v_previous_note := v_row.note;
  v_previous_receipt := v_row.receipt_url;
  v_previous_paid := v_row.paid;
  v_previous_all := v_row.all_sites;
  v_previous_ids := private.charge_site_ids(v_row.id);

  update public.charges
  set
    amount = p_amount,
    note = v_note,
    receipt_url = v_receipt,
    edited_at = now(),
    edited_by = v_person,
    idempotency_key = coalesce(idempotency_key, p_key)
  where id = p_id;

  perform private.apply_charge_sites(p_id, coalesce(p_all, false), p_sites);
  select * into v_row from public.charges where id = p_id;

  insert into public.charge_edits (
    charge_id, edited_by, created_by,
    previous_amount, previous_site_id, previous_note, previous_receipt_url, previous_paid,
    new_amount, new_site_id, new_note, new_receipt_url, new_paid,
    previous_all_sites, new_all_sites, previous_site_ids, new_site_ids,
    reason
  ) values (
    v_row.id, v_person, auth.uid(),
    v_previous_amount, v_previous_site, v_previous_note, v_previous_receipt, v_previous_paid,
    v_row.amount, v_row.site_id, v_row.note, v_row.receipt_url, v_row.paid,
    v_previous_all, v_row.all_sites, v_previous_ids, private.charge_site_ids(v_row.id),
    case when v_admin and v_previous_paid then 'admin edit of paid charge' else 'edit charge' end
  );

  return to_jsonb(v_row);
end;
$$;

create or replace function public.edit_charge(
  p_id uuid,
  p_amount numeric,
  p_site uuid,
  p_note text,
  p_receipt_url text,
  p_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.edit_charge(
    p_id,
    p_amount,
    case when p_site is null then '{}'::uuid[] else array[p_site] end,
    p_site is null,
    p_note,
    p_receipt_url,
    p_key
  );
end;
$$;

revoke all on function public.add_charge(numeric, uuid[], boolean, text, text, uuid) from public, anon;
revoke all on function public.edit_charge(uuid, numeric, uuid[], boolean, text, text, uuid) from public, anon;
grant execute on function public.add_charge(numeric, uuid[], boolean, text, text, uuid) to authenticated;
grant execute on function public.edit_charge(uuid, numeric, uuid[], boolean, text, text, uuid) to authenticated;
