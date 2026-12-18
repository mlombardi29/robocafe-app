-- A visit keeps the service day the tech picked on Today: yesterday or today.
-- Start and end clocks stay the real times. Completing a visit, and approving
-- a time correction, do not rewrite service_date from the Toronto date of start_at.
-- Omitting p_service_date keeps the previous behaviour: the Toronto date of the start.
-- Not applied to the hosted project by this file. Does not update existing visit rows.
-- Practice and live use the same rule.
--
-- Rollback: restore start_session, complete_session, decide_correction, and
-- start_fresh_practice from the previous migration that defined each one.
-- Drop private.accepted_service_date(date).

create or replace function private.accepted_service_date(p_date date)
returns date
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := public.toronto_date(now());
begin
  if p_date is null then
    return null;
  end if;
  if p_date <> v_today and p_date <> (v_today - 1) then
    raise exception 'Pick today or yesterday.';
  end if;
  return p_date;
end;
$$;

revoke all on function private.accepted_service_date(date) from public, anon, authenticated;

drop function if exists public.start_session(uuid, uuid, timestamptz, boolean, boolean);

create function public.start_session(
  p_id uuid,
  p_site uuid,
  p_start timestamptz,
  p_estimated boolean default false,
  p_photo_audit boolean default null,
  p_service_date date default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person uuid;
  v_site public.sites;
  v_template public.checklist_templates;
  v_row public.service_sessions;
  v_snap jsonb;
  v_practice boolean;
  v_inserted boolean := false;
  v_service date;
begin
  v_person := private.current_person_id();
  if v_person is null then
    raise exception 'Not signed in.';
  end if;
  if p_id is null or p_site is null or p_start is null then
    raise exception 'Start needs a session, a site, and a time.';
  end if;

  select * into v_row from public.service_sessions where id = p_id;
  if found then
    if v_row.person_id <> v_person and not private.is_admin() then
      raise exception 'Not allowed.';
    end if;
    return to_jsonb(v_row);
  end if;

  select * into v_site from public.sites where id = p_site;
  if not found then
    raise exception 'Site not found.';
  end if;
  if not private.can_see_site(p_site) then
    raise exception 'Not allowed.';
  end if;
  if not v_site.active and not private.is_admin() then
    raise exception 'This kiosk is offline for the season.';
  end if;

  v_practice := private.in_practice();
  if v_site.is_sandbox is distinct from v_practice then
    raise exception 'Switch Practice mode so it matches this site.';
  end if;

  select * into v_template
  from public.checklist_templates
  where model_id = v_site.model_id and published
  order by version desc
  limit 1;
  if v_template.id is null then
    raise exception 'No published checklist for this kiosk.';
  end if;

  select jsonb_build_object(
    'version', v_template.version,
    'template_id', v_template.id,
    'model_code', m.code,
    'milk_clean_minutes', m.milk_clean_minutes,
    'sections', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', s.id,
          'title', s.title,
          'phase', s.phase,
          'position', s.position,
          'items', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'id', i.id,
                'key', i.key,
                'title', i.title,
                'details', i.details,
                'required', i.required,
                'cadence_type', i.cadence_type,
                'cadence_days', i.cadence_days,
                'threshold_label', i.threshold_label,
                'locked_during_clean', i.locked_during_clean,
                'blocks_clean_start', i.blocks_clean_start,
                'status', i.status,
                'position', i.position
              )
              order by i.position
            )
            from public.checklist_items i
            where i.section_id = s.id
              and i.status is distinct from 'retired'
          ), '[]'::jsonb)
        )
        order by s.position
      )
      from public.checklist_sections s
      where s.template_id = v_template.id
    ), '[]'::jsonb)
  )
  into v_snap
  from public.models m
  where m.id = v_site.model_id;

  if p_photo_audit is true then
    v_snap := v_snap || jsonb_build_object(
      'photo_audit',
      jsonb_build_object('required', private.photo_audit_required(v_person, p_site, v_site.is_sandbox, p_id))
    );
  end if;

  v_service := public.toronto_date(p_start);
  if p_service_date is not null then
    v_service := private.accepted_service_date(p_service_date);
  end if;

  begin
    insert into public.service_sessions (
      id, site_id, person_id, template_id, template_version, checklist_snapshot,
      service_date, start_at, start_estimated, status, idempotency_key, created_by, is_sandbox
    ) values (
      p_id, p_site, v_person, v_template.id, v_template.version, v_snap,
      v_service, p_start, coalesce(p_estimated, false), 'open', p_id, auth.uid(), v_site.is_sandbox
    )
    returning * into v_row;
    v_inserted := true;
  exception
    when unique_violation then
      select * into v_row from public.service_sessions where id = p_id;
      if not found then
        raise exception 'A visit is already open.';
      end if;
      -- Same gate as the existing-row return above. A same-person retry still
      -- gets that unchanged snapshot. Another person does not.
      if v_row.person_id <> v_person and not private.is_admin() then
        raise exception 'Not allowed.';
      end if;
  end;

  if v_inserted and p_photo_audit is true and not (v_row.checklist_snapshot ? 'photo_audit') then
    raise exception 'Photo audit eligibility was not recorded.';
  end if;
  return to_jsonb(v_row);
