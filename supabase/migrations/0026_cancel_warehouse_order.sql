-- Cancel an incoming Dupont order. On hand does not change.
-- Already-cancelled is returned as-is. A received order cannot be cancelled here.
-- Not applied to the hosted project by this file.

create or replace function public.cancel_warehouse_order(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person uuid;
  v_order public.warehouse_orders;
begin
  v_person := private.current_person_id();
  if v_person is null or not private.can_write() then
    raise exception 'Not allowed.';
  end if;
  if not private.is_admin() then
    raise exception 'Only an admin can cancel a warehouse order.';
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

  if v_order.status = 'cancelled' then
    return to_jsonb(v_order);
  end if;
  if v_order.status <> 'en_route' then
    raise exception 'That order is not on the way.';
  end if;

  update public.warehouse_orders
    set status = 'cancelled'
    where id = p_id
    returning * into v_order;
  return to_jsonb(v_order);
end;
$$;

revoke all on function public.cancel_warehouse_order(uuid) from public, anon;
grant execute on function public.cancel_warehouse_order(uuid) to authenticated;
