-- Standalone install of set_stock_flag so Low / Out / Restocked work before the
-- 0011–0014 bundle. Body and grants match 0011_ops_batch.sql (the function and
-- its revoke/grant only).
-- create or replace keeps this signature, so applying 0011 later replaces this
-- body with the same body and does not conflict. Running this file twice is safe.
-- Not applied to the hosted project by this file.

create or replace function public.set_stock_flag(
  p_site uuid,
  p_sku uuid,
  p_status text,
  p_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person uuid;
  v_sandbox boolean;
  v_row public.stock_flags;
begin
  v_person := private.current_person_id();
  if v_person is null or not private.can_write() then
    raise exception 'Not allowed.';
  end if;
  if not private.can_see_site(p_site) then
    raise exception 'Not allowed.';
  end if;
  select s.is_sandbox into v_sandbox from public.sites s where s.id = p_site;
  if not found then
    raise exception 'Site not found.';
  end if;
  if v_sandbox is distinct from private.in_practice() and not private.is_admin() then
    raise exception 'Switch Practice mode so it matches this site.';
  end if;
  if private.in_practice() and v_sandbox = false then
    raise exception 'Practice cannot change live stock.';
  end if;

  if p_status = 'clear' then
    update public.stock_flags
      set resolved_at = now(),
          resolved_by = v_person
      where site_id = p_site
        and sku_id = p_sku
        and resolved_at is null
      returning * into v_row;
    return coalesce(to_jsonb(v_row), '{}'::jsonb);
  end if;
  if p_status not in ('low', 'out') then
    raise exception 'Flag Low or Out.';
  end if;

  select * into v_row
  from public.stock_flags
  where idempotency_key = p_key;
  if found then
    return to_jsonb(v_row);
  end if;

  update public.stock_flags
    set status = p_status
    where site_id = p_site
      and sku_id = p_sku
      and resolved_at is null
    returning * into v_row;
  if found then
    return to_jsonb(v_row);
  end if;

  insert into public.stock_flags (site_id, sku_id, status, is_sandbox, idempotency_key, created_by)
  values (p_site, p_sku, p_status, v_sandbox, p_key, auth.uid())
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

revoke all on function public.set_stock_flag(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.set_stock_flag(uuid, uuid, text, uuid) to authenticated;
