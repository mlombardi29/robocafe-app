-- Dupont incoming orders. Recording an order does not write inventory_tx.
-- On hand changes only when the order is received (one receipt, then the order closes).
-- create or replace and drop-if-exists keep a second run safe.
-- Not applied to the hosted project by this file.

create table if not exists public.warehouse_orders (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  is_sandbox boolean not null default false,
  idempotency_key uuid unique,
  sku_id uuid not null references public.skus (id),
  qty_base numeric not null check (qty_base > 0),
  status text not null default 'en_route' check (status in ('en_route', 'received', 'cancelled')),
  ordered_by uuid references public.people (id),
  received_at timestamptz,
  received_by uuid references public.people (id),
  note text
);

create index if not exists warehouse_orders_open
  on public.warehouse_orders (sku_id)
  where status = 'en_route';

alter table public.warehouse_orders enable row level security;

drop policy if exists warehouse_orders_select on public.warehouse_orders;
create policy warehouse_orders_select on public.warehouse_orders
  for select to authenticated
  using (
    private.is_admin()
    or (
      private.is_active()
      and is_sandbox = private.in_practice()
    )
  );

revoke all on public.warehouse_orders from public, anon, authenticated;
grant select on public.warehouse_orders to authenticated;

create or replace function public.record_warehouse_order(
  p_sku uuid,
  p_qty numeric,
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
  v_source text;
  v_active boolean;
  v_sku_sandbox boolean;
  v_existing public.warehouse_orders;
  v_row public.warehouse_orders;
begin
  v_person := private.current_person_id();
  if v_person is null or not private.can_write() then
    raise exception 'Not allowed.';
  end if;
  if not private.is_admin() then
    raise exception 'Only an admin can record a warehouse order.';
  end if;
  if p_sku is null or p_qty is null or p_qty <= 0 then
    raise exception 'Enter how many are on the way.';
  end if;

  select s.source, s.active, s.is_sandbox
    into v_source, v_active, v_sku_sandbox
  from public.skus s
  where s.id = p_sku;
  if not found or v_active is not true then
    raise exception 'Item not found.';
  end if;
  if v_source is distinct from 'dupont' then
    raise exception 'That item is not warehouse stock.';
  end if;
  if private.in_practice() and v_sku_sandbox = false then
    raise exception 'Practice cannot change live stock.';
  end if;
  if v_sku_sandbox is distinct from private.in_practice() then
    raise exception 'Switch Practice mode so it matches this item.';
  end if;

  if p_key is not null then
    select * into v_existing from public.warehouse_orders where idempotency_key = p_key;
    if found then
      if v_existing.sku_id is distinct from p_sku
         or v_existing.qty_base is distinct from p_qty
         or v_existing.is_sandbox is distinct from private.in_practice() then
        raise exception 'That save belongs to another order.';
      end if;
      return to_jsonb(v_existing);
    end if;
  end if;

  insert into public.warehouse_orders (
    sku_id, qty_base, status, is_sandbox, ordered_by, note, idempotency_key, created_by
  ) values (
    p_sku,
    p_qty,
    'en_route',
    private.in_practice(),
    v_person,
    nullif(trim(coalesce(p_note, '')), ''),
    p_key,
    auth.uid()
  )
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.receive_warehouse_order(
  p_id uuid,
  p_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person uuid;
  v_order public.warehouse_orders;
  v_existing public.inventory_tx;
begin
  v_person := private.current_person_id();
  if v_person is null or not private.can_write() then
    raise exception 'Not allowed.';
  end if;
  if not private.is_admin() then
    raise exception 'Only an admin can change Dupont stock.';
  end if;
  if p_id is null then
    raise exception 'Order not found.';
  end if;

  select * into v_order from public.warehouse_orders where id = p_id for update;
  if not found then
    raise exception 'Order not found.';
  end if;
  if private.in_practice() and v_order.is_sandbox = false then
    raise exception 'Practice cannot change live stock.';
  end if;
  if v_order.is_sandbox is distinct from private.in_practice() then
    raise exception 'Switch Practice mode so it matches this item.';
  end if;

  if v_order.status = 'received' then
    return to_jsonb(v_order);
  end if;
  if v_order.status <> 'en_route' then
    raise exception 'That order is not on the way.';
  end if;

  if p_key is not null then
    select * into v_existing from public.inventory_tx where idempotency_key = p_key;
    if found then
      if v_existing.sku_id is distinct from v_order.sku_id
         or v_existing.delta_base is distinct from v_order.qty_base
         or v_existing.is_sandbox is distinct from v_order.is_sandbox then
        raise exception 'That save belongs to another receipt.';
      end if;
      update public.warehouse_orders
        set status = 'received',
            received_at = coalesce(received_at, now()),
            received_by = coalesce(received_by, v_person)
        where id = p_id
        returning * into v_order;
      return to_jsonb(v_order);
    end if;
  end if;

  insert into public.inventory_tx (
    sku_id, type, delta_base, person_id, site_id, location, note, is_sandbox, idempotency_key, created_by
  ) values (
    v_order.sku_id,
    'receipt',
    v_order.qty_base,
    v_person,
    null,
    'dupont',
    'Received warehouse order',
    v_order.is_sandbox,
    p_key,
    auth.uid()
  );

  update public.warehouse_orders
    set status = 'received',
        received_at = now(),
        received_by = v_person
    where id = p_id
    returning * into v_order;
  return to_jsonb(v_order);
end;
$$;

revoke all on function public.record_warehouse_order(uuid, numeric, text, uuid) from public, anon;
revoke all on function public.receive_warehouse_order(uuid, uuid) from public, anon;
grant execute on function public.record_warehouse_order(uuid, numeric, text, uuid) to authenticated;
grant execute on function public.receive_warehouse_order(uuid, uuid) to authenticated;