end;
$$;


revoke all on function public.start_session(uuid, uuid, timestamptz, boolean, boolean, date) from public, anon;
grant execute on function public.start_session(uuid, uuid, timestamptz, boolean, boolean, date) to authenticated;

create or replace function public.complete_session(
  p_id uuid,
  p_end timestamptz,
  p_start_estimate timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.service_sessions;
  v_person uuid;
  v_start timestamptz;
  v_end timestamptz;
  v_estimated boolean;
  v_missing integer;
  v_photos integer;
  v_kc integer;
begin
  v_person := private.current_person_id();
  if v_person is null then
    raise exception 'Not signed in.';
  end if;
  select * into v_session from public.service_sessions where id = p_id for update;
  if not found then
    raise exception 'Visit not found.';
  end if;
  if v_session.person_id <> v_person and not private.is_admin() then
    raise exception 'Not allowed.';
  end if;
  if private.in_practice() and v_session.is_sandbox = false then
    raise exception 'Practice cannot change a live visit.';
  end if;
  if v_session.is_sandbox is distinct from private.in_practice() then
    raise exception 'Switch Practice mode so it matches this visit.';
  end if;
  if v_session.status = 'completed' then
    return to_jsonb(v_session);
  end if;
  if v_session.status = 'voided' then
    raise exception 'This visit was voided.';
  end if;

  select count(*) into v_missing
  from jsonb_array_elements(coalesce(v_session.checklist_snapshot -> 'sections', '[]'::jsonb)) sec
  cross join lateral jsonb_array_elements(coalesce(sec -> 'items', '[]'::jsonb)) item
  where coalesce((item ->> 'required')::boolean, true)
    and not (
      exists (
        select 1 from public.service_item_completions c
        where c.session_id = p_id
          and c.item_id = (item ->> 'id')::uuid
          and c.state in ('done', 'not_needed')
      )
      or (
        item ->> 'key' = 'start_milk_clean'
        and v_session.milk_clean_started_at is not null
      )
    );
  if v_missing > 0 then
    raise exception 'Required steps are still open.';
  end if;

  select count(*) into v_kc
  from public.service_item_completions c
  join public.checklist_items i on i.id = c.item_id
  join public.site_skus ss on ss.site_id = v_session.site_id and ss.sku_id = i.sku_id
  where c.session_id = p_id
    and c.state = 'done'
    and ss.kc_max is not null
    and not exists (
      select 1 from public.kc_confirmations k
      where k.session_id = p_id and k.sku_id = i.sku_id and k.confirmed
    );
  if v_kc > 0 then
    raise exception 'KC Manager lines are not confirmed.';
  end if;

  if coalesce((v_session.checklist_snapshot -> 'photo_audit' ->> 'required') = 'true', false) then
    select count(distinct shot_key) into v_photos
    from public.photo_audit_shots
    where session_id = p_id
      and shot_key in ('overall', 'cleaning', 'beans', 'powders', 'cups', 'closed', 'spouts');
    if v_photos < 7 then
      raise exception 'Photo audit shots are still missing.';
    end if;
  end if;

  v_estimated := v_session.start_estimated;
  v_start := v_session.start_at;
  if v_start is null then
    if p_start_estimate is null then
      raise exception 'Add a start time. Next time, tap Start now when you arrive.';
    end if;
    v_start := p_start_estimate;
    v_estimated := true;
  end if;
  v_end := coalesce(p_end, v_session.end_at, now());

  -- service_date stays as chosen at start. The clock does not move the day.
  update public.service_sessions
    set start_at = v_start,
        end_at = v_end,
        start_estimated = v_estimated,
        status = 'completed',
        submitted_at = coalesce(submitted_at, now())
    where id = p_id
    returning * into v_session;

  insert into public.site_item_state (site_id, item_id, last_done_at, last_done_by, is_sandbox, created_by)
  select v_session.site_id, c.item_id, v_session.end_at, v_session.person_id, v_session.is_sandbox, auth.uid()
  from public.service_item_completions c
  where c.session_id = p_id and c.state = 'done'
  on conflict (site_id, item_id) do update
    set last_done_at = excluded.last_done_at,
        last_done_by = excluded.last_done_by;
  return to_jsonb(v_session);
end;
$$;

create or replace function public.decide_correction(p_id uuid, p_approve boolean, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.time_corrections;
  v_before jsonb;
  v_after jsonb;
begin
  if not private.is_admin() then
    raise exception 'Not allowed.';
  end if;
  select * into v_row from public.time_corrections where id = p_id for update;
  if not found then
    raise exception 'Request not found.';
  end if;
  if v_row.status <> 'pending' then
    return to_jsonb(v_row);
  end if;

  if p_approve then
    select to_jsonb(s.*) into v_before from public.service_sessions s where s.id = v_row.session_id;
    update public.service_sessions
      set start_at = coalesce(v_row.requested_start, start_at),
          end_at = coalesce(v_row.requested_end, end_at)
      where id = v_row.session_id;
    -- Clock changes stay on the service day already saved. Do not redate from start_at.
    select to_jsonb(s.*) into v_after from public.service_sessions s where s.id = v_row.session_id;
    insert into public.audit_log (actor, table_name, row_id, action, before, after, reason, at, is_sandbox, created_by)
    values (
      auth.uid(), 'service_sessions', v_row.session_id, 'correction',
      v_before, v_after, coalesce(p_note, v_row.reason), now(), v_row.is_sandbox, auth.uid()
    );
  end if;

  update public.time_corrections
    set status = case when p_approve then 'approved' else 'rejected' end,
        decided_by = private.current_person_id(),
        decided_at = now(),
        decision_note = p_note
    where id = p_id
    returning * into v_row;
  return to_jsonb(v_row);
end;
$$;


revoke all on function public.start_fresh_practice(uuid, uuid, timestamptz) from public, anon;
drop function if exists public.start_fresh_practice(uuid, uuid, timestamptz);

create function public.start_fresh_practice(
  p_session uuid,
  p_new_id uuid,
  p_start timestamptz,
  p_service_date date default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person uuid;
  v_session public.service_sessions;
  v_site public.sites;
  v_open public.service_sessions;
  v_existing public.service_sessions;
begin
  v_person := private.current_person_id();
  if v_person is null then
    raise exception 'Not signed in.';
  end if;
  if p_session is null or p_new_id is null or p_start is null then
    raise exception 'Fresh start needs the current visit, a new visit, and a time.';
  end if;
  if p_session = p_new_id then
    raise exception 'The new visit must be a different id.';
  end if;
  perform private.accepted_service_date(p_service_date);
  if not private.in_practice() then
    raise exception 'Switch to Practice mode. Live visits were not changed.';
  end if;

  select * into v_session
  from public.service_sessions
  where id = p_session
  for update;
  if not found then
    raise exception 'Visit not found.';
  end if;
  if v_session.person_id <> v_person then
    raise exception 'Not allowed.';
  end if;
  if not v_session.is_sandbox then
    raise exception 'Live visits were not changed.';
  end if;

  select * into v_site from public.sites where id = v_session.site_id;
  if not found or not v_site.is_sandbox then
    raise exception 'Live visits were not changed.';
  end if;

  select * into v_existing
  from public.service_sessions
  where id = p_new_id
  for update;
  if found then
    if v_existing.person_id <> v_person
       or v_existing.site_id <> v_session.site_id
       or not v_existing.is_sandbox then
      raise exception 'Not allowed.';
    end if;
    if v_existing.status <> 'open' then
      raise exception 'Pick a new visit. Nothing was changed.';
    end if;
  end if;

  if v_session.status = 'voided' then
    select * into v_open
    from public.service_sessions
    where site_id = v_session.site_id
      and person_id = v_person
      and status = 'open'
      and is_sandbox
    for update;
    if found then
      return to_jsonb(v_open);
    end if;
    return public.start_session(p_new_id, v_session.site_id, p_start, false, null, p_service_date);
  end if;

  if v_session.status <> 'open' then
    raise exception 'This visit is already finished. It was not changed.';
  end if;

  update public.service_sessions
    set status = 'voided',
        notes = concat_ws(E'\n', notes, 'Set aside for a fresh practice visit.')
    where id = p_session
      and status = 'open'
      and person_id = v_person
      and is_sandbox;
  if not found then
    raise exception 'This visit was not changed.';
  end if;

  return public.start_session(p_new_id, v_session.site_id, p_start, false, null, p_service_date);
end;
$$;

revoke all on function public.start_fresh_practice(uuid, uuid, timestamptz, date) from public, anon;
grant execute on function public.start_fresh_practice(uuid, uuid, timestamptz, date) to authenticated;
