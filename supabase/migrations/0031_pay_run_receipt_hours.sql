-- Price a pay run the same way the receipt does.
-- Does not edit 0009 or 0020. Does not apply itself to the hosted project.
-- Per line: hours = round(minutes / 60, 2), pay = round(hours × rate, 2).
-- The week total is the sum of those lines. 40 minutes at $28 is 0.67 h and $18.76.
-- Signature and grants stay as they were.

create or replace function public.save_pay_run(
  p_person uuid,
  p_start date,
  p_end date,
  p_sessions uuid[],
  p_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sandbox boolean;
  v_pay public.payments;
  v_session public.service_sessions;
  v_rate numeric(10,2);
  v_mins integer;
  v_hours numeric(10,2);
  v_amount numeric(10,2);
  v_total numeric(10,2) := 0;
  v_hours_total numeric(10,2) := 0;
  v_seen integer := 0;
  v_id uuid;
begin
  if not private.is_admin() then
    raise exception 'Not allowed.';
  end if;
  if p_person is null or p_start is null or p_end is null or p_start > p_end then
    raise exception 'Pick a person and a week.';
  end if;
  v_sandbox := private.in_practice();

  select * into v_pay
  from public.payments
  where person_id = p_person
    and period_start = p_start
    and period_end = p_end
    and is_sandbox = v_sandbox
    and voided = false
  order by created_at desc
  limit 1;

  if found and v_pay.status <> 'draft' then
    raise exception 'This week is already submitted.';
  end if;

  if not found then
    insert into public.payments (
      person_id, period_start, period_end, status, amount, hours, is_sandbox, idempotency_key, created_by
    ) values (
      p_person, p_start, p_end, 'draft', 0, 0, v_sandbox, p_key, auth.uid()
    )
    returning * into v_pay;
  else
    delete from public.payment_lines where payment_id = v_pay.id;
  end if;

  foreach v_id in array coalesce(p_sessions, '{}'::uuid[])
  loop
    select * into v_session
    from public.service_sessions
    where id = v_id
      and person_id = p_person
      and status = 'completed'
      and is_sandbox = v_sandbox
      and service_date between p_start and p_end;
    if not found then
      raise exception 'One of those shifts is not in this week for this person, or practice does not match.';
    end if;
    if v_session.start_at is null or v_session.end_at is null or v_session.end_at <= v_session.start_at then
      raise exception 'A shift is missing a start or end.';
    end if;
    v_mins := round(extract(epoch from (v_session.end_at - v_session.start_at)) / 60.0)::integer;
    v_hours := round(v_mins / 60.0, 2);
    select r.hourly_rate into v_rate
    from public.pay_rates r
    where r.person_id = p_person
      and r.is_sandbox = v_sandbox
      and r.effective_on <= v_session.service_date
    order by r.effective_on desc
    limit 1;
    if v_rate is null then
      raise exception 'Set a pay rate that starts on or before this shift.';
    end if;
    v_amount := round(v_hours * v_rate, 2);
    insert into public.payment_lines (payment_id, session_id, included, minutes, amount, is_sandbox, created_by)
    values (v_pay.id, v_session.id, true, v_mins, v_amount, v_sandbox, auth.uid());
    v_total := v_total + v_amount;
    v_hours_total := v_hours_total + v_hours;
    v_seen := v_seen + 1;
  end loop;

  update public.payments
    set amount = v_total,
        hours = v_hours_total
    where id = v_pay.id
    returning * into v_pay;

  perform private.sync_pay_run_extras(v_pay.id, false);
  select * into v_pay from public.payments where id = v_pay.id;
  return to_jsonb(v_pay) || jsonb_build_object('lines', v_seen);
end;
$$;

revoke all on function public.save_pay_run(uuid, date, date, uuid[], uuid) from public, anon;
grant execute on function public.save_pay_run(uuid, date, date, uuid[], uuid) to authenticated;

comment on function public.save_pay_run(uuid, date, date, uuid[], uuid) is
  'Draft a week of shift pay. Each line uses the receipt hours and the cent line amount. The week total is the sum of the lines.';
