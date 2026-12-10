-- Let an admin undo Mark paid for one pay run.
-- Does not apply itself to the hosted project.
-- Puts that run back to a draft, clears the paid date, and unlocks the
-- trips and reimbursements that mark paid attached to it.
-- A second call on a run that is not paid does nothing.
-- Other people, other weeks, and practice versus live are left alone.

create or replace function public.undo_pay_run(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay public.payments;
  v_sandbox boolean;
begin
  if not private.is_admin() then
    raise exception 'Not allowed.';
  end if;
  if p_id is null then
    raise exception 'Pay run not found.';
  end if;
  v_sandbox := private.in_practice();
  select * into v_pay from public.payments where id = p_id for update;
  if not found then
    raise exception 'Pay run not found.';
  end if;
  if v_pay.is_sandbox is distinct from v_sandbox then
    raise exception 'Switch practice mode to match this pay run.';
  end if;
  if v_pay.voided or v_pay.status is distinct from 'paid' then
    return to_jsonb(v_pay);
  end if;

  update public.trip_logs
    set payment_id = null
  where payment_id = p_id;

  update public.charges
    set paid = false,
        payment_id = null
  where payment_id = p_id;

  update public.payments
    set status = 'draft',
        paid_on = null
  where id = p_id
  returning * into v_pay;

  return to_jsonb(v_pay);
end;
$$;

revoke all on function public.undo_pay_run(uuid) from public, anon;
grant execute on function public.undo_pay_run(uuid) to authenticated;

comment on function public.undo_pay_run(uuid) is
  'Admin only. Puts one paid week back to a draft and unlocks the trips and reimbursements Mark paid locked. A second call does nothing.';
