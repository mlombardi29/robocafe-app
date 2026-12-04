-- Sample PRACTICE payroll for the weeks of 16–22 Nov 2026 and 23–29 Nov 2026.
-- Sandbox rows only (is_sandbox = true, legacy_id = sample-pay-v1).
-- Every note starts with SAMPLE. No payment rows.
--
-- Run in the Supabase SQL editor after migration 0023, and after Peter and
-- Imran Aslam (imran7757@yahoo.com) exist. Imran is added in Admin → Add a person.
-- Fails if either person is missing. Does not touch live rows.
--
-- Visits are on PRACTICE Sinai and PRACTICE UofT so the site stamp keeps them
-- in practice. A null reimbursement site means all kiosks.
--
-- Also fills still-empty roster days (Peter Mon/Tue/Sat/Sun, Imran Wed/Thu/Fri).
-- Days already assigned are left alone. The remove script does not clear the roster.
--
-- Remove with supabase/scripts/remove-sample-pay-v1.sql

begin;

do $$
declare
  v_peter uuid;
  v_imran uuid;
  v_count integer;
  v_sinai uuid;
  v_uoft uuid;
  v_day date;
  v_dow integer;
  v_person uuid;
  v_trip uuid;
  v_charge uuid;
begin
  if to_regclass('public.weekly_assignments') is null then
    raise exception 'Weekly schedule is not installed. Apply migration 0023 before this seed.';
  end if;

  if exists (
    select 1 from public.service_sessions where legacy_id = 'sample-pay-v1'
    union all
    select 1 from public.trip_logs where legacy_id = 'sample-pay-v1'
    union all
    select 1 from public.charges where legacy_id = 'sample-pay-v1'
    union all
    select 1 from public.pay_rates where legacy_id = 'sample-pay-v1'
  ) then
    raise exception 'Sample pay seed already applied (legacy_id sample-pay-v1). Run remove-sample-pay-v1.sql first.';
  end if;

  select count(*) into v_count
  from public.people
  where active
    and (
      lower(btrim(goes_by)) = 'peter'
      or lower(btrim(full_name)) = 'peter'
      or lower(full_name) like 'peter %'
    );
  if v_count = 0 then
    raise exception 'Sample pay seed: Peter was not found. Add Peter before running this script.';
  end if;
  if v_count > 1 then
    raise exception 'Sample pay seed: more than one Peter matched. Refusing to guess.';
  end if;
  select id into v_peter
  from public.people
  where active
    and (
      lower(btrim(goes_by)) = 'peter'
      or lower(btrim(full_name)) = 'peter'
      or lower(full_name) like 'peter %'
    );

  select count(*) into v_count
  from public.people
  where lower(btrim(email)) = 'imran7757@yahoo.com';
  if v_count > 1 then
    raise exception 'Sample pay seed: more than one person has imran7757@yahoo.com. Refusing to guess.';
  end if;
  if v_count = 1 then
    select id into v_imran
    from public.people
    where lower(btrim(email)) = 'imran7757@yahoo.com';
  else
    select count(*) into v_count
    from public.people
    where active
      and (
        lower(btrim(goes_by)) = 'imran'
        or lower(full_name) like 'imran aslam%'
      );
    if v_count = 0 then
      raise exception 'Sample pay seed: Imran Aslam (imran7757@yahoo.com) was not found. Add him with Admin → Add a person, then run this script again.';
    end if;
    if v_count > 1 then
      raise exception 'Sample pay seed: more than one Imran matched. Refusing to guess.';
    end if;
    select id into v_imran
    from public.people
    where active
      and (
        lower(btrim(goes_by)) = 'imran'
        or lower(full_name) like 'imran aslam%'
      );
  end if;

  select id into v_sinai from public.sites where short_name = 'PRACTICE Sinai' and is_sandbox;
  select id into v_uoft from public.sites where short_name = 'PRACTICE UofT' and is_sandbox;
  if v_sinai is null or v_uoft is null then
    raise exception 'Sample pay seed: PRACTICE Sinai or PRACTICE UofT was not found.';
  end if;

  if exists (
    select 1
    from public.pay_rates
    where is_sandbox
      and effective_on = date '2026-11-01'
      and person_id in (v_peter, v_imran)
  ) then
    raise exception 'Sample pay seed: Peter or Imran already has a practice rate effective 2026-11-01. Refusing to add another.';
  end if;

  insert into public.pay_rates (person_id, hourly_rate, effective_on, is_sandbox, legacy_id)
  values
    (v_peter, 20, date '2026-11-01', true, 'sample-pay-v1'),
    (v_imran, 20, date '2026-11-01', true, 'sample-pay-v1');

  for v_day in
    select gs::date
    from generate_series(date '2026-11-16', date '2026-11-29', interval '1 day') as gs
  loop
    v_dow := extract(dow from v_day)::integer;
    if v_dow in (1, 2, 6, 0) then
      v_person := v_peter;
    elsif v_dow in (3, 4, 5) then
      v_person := v_imran;
    else
      continue;
    end if;

    insert into public.service_sessions (
      site_id, person_id, service_date, start_at, end_at, status,
      notes, legacy_id, is_sandbox, submitted_at
    ) values (
      v_sinai,
      v_person,
      v_day,
      (v_day + time '15:00') at time zone 'America/Toronto',
      (v_day + time '16:00') at time zone 'America/Toronto',
      'completed',
      'SAMPLE practice visit',
      'sample-pay-v1',
      true,
      (v_day + time '16:00') at time zone 'America/Toronto'
    );

    insert into public.service_sessions (
      site_id, person_id, service_date, start_at, end_at, status,
      notes, legacy_id, is_sandbox, submitted_at
    ) values (
      v_uoft,
      v_person,
      v_day,
      (v_day + time '16:15') at time zone 'America/Toronto',
      (v_day + time '17:00') at time zone 'America/Toronto',
      'completed',
      'SAMPLE practice visit',
      'sample-pay-v1',
      true,
      (v_day + time '17:00') at time zone 'America/Toronto'
    );
  end loop;

  insert into public.trip_logs (
    person_id, trip_on, kind, rate_amount, note, milk_cost, receipt_attested,
    is_sandbox, legacy_id
  ) values (
    v_imran, date '2026-11-25', 'warehouse_pickup', 12, 'SAMPLE warehouse pickup',
    null, false, true, 'sample-pay-v1'
  );

  insert into public.trip_logs (
    person_id, trip_on, kind, rate_amount, note, milk_cost, receipt_attested,
    receipt_received_at, is_sandbox, legacy_id
  ) values (
    v_imran, date '2026-11-26', 'milk_run', 10, 'SAMPLE milk run',
    18.47, true,
    (date '2026-11-26' + time '18:00') at time zone 'America/Toronto',
    true, 'sample-pay-v1'
  )
  returning id into v_trip;

  insert into public.trip_log_sites (trip_log_id, site_id) values (v_trip, v_sinai), (v_trip, v_uoft);

  insert into public.charges (
    person_id, site_id, amount, note, paid, voided, is_sandbox, legacy_id,
    trip_log_id, created_at
  ) values (
    v_imran, null, 18.47, 'SAMPLE milk run', false, false, true, 'sample-pay-v1',
    v_trip, (date '2026-11-26' + time '12:00') at time zone 'America/Toronto'
  )
  returning id into v_charge;

  update public.trip_logs set charge_id = v_charge where id = v_trip;

  insert into public.trip_logs (
    person_id, trip_on, kind, rate_amount, note, milk_cost, receipt_attested,
    receipt_received_at, is_sandbox, legacy_id
  ) values (
    v_peter, date '2026-11-28', 'milk_run', 10, 'SAMPLE milk run',
    9.98, true, null, true, 'sample-pay-v1'
  )
  returning id into v_trip;

  insert into public.trip_log_sites (trip_log_id, site_id) values (v_trip, v_sinai);

  insert into public.charges (
    person_id, site_id, amount, note, paid, voided, is_sandbox, legacy_id,
    trip_log_id, created_at
  ) values (
    v_peter, null, 9.98, 'SAMPLE milk run', false, false, true, 'sample-pay-v1',
    v_trip, (date '2026-11-28' + time '12:00') at time zone 'America/Toronto'
  )
  returning id into v_charge;

  update public.trip_logs set charge_id = v_charge where id = v_trip;

  insert into public.charges (
    person_id, site_id, amount, note, paid, voided, is_sandbox, legacy_id, created_at
  ) values (
    v_peter, v_sinai, 14.99, 'SAMPLE reimbursement', false, false, true, 'sample-pay-v1',
    (date '2026-11-17' + time '12:00') at time zone 'America/Toronto'
  ), (
    v_imran, null, 22.50, 'SAMPLE reimbursement', false, false, true, 'sample-pay-v1',
    (date '2026-11-26' + time '12:00') at time zone 'America/Toronto'
  );

  perform private.fill_weekly_roster();
end $$;

commit;
