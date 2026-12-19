-- Syrup cleaning every 2 days, with a daily top-up step after it.
-- Applies to the three non-sandbox published templates (s35, s22, s5).
-- Does not rewrite service_sessions.checklist_snapshot, so open and completed
-- visits keep the steps they started with.
--
-- stamp_visit_not_needed is the live 0016 definition with 'syrup' removed from
-- the not_needed_allowed = false blocklist, matching milk_bag. syrup_topups is
-- not added to that list, so Not needed stays allowed when bottles are full.
--
-- Idempotent: syrup is updated only when title or cadence still differs;
-- syrup_topups is inserted only when missing; later positions shift only when
-- the slot after syrup is still occupied. Position moves use a temporary
-- offset so the non-deferrable UNIQUE(section_id, position) constraint holds,
-- including retired rows. Locates items by key = 'syrup' and is_sandbox = false
-- so this file works on a fresh seeded database and on the live database.

create or replace function private.stamp_visit_not_needed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  denied text[] := array[
    'kc_sign_in', 'gloves', 'maintenance_mode', 'long_water', 'start_milk_clean',
    'powder_clean', 'glass', 'wipe_cameo', 'door_check', 'exit_maint', 'test_drink'
  ];
begin
  if new.checklist_snapshot is null then
    return new;
  end if;
  new.checklist_snapshot := jsonb_set(
    new.checklist_snapshot,
    '{sections}',
    coalesce((
      select jsonb_agg(
        jsonb_set(
          sec,
          '{items}',
          coalesce((
            select jsonb_agg(
              case
                when item->>'key' = any (denied) then item || jsonb_build_object('not_needed_allowed', false)
                else item || jsonb_build_object('not_needed_allowed', true)
              end
              order by ord
            )
            from jsonb_array_elements(coalesce(sec->'items', '[]'::jsonb)) with ordinality as t(item, ord)
          ), '[]'::jsonb)
        )
        order by sord
      )
      from jsonb_array_elements(coalesce(new.checklist_snapshot->'sections', '[]'::jsonb)) with ordinality as s(sec, sord)
    ), '[]'::jsonb)
  );
  return new;
end;
$$;

revoke all on function private.stamp_visit_not_needed() from public, anon, authenticated;

do $$
declare
  r record;
  v_target integer;
  v_details text := $txt$1. Check syrup bottle levels and top up as needed.
2. Push the nozzles at the end of the tubes fully down so they reach deep into the liquid, not just the surface.
3. Make sure caps are tight on top.$txt$;
begin
  for r in
    select i.id, i.section_id, i.position, s.template_id
    from public.checklist_items i
    join public.checklist_sections s on s.id = i.section_id
    join public.checklist_templates t on t.id = s.template_id
    join public.models m on m.id = t.model_id
    where i.key = 'syrup'
      and i.is_sandbox = false
      and s.is_sandbox = false
      and t.is_sandbox = false
      and t.published
      and m.code in ('s35', 's22', 's5')
  loop
    update public.checklist_items
    set title = 'Syrup cleaning',
        cadence_type = 'every_n_days',
        cadence_days = 2,
        required = true,
        status = 'active'
    where id = r.id
      and (
        title is distinct from 'Syrup cleaning'
        or cadence_type is distinct from 'every_n_days'
        or cadence_days is distinct from 2
        or required is distinct from true
        or status is distinct from 'active'
      );

    v_target := r.position + 1;

    if not exists (
      select 1
      from public.checklist_items
      where section_id = r.section_id
        and key = 'syrup_topups'
    ) then
      if exists (
        select 1
        from public.checklist_items
        where section_id = r.section_id
          and position = v_target
      ) then
        -- Shift every later row, including retired ones, without colliding on
        -- UNIQUE(section_id, position). Highest positions move first via the
        -- temporary offset, then land on position + 1.
        update public.checklist_items
        set position = position + 1000
        where section_id = r.section_id
          and position >= v_target;

        update public.checklist_items
        set position = position - 999
        where section_id = r.section_id
          and position >= v_target + 1000;
      end if;

      insert into public.checklist_items (
        section_id, position, key, title, details, required, cadence_type, cadence_days,
        locked_during_clean, blocks_clean_start, status, is_sandbox
      ) values (
        r.section_id, v_target, 'syrup_topups', 'Syrup top-ups', v_details,
        true, 'every_visit', null,
        false, false, 'active', false
      );

      update public.checklist_templates
      set version = version + 1
      where id = r.template_id;
    else
      update public.checklist_items
      set title = 'Syrup top-ups',
          details = v_details,
          required = true,
          cadence_type = 'every_visit',
          cadence_days = null,
          status = 'active'
      where section_id = r.section_id
        and key = 'syrup_topups'
        and (
          title is distinct from 'Syrup top-ups'
          or details is distinct from v_details
          or required is distinct from true
          or cadence_type is distinct from 'every_visit'
          or cadence_days is not null
          or status is distinct from 'active'
        );
    end if;
  end loop;
end $$;
