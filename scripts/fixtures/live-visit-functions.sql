-- The visit functions as installed on the hosted project before 0036.
-- Used only to prove 0036 applies onto that shape. Not a migration.

create or replace function public.start_session(
  p_id uuid,
  p_site uuid,
  p_start timestamptz,
  p_estimated boolean default false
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
begin
  v_person := public.current_person_id();
  if v_person is null then
    raise exception 'Not signed in.';
  end if;
  if p_id is null or p_site is null or p_start is null then
    raise exception 'Start needs a session, a site, and a time.';
  end if;

  select * into v_row from public.service_sessions where id = p_id;
  if found then
    if v_row.person_id <> v_person and not public.is_admin() then
      raise exception 'Not allowed.';
    end if;
    return to_jsonb(v_row);
  end if;

  select * into v_site from public.sites where id = p_site;
  if not found then
    raise exception 'Site not found.';
  end if;
  if not public.can_see_site(p_site) then
    raise exception 'Not allowed.';
  end if;
  if not v_site.active and not public.is_admin() then
    raise exception 'This kiosk is offline for the season.';
  end if;

  v_practice := public.in_practice();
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
            where i.section_id = s.id and i.status is distinct from 'retired'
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

  begin
    insert into public.service_sessions (
      id, site_id, person_id, template_id, template_version, checklist_snapshot,
      service_date, start_at, start_estimated, status, idempotency_key, created_by, is_sandbox
    ) values (
      p_id, p_site, v_person, v_template.id, v_template.version, v_snap,
      public.toronto_date(p_start), p_start, coalesce(p_estimated, false), 'open', p_id, auth.uid(), v_site.is_sandbox
    )
    returning * into v_row;
  exception
    when unique_violation then
      select * into v_row from public.service_sessions where id = p_id;
      if not found then
        raise;
      end if;
  end;
  return to_jsonb(v_row);
end;
$$;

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
begin
  v_person := public.current_person_id();
  if v_person is null then
    raise exception 'Not signed in.';
  end if;
  select * into v_session from public.service_sessions where id = p_id for update;
  if not found then
    raise exception 'Visit not found.';
  end if;
  if v_session.person_id <> v_person and not public.is_admin() then
    raise exception 'Not allowed.';
  end if;
  if v_session.status = 'completed' then
    return to_jsonb(v_session);
  end if;
  if v_session.status = 'voided' then
    raise exception 'This visit was voided.';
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

  update public.service_sessions
    set start_at = v_start,
        end_at = v_end,
        start_estimated = v_estimated,
        service_date = public.toronto_date(v_start),
        status = 'completed',
        submitted_at = coalesce(submitted_at, now())
    where id = p_id
    returning * into v_session;

  insert into public.site_item_state (site_id, item_id, last_done_at, last_done_by, is_sandbox, created_by)
  select v_session.site_id, c.item_id, v_session.end_at, v_session.person_id, v_session.is_sandbox, auth.uid()
  from public.service_item_completions c
  where c.session_id = p_id
    and c.state = 'done'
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
  v_session public.service_sessions;
  v_start timestamptz;
  v_end timestamptz;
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
    if v_row.requested_start is null and v_row.requested_end is null then
      raise exception 'This request has no new start or end time. Reject it and ask the tech to send the times.';
    end if;

    select * into v_session from public.service_sessions where id = v_row.session_id for update;
    if not found then
      raise exception 'Visit not found.';
    end if;

    v_start := coalesce(v_row.requested_start, v_session.start_at);
    v_end := coalesce(v_row.requested_end, v_session.end_at);

    if v_start is not distinct from v_session.start_at
       and v_end is not distinct from v_session.end_at then
      raise exception 'This request does not change the visit times.';
    end if;

    if v_start is null or v_end is null or v_end <= v_start then
      raise exception 'The corrected end time must be after the start time.';
    end if;

    v_before := to_jsonb(v_session);
    update public.service_sessions
      set start_at = v_start,
          end_at = v_end
      where id = v_row.session_id;
    update public.service_sessions
      set service_date = public.toronto_date(start_at)
      where id = v_row.session_id
        and start_at is not null;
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
