-- Deletes sample-pay-v1 sandbox rows only, in foreign-key order.
-- Does not delete live rows, payments, or the weekly roster.
-- Stops if a sample visit is already on a pay run.

begin;

do $$
begin
  if exists (
    select 1
    from public.service_sessions
    where legacy_id = 'sample-pay-v1'
      and is_sandbox = false
  ) or exists (
    select 1
    from public.trip_logs
    where legacy_id = 'sample-pay-v1'
      and is_sandbox = false
  ) or exists (
    select 1
    from public.charges
    where legacy_id = 'sample-pay-v1'
      and is_sandbox = false
  ) or exists (
    select 1
    from public.pay_rates
    where legacy_id = 'sample-pay-v1'
      and is_sandbox = false
  ) then
    raise exception 'Sample rows exist that are not sandbox. Refusing to delete them.';
  end if;

  if exists (
    select 1
    from public.payment_lines pl
    join public.service_sessions s on s.id = pl.session_id
    where s.legacy_id = 'sample-pay-v1'
      and s.is_sandbox
  ) or exists (
    select 1
    from public.trip_logs
    where legacy_id = 'sample-pay-v1'
      and is_sandbox
      and payment_id is not null
  ) or exists (
    select 1
    from public.charges
    where legacy_id = 'sample-pay-v1'
      and is_sandbox
      and payment_id is not null
  ) then
    raise exception 'Sample rows are on a pay run. Void that practice pay before removing sample data.';
  end if;

  update public.trip_logs
  set charge_id = null
  where legacy_id = 'sample-pay-v1'
    and is_sandbox;

  delete from public.charges
  where legacy_id = 'sample-pay-v1'
    and is_sandbox;

  delete from public.trip_logs
  where legacy_id = 'sample-pay-v1'
    and is_sandbox;

  delete from public.service_sessions
  where legacy_id = 'sample-pay-v1'
    and is_sandbox;

  delete from public.pay_rates
  where legacy_id = 'sample-pay-v1'
    and is_sandbox;
end $$;

commit;
