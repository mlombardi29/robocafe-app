-- Pending time corrections on the weekly payroll feed.
-- Does not apply itself to the hosted project. Does not edit 0030.
-- A pending time_corrections row keeps that visit out of the ready lines.
-- Approved rows are already written onto the visit. Rejected rows are ignored.

create or replace function public.payroll_export_week(p_week_start date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_end date := p_week_start + 6;
  v_result jsonb;
begin
  -- PostgREST 12 and later stores the JWT in request.jwt.claims.
  -- It does not set request.jwt.claim.role.
  if not (
    private.is_admin()
    or coalesce((nullif(current_setting('request.jwt.claims', true), '')::json ->> 'role'), '') = 'service_role'
  ) then
    raise exception 'Not allowed.';
  end if;
  if p_week_start is null or extract(isodow from p_week_start)::int <> 1 then
    raise exception 'Week must start on a Monday.';
  end if;
  if p_week_start < date '2026-12-07' then
    raise exception 'The first week this feed files is 7 Dec 2026.';
  end if;

  with entry as (
    select
      s.person_id,
      'labour'::text as section,
      case site.short_name
        when 'Sinai' then 'Mt.Sinai Servicing'
        when 'UofT' then 'U of T Servicing'
        when 'RBC' then 'Bud Stage'
      end as item_label,
      s.service_date,
      case
        when s.status = 'completed'
          and s.start_at is not null
          and s.end_at > s.start_at
          and site.short_name in ('Sinai', 'UofT', 'RBC')
        then round((round(extract(epoch from (s.end_at - s.start_at)) / 60.0))::numeric / 60, 2)
      end as qty_hours,
      null::numeric as amount,
      null::int as qty,
      site.short_name as kiosk,
      s.start_at,
      s.end_at,
      s.id as source_id,
      case
        when s.status <> 'completed' then 'open_visit'
        when site.short_name not in ('Sinai', 'UofT', 'RBC') then 'unmapped_site'
        when s.start_at is null or s.end_at is null or s.end_at <= s.start_at then 'missing_end'
        when exists (
          select 1
          from public.time_corrections tc
          where tc.session_id = s.id
            and tc.status = 'pending'
            and tc.is_sandbox = false
        ) then 'pending_time_change'
        else 'ready'
      end as status,
      1 as section_order,
      case site.short_name when 'Sinai' then 1 when 'UofT' then 2 when 'RBC' then 3 else 9 end as site_order,
      null::numeric as logged_rate
    from public.service_sessions s
    join public.sites site on site.id = s.site_id
    where s.is_sandbox = false
      and s.status <> 'voided'
      and s.service_date between p_week_start and v_end

    union all

    select
      t.person_id,
      'pickup',
      case t.kind when 'milk_run' then 'Milk Run' else 'Warehouse Pick Up' end,
      t.trip_on,
      null,
      null,
      1,
      null,
      null,
      null,
      t.id,
      'ready',
      2,
      case t.kind when 'milk_run' then 1 else 2 end,
      t.rate_amount
    from public.trip_logs t
    where t.is_sandbox = false
      and t.voided = false
      and t.trip_on between p_week_start and v_end
      and t.kind in ('milk_run', 'warehouse_pickup')

    union all

    select
      c.person_id,
      'reimbursement',
      'Supplies',
      case
        when t.id is not null then t.trip_on
        else (c.created_at at time zone 'America/Toronto')::date
      end,
      null,
      round(c.amount, 2),
      null,
      null,
      null,
      null,
      c.id,
      'ready',
      3,
      1,
      null
    from public.charges c
    left join public.trip_logs t on t.id = c.trip_log_id
    where c.is_sandbox = false
      and c.voided = false
      and c.amount > 0
      and (t.id is null or t.voided = false)
      and (
        case
          when t.id is not null then t.trip_on
          else (c.created_at at time zone 'America/Toronto')::date
        end
      ) between p_week_start and v_end

    union all

    select
      t.person_id,
      'reimbursement',
      'Supplies',
      t.trip_on,
      null,
      round(t.milk_cost, 2),
      null,
      null,
      null,
      null,
      t.id,
      'ready',
      3,
      2,
      null
    from public.trip_logs t
    where t.is_sandbox = false
      and t.voided = false
      and t.kind = 'milk_run'
      and t.milk_cost > 0
      and t.trip_on between p_week_start and v_end
      and not exists (
        select 1
        from public.charges c
        where c.trip_log_id = t.id
          and c.voided = false
          and c.is_sandbox = false
          and c.amount > 0
      )
  ),
  numbered as (
    select
      e.*,
      case
        when e.status = 'ready' then row_number() over (
          partition by e.person_id, e.section
          order by e.service_date, e.site_order, e.source_id
        )::int
      end as line_number
    from entry e
  ),
  day_rates as (
    select
      n.person_id,
      n.service_date,
      (
        select r.hourly_rate
        from public.pay_rates r
        where r.person_id = n.person_id
          and r.is_sandbox = false
          and r.effective_on <= n.service_date
        order by r.effective_on desc
        limit 1
      ) as hourly_rate
    from numbered n
    where n.section = 'labour'
      and n.status = 'ready'
    group by n.person_id, n.service_date
  ),
  pending as (
    select
      tc.id,
      tc.status,
      tc.requested_start,
      tc.requested_end,
      s.id as session_id,
      s.person_id,
      s.service_date,
      s.start_at,
      s.end_at,
      site.short_name as kiosk
    from public.time_corrections tc
    join public.service_sessions s on s.id = tc.session_id
    join public.sites site on site.id = s.site_id
    where tc.status = 'pending'
      and tc.is_sandbox = false
      and s.is_sandbox = false
      and s.service_date between p_week_start and v_end
  ),
  people as (
    select person_id from numbered
    union
    select person_id from pending
  ),
  rolled as (
    select
      p.person_id,
      pe.full_name,
      case
        when exists (
          select 1 from day_rates d where d.person_id = p.person_id
        ) then (
          select d.hourly_rate
          from day_rates d
          where d.person_id = p.person_id
          order by d.service_date
          limit 1
        )
        else (
          select r.hourly_rate
          from public.pay_rates r
          where r.person_id = p.person_id
            and r.is_sandbox = false
            and r.effective_on <= v_end
          order by r.effective_on desc
          limit 1
        )
      end as hourly_rate,
      coalesce((
        select count(distinct d.hourly_rate)::int
        from day_rates d
        where d.person_id = p.person_id
          and d.hourly_rate is not null
      ), 0) as rate_count,
      coalesce((
        select bool_or(d.hourly_rate is null)
        from day_rates d
        where d.person_id = p.person_id
      ), false) as day_missing,
      coalesce((
        select sum(n.qty_hours)
        from numbered n
        where n.person_id = p.person_id
          and n.section = 'labour'
          and n.status = 'ready'
      ), 0) as labour_hours,
      coalesce((
        select sum(round(n.qty_hours * d.hourly_rate, 2))
        from numbered n
        join day_rates d
          on d.person_id = n.person_id
         and d.service_date = n.service_date
        where n.person_id = p.person_id
          and n.section = 'labour'
          and n.status = 'ready'
          and d.hourly_rate is not null
      ), 0) as labour_pay,
      coalesce((
        select sum(case when n.item_label = 'Milk Run' then 10 else 12 end)
        from numbered n
        where n.person_id = p.person_id
          and n.section = 'pickup'
          and n.status = 'ready'
      ), 0) as pickup_pay,
      coalesce((
        select sum(n.amount)
        from numbered n
        where n.person_id = p.person_id
          and n.section = 'reimbursement'
          and n.status = 'ready'
      ), 0) as reimbursements,
      coalesce((
        select count(*)::int
        from numbered n
        where n.person_id = p.person_id and n.section = 'labour' and n.status = 'ready'
      ), 0) as labour_count,
      coalesce((
        select count(*)::int
        from numbered n
        where n.person_id = p.person_id and n.section = 'pickup' and n.status = 'ready'
      ), 0) as pickup_count,
      coalesce((
        select count(*)::int
        from numbered n
        where n.person_id = p.person_id and n.section = 'reimbursement' and n.status = 'ready'
      ), 0) as reimbursement_count,
      exists (
        select 1
        from numbered n
        where n.person_id = p.person_id
          and n.section = 'pickup'
          and n.logged_rate is distinct from (case when n.item_label = 'Milk Run' then 10 else 12 end)::numeric
      ) as rate_mismatch
    from people p
    join public.people pe on pe.id = p.person_id
  ),
  flags as (
    select
      r.person_id,
      coalesce((
        select jsonb_agg(f.flag order by f.flag)
        from (
          select 'mixed_rates'::text as flag
          where r.rate_count > 1
          union all
          select 'no_hourly_rate'
          where r.hourly_rate is null
            or r.day_missing
            or (r.rate_count = 0 and r.labour_hours > 0)
          union all
          select 'trip_rate_mismatch'
          where r.rate_mismatch
          union all
          select 'unpaired_milk_supplies'
          where exists (
            select 1
            from numbered n
            where n.person_id = r.person_id
              and n.status = 'ready'
              and n.section = 'reimbursement'
              and not exists (
                select 1
                from numbered m
                where m.person_id = n.person_id
                  and m.status = 'ready'
                  and m.section = 'pickup'
                  and m.item_label = 'Milk Run'
                  and m.service_date = n.service_date
              )
          )
          or exists (
            select 1
            from numbered n
            where n.person_id = r.person_id
              and n.status = 'ready'
              and n.item_label = 'Milk Run'
              and not exists (
                select 1
                from numbered m
                where m.person_id = n.person_id
                  and m.status = 'ready'
                  and m.section = 'reimbursement'
                  and m.service_date = n.service_date
              )
          )
        ) f
      ), '[]'::jsonb) as flags
    from rolled r
  ),
  blockers as (
    select n.person_id, n.status as code, n.source_id, n.service_date, n.kiosk,
      case n.status
        when 'open_visit' then 'Visit still open'
        when 'missing_end' then 'Visit has no usable start and end'
        when 'unmapped_site' then 'Kiosk is not Sinai, UofT, or RBC'
        else n.status
      end as message
    from numbered n
    where n.status <> 'ready'
    union all
    select r.person_id, 'labour_overflow', null, null, null,
      r.labour_count::text || ' labour lines is more than 12'
    from rolled r
    where r.labour_count > 12
    union all
    select r.person_id, 'pickup_overflow', null, null, null,
      r.pickup_count::text || ' pickup lines is more than 9'
    from rolled r
    where r.pickup_count > 9
    union all
    select r.person_id, 'reimbursement_overflow', null, null, null,
      r.reimbursement_count::text || ' reimbursement lines is more than 5'
    from rolled r
    where r.reimbursement_count > 5
    union all
    select r.person_id, 'no_hourly_rate', null, null, null,
      'No hourly rate is in effect for this labour'
    from rolled r
    where r.labour_hours > 0
      and (r.hourly_rate is null or r.day_missing or r.rate_count = 0)
    union all
    select r.person_id, 'mixed_rates', null, null, null,
      'More than one hourly rate applies to this week''s visits'
    from rolled r
    where r.rate_count > 1
    union all
    select n.person_id, 'unpaired_supplies', n.source_id, n.service_date, null,
      'Supplies on ' || to_char(n.service_date, 'YYYY-MM-DD') || ' has no Milk Run that day'
    from numbered n
    where n.section = 'reimbursement'
      and n.status = 'ready'
      and not exists (
        select 1
        from numbered m
        where m.person_id = n.person_id
          and m.status = 'ready'
          and m.section = 'pickup'
          and m.item_label = 'Milk Run'
          and m.service_date = n.service_date
      )
    union all
    select n.person_id, 'unpaired_milk', n.source_id, n.service_date, null,
      'Milk Run on ' || to_char(n.service_date, 'YYYY-MM-DD') || ' has no Supplies line that day'
    from numbered n
    where n.section = 'pickup'
      and n.status = 'ready'
      and n.item_label = 'Milk Run'
      and not exists (
        select 1
        from numbered m
        where m.person_id = n.person_id
          and m.status = 'ready'
          and m.section = 'reimbursement'
          and m.service_date = n.service_date
      )
    union all
    select pnd.person_id, 'pending_time_change', pnd.id, pnd.service_date, pnd.kiosk,
      'A time change is still waiting on this visit'
    from pending pnd
  )
  select jsonb_build_object(
    'week_start', to_char(p_week_start, 'YYYY-MM-DD'),
    'week_end', to_char(v_end, 'YYYY-MM-DD'),
    'first_week', '2026-12-07',
    'has_pending_time_changes', exists (select 1 from pending),
    'pending_time_change_count', (select count(*)::int from pending),
    'limits', jsonb_build_object('labour', 12, 'pickup', 9, 'reimbursement', 5),
    'people', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'person_id', r.person_id,
          'full_name', r.full_name,
          'hourly_rate', case
            when r.rate_count > 1 or r.day_missing then null
            else r.hourly_rate
          end,
          'ok', not exists (
              select 1 from blockers b where b.person_id = r.person_id
            ),
          'flags', f.flags,
          'blockers', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'code', b.code,
                'source_id', b.source_id,
                'service_date', case when b.service_date is null then null else to_char(b.service_date, 'YYYY-MM-DD') end,
                'kiosk', b.kiosk,
                'message', b.message
              )
              order by b.code, b.service_date, b.source_id
            )
            from blockers b
            where b.person_id = r.person_id
          ), '[]'::jsonb),
          'counts', jsonb_build_object(
            'labour', r.labour_count,
            'pickup', r.pickup_count,
            'reimbursement', r.reimbursement_count
          ),
          'lines', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'section', n.section,
                'item_label', n.item_label,
                'service_date', to_char(n.service_date, 'YYYY-MM-DD'),
                'qty_hours', n.qty_hours,
                'amount', n.amount,
                'qty', n.qty,
                'kiosk', n.kiosk,
                'start_at', n.start_at,
                'end_at', n.end_at,
                'source_id', n.source_id,
                'line_number', n.line_number,
                'status', n.status
              )
              order by n.section_order, n.service_date, n.site_order, n.source_id
            )
            from numbered n
            where n.person_id = r.person_id
              and n.status in ('ready', 'pending_time_change')
          ), '[]'::jsonb),
          'pending_time_changes', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'id', pnd.id,
                'session_id', pnd.session_id,
                'service_date', to_char(pnd.service_date, 'YYYY-MM-DD'),
                'kiosk', pnd.kiosk,
                'current_start', pnd.start_at,
                'current_end', pnd.end_at,
                'requested_start', pnd.requested_start,
                'requested_end', pnd.requested_end,
                'status', pnd.status
              )
              order by pnd.service_date, pnd.kiosk, pnd.id
            )
            from pending pnd
            where pnd.person_id = r.person_id
          ), '[]'::jsonb),
          'totals', jsonb_build_object(
            'labour_hours', r.labour_hours,
            'labour_pay', case
              when r.labour_hours = 0 then 0
              when r.rate_count > 1 or r.day_missing or r.hourly_rate is null then null
              else r.labour_pay
            end,
            'pickup_pay', r.pickup_pay,
            'reimbursements', r.reimbursements,
            'grand_total', case
              when r.labour_hours > 0 and (r.rate_count > 1 or r.day_missing or r.hourly_rate is null) then null
              else r.labour_pay + r.pickup_pay + r.reimbursements
            end
          )
        )
        order by r.full_name, r.person_id
      )
      from rolled r
      join flags f on f.person_id = r.person_id
    ), '[]'::jsonb)
  )
  into v_result;

  return v_result;
end;
$$;

revoke all on function public.payroll_export_week(date) from public, anon;
grant execute on function public.payroll_export_week(date) to authenticated, service_role;

comment on function public.payroll_export_week(date) is
  'Read-only Monday-Sunday payroll rows for one week. Admins and the export function only. No sheet cell positions. A visit with a pending time correction is not ready.';
