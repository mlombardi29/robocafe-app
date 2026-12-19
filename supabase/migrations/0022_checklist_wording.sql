-- Checklist wording. Applies to the shared model templates, so live and practice
-- kiosks both pick it up. Does not update service_sessions.checklist_snapshot,
-- so open and completed visits keep the steps they started with.
-- UofT "Cup and drink garbage" is retired in place (row kept, completions kept).
-- Sinai keeps that step. RBC (s5) wording is unchanged.
-- Idempotent: a second run changes a row only when its text or flag still differs,
-- and skips the template-version bump in that case.

do $$
declare
  r record;
begin
  for r in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'checklist_items'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%status%'
  loop
    execute format('alter table public.checklist_items drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.checklist_items
  add constraint checklist_items_status_check
  check (status in ('active', 'pending_validation', 'retired'));

-- New visits copy checklist_items into the snapshot. Hide retired rows there,
-- whichever start_session signature is installed (4-arg on 0001, 5-arg after 0014).
do $$
declare
  def text;
  fn oid;
  patched integer := 0;
begin
  for fn in
    select p.oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'start_session'
  loop
    def := pg_get_functiondef(fn);
    if def like '%i.status is distinct from ''retired''%' then
      patched := patched + 1;
      continue;
    end if;
    if position('where i.section_id = s.id' in def) = 0 then
      raise exception 'start_session snapshot query was not recognized. Retired steps were not hidden.';
    end if;
    def := replace(
      def,
      'where i.section_id = s.id',
      'where i.section_id = s.id and i.status is distinct from ''retired'''
    );
    execute def;
    patched := patched + 1;
  end loop;
  if patched = 0 then
    raise exception 'start_session was not found. Retired steps were not hidden.';
  end if;
end $$;

update public.checklist_items i
set details = v.details
from public.checklist_sections s
join public.checklist_templates t on t.id = s.template_id
join public.models m on m.id = t.model_id
cross join (
  select $txt$1. On the pick-up tablet, go to Robot API.
2. Press Get Weight. It should read 0 g.
3. Press Close Claw and place the weighing cup from the top into the claw.
4. Press Get Weight. 190–210 g inclusive is successful.
5. Remove the weighing cup. Open the claw using the button.
6. If the weight is outside that range, still remove the cup and open the claw, then press Auto Calibrate. The robot picks up the cup itself.
7. When it does, read the displayed weight. It should say 200 and success.

Additional info
Do not press a manual Calibrate 200 command. This weight check is not the cup presence sensor.$txt$ as details
) v
where i.section_id = s.id
  and i.key = 'arm_calibration'
  and m.code = 's35'
  and i.details is distinct from v.details;

update public.checklist_items i
set details = v.details
from public.checklist_sections s
join public.checklist_templates t on t.id = s.template_id
join public.models m on m.id = t.model_id
cross join (
  select $txt$1. In the Robot API, move the arm to single hot cup. Look at the light on the sensor on the side of the robot arm, near the wrist of the claw.
2. Move the arm to single cold cup. Look at that same light again.
3. Both times, the light on the sensor on the side of the robot arm, near the wrist of the claw, should be solid green. If it is, you are done.
4. If not, very gently wipe the shiny reflective surface only, then check again.

Additional info
Mount Sinai only. Even a tiny bump can knock the sensor out of line. Wipe softly. Note it if cleaning was needed. This is not the robot arm weight / Auto Calibrate check.$txt$ as details
) v
where i.section_id = s.id
  and i.key = 'arm_sensor'
  and m.code = 's35'
  and i.details is distinct from v.details;

update public.checklist_items i
set title = v.title,
    blocks_clean_start = v.blocks_clean_start
from public.checklist_sections s
join public.checklist_templates t on t.id = s.template_id
join public.models m on m.id = t.model_id
cross join (
  select 'Empty puck drawer, if needed'::text as title, false as blocks_clean_start
) v
where i.section_id = s.id
  and i.key = 'empty_pucks'
  and m.code = 's35'
  and (i.title is distinct from v.title or i.blocks_clean_start is distinct from v.blocks_clean_start);

update public.checklist_items i
set details = v.details
from public.checklist_sections s
join public.checklist_templates t on t.id = s.template_id
join public.models m on m.id = t.model_id
cross join (
  select $txt$1. Scroll through the product pages on the Cameo. You may need to press Next a few times.
2. Select the Long Water Pour 2x-3x.
3. With a container underneath the Cameo nozzle, this water will be used for the syrup cleaning. You may need to dispense it twice.$txt$ as details
) v
where i.section_id = s.id
  and i.key = 'long_water'
  and m.code = 's35'
  and i.details is distinct from v.details;

update public.checklist_items i
set details = v.details
from public.checklist_sections s
join public.checklist_templates t on t.id = s.template_id
join public.models m on m.id = t.model_id
cross join (
  select $txt$1. Open the syrup drawer.
2. Press Clean.
3. Follow the prompts on the syrup screen.
4. Use scalding hot water for cleaning.
5. At the final tube refill, when syrup is visible from all spouts, press OK so it does not keep pouring.
6. Wipe the bottles with hot water.
7. Push the nozzles at the end of the tubes fully down so they reach deep into the liquid, not just the surface.
8. Caps tight on top.
9. Run a pipe cleaner through the syrup nozzles so they don't clog.

Additional info
At UofT (2.2), move the cup holder out of the way. At Sinai (3.5) and RBC (S5), park the robotic arm out of the way.$txt$ as details
) v
where i.section_id = s.id
  and i.key = 'syrup'
  and m.code in ('s35', 's22')
  and i.details is distinct from v.details;

update public.checklist_items i
set details = v.details
from public.checklist_sections s
join public.checklist_templates t on t.id = s.template_id
join public.models m on m.id = t.model_id
cross join (
  select $txt$1. Lay a damp paper towel under the dispenser first to catch fallout.
2. Turn the nozzles upward and take out the funnels.
3. Check for powder buildup or residue. If there is residue, deep clean it, and it must be completely dry before you put it back. Wetness causes more buildup.
4. Vacuum any loose powder with the handheld vacuum.
5. Turn all three powder spouts back to down-facing, or powder drinks come out as plain hot water.$txt$ as details
) v
where i.section_id = s.id
  and i.key = 'powder_clean'
  and m.code = 's35'
  and i.details is distinct from v.details;

update public.checklist_items i
set details = v.details
from public.checklist_sections s
join public.checklist_templates t on t.id = s.template_id
join public.models m on m.id = t.model_id
cross join (
  select $txt$1. Lay a damp paper towel under the dispenser first to catch fallout.
2. Turn the nozzles upward and take out the funnels.
3. Check for powder buildup or residue. If there is residue, deep clean it, and it must be completely dry before you put it back. Wetness causes more buildup.
4. Vacuum any loose powder with the handheld vacuum.
5. Turn all three powder spouts back to down-facing, or powder drinks come out as plain hot water.

Additional info
Powdered matcha is not in use right now — do not spend time servicing an unused matcha container.$txt$ as details
) v
where i.section_id = s.id
  and i.key = 'powder_clean'
  and m.code = 's22'
  and i.details is distinct from v.details;

update public.checklist_items i
set details = v.details
from public.checklist_sections s
join public.checklist_templates t on t.id = s.template_id
join public.models m on m.id = t.model_id
cross join (select 'Fill only if below half.'::text as details) v
where i.section_id = s.id
  and i.key = 'powder_fill'
  and m.code = 's35'
  and i.details is distinct from v.details;

update public.checklist_items i
set details = v.details
from public.checklist_sections s
join public.checklist_templates t on t.id = s.template_id
join public.models m on m.id = t.model_id
cross join (
  select $txt$1. When the kiosk is running, the drink elevators move up and down to the customer opening.
2. Before you close up, make sure nothing is sitting in their path, especially above them.
3. A blocked elevator stops the kiosk and can break it.

Additional info
Other doors on the kiosk are separate. Do not block those either.$txt$ as details
) v
where i.section_id = s.id
  and i.key = 'door_check'
  and m.code = 's35'
  and i.details is distinct from v.details;

update public.checklist_items i
set details = v.details
from public.checklist_sections s
join public.checklist_templates t on t.id = s.template_id
join public.models m on m.id = t.model_id
cross join (select 'Press the logo 5x.'::text as details) v
where i.section_id = s.id
  and i.key = 'exit_maint'
  and m.code in ('s35', 's22')
  and i.details is distinct from v.details;

update public.checklist_items i
set details = v.details
from public.checklist_sections s
join public.checklist_templates t on t.id = s.template_id
join public.models m on m.id = t.model_id
cross join (select 'Use a toothbrush on the bottom nozzles to clear build-up.'::text as details) v
where i.section_id = s.id
  and i.key = 'deep_clean_nozzles'
  and m.code in ('s35', 's22')
  and i.details is distinct from v.details;

update public.checklist_items i
set details = v.details
from public.checklist_sections s
join public.checklist_templates t on t.id = s.template_id
join public.models m on m.id = t.model_id
cross join (
  select 'Order a milk-based test drink (like a latte) so the frother runs its self-rinse. Check it comes out correctly. The drink must include milk.'::text as details
) v
where i.section_id = s.id
  and i.key = 'test_drink'
  and m.code = 's22'
  and i.details is distinct from v.details;

update public.checklist_items i
set status = 'retired'
from public.checklist_sections s
join public.checklist_templates t on t.id = s.template_id
join public.models m on m.id = t.model_id
where i.section_id = s.id
  and i.key = 'garbage'
  and m.code = 's22'
  and i.status is distinct from 'retired';
