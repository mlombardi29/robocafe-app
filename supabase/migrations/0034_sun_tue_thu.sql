-- Sunday / Tuesday / Thursday service for U of T, live and practice.
-- Today and Schedule read sites.cadence. schedule_rules.rule is the stored
-- twin and no function reads it, so both checks widen and both rows move.
-- Value is sun_tue_thu (Sunday, Tuesday, Thursday). Sinai stays daily.
-- RBC stays show_days. site_closures is untouched.
-- Not applied to the hosted project by this file.
--
-- Rollback, after these rows are back on mwf and no row still uses sun_tue_thu:
--   update public.sites set cadence = 'mwf'
--     where id in (
--       '89f46b9b-469d-40b6-9ec6-f9e574f018e0',
--       '4f1302dd-cf85-489b-b297-0881783909f3'
--     )
--     or short_name in ('UofT', 'PRACTICE UofT');
--   update public.schedule_rules set rule = 'mwf'
--     where id in (
--       '67f13408-e73c-475b-998f-80d31b887c2e',
--       '5e4d1ca0-913a-49fe-88a5-71f0f184d792'
--     )
--     or site_id in (
--       select id from public.sites where short_name in ('UofT', 'PRACTICE UofT')
--     );
--   alter table public.sites drop constraint sites_cadence_check;
--   alter table public.sites add constraint sites_cadence_check
--     check (cadence in ('daily', 'mwf', 'show_days'));
--   alter table public.schedule_rules drop constraint schedule_rules_rule_check;
--   alter table public.schedule_rules add constraint schedule_rules_rule_check
--     check (rule in ('daily', 'mwf', 'show_days'));

do $$
declare
  r record;
begin
  for r in
    select rel.relname, con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname in ('sites', 'schedule_rules')
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%mwf%'
  loop
    execute format('alter table public.%I drop constraint %I', r.relname, r.conname);
  end loop;
end $$;

alter table public.sites
  add constraint sites_cadence_check
  check (cadence in ('daily', 'mwf', 'sun_tue_thu', 'show_days'));

alter table public.schedule_rules
  add constraint schedule_rules_rule_check
  check (rule in ('daily', 'mwf', 'sun_tue_thu', 'show_days'));

-- Hosted rows, by id. A fresh local seed uses other ids; the short-name
-- updates below cover that. Refuse if a hosted id exists on the wrong value
-- or the rule id is attached to a different site.
do $$
begin
  if exists (
    select 1
    from public.sites
    where id in (
      '89f46b9b-469d-40b6-9ec6-f9e574f018e0',
      '4f1302dd-cf85-489b-b297-0881783909f3'
    )
      and cadence not in ('mwf', 'sun_tue_thu')
  ) then
    raise exception 'refusing to change a U of T site whose cadence is not mwf';
  end if;

  if exists (
    select 1
    from public.schedule_rules
    where id in (
      '67f13408-e73c-475b-998f-80d31b887c2e',
      '5e4d1ca0-913a-49fe-88a5-71f0f184d792'
    )
      and (
        rule not in ('mwf', 'sun_tue_thu')
        or (id, site_id) not in (
          ('67f13408-e73c-475b-998f-80d31b887c2e'::uuid, '89f46b9b-469d-40b6-9ec6-f9e574f018e0'::uuid),
          ('5e4d1ca0-913a-49fe-88a5-71f0f184d792'::uuid, '4f1302dd-cf85-489b-b297-0881783909f3'::uuid)
        )
      )
  ) then
    raise exception 'refusing to change a U of T schedule rule that is not mwf on its site';
  end if;
end $$;

update public.sites
set cadence = 'sun_tue_thu'
where id in (
  '89f46b9b-469d-40b6-9ec6-f9e574f018e0',
  '4f1302dd-cf85-489b-b297-0881783909f3'
)
  and cadence = 'mwf';

update public.sites
set cadence = 'sun_tue_thu'
where short_name in ('UofT', 'PRACTICE UofT')
  and cadence = 'mwf';

update public.schedule_rules
set rule = 'sun_tue_thu'
where (id, site_id) in (
  ('67f13408-e73c-475b-998f-80d31b887c2e'::uuid, '89f46b9b-469d-40b6-9ec6-f9e574f018e0'::uuid),
  ('5e4d1ca0-913a-49fe-88a5-71f0f184d792'::uuid, '4f1302dd-cf85-489b-b297-0881783909f3'::uuid)
)
  and rule = 'mwf';

update public.schedule_rules as rules
set rule = 'sun_tue_thu'
from public.sites as sites
where rules.site_id = sites.id
  and sites.short_name in ('UofT', 'PRACTICE UofT')
  and rules.rule = 'mwf';

do $$
begin
  if exists (
    select 1
    from public.sites
    where (
      id in (
        '89f46b9b-469d-40b6-9ec6-f9e574f018e0',
        '4f1302dd-cf85-489b-b297-0881783909f3'
      )
      or short_name in ('UofT', 'PRACTICE UofT')
    )
      and cadence = 'mwf'
  ) then
    raise exception 'U of T cadence is still mwf';
  end if;

  if exists (
    select 1
    from public.schedule_rules as rules
    join public.sites as sites on sites.id = rules.site_id
    where (
      rules.id in (
        '67f13408-e73c-475b-998f-80d31b887c2e',
        '5e4d1ca0-913a-49fe-88a5-71f0f184d792'
      )
      or sites.short_name in ('UofT', 'PRACTICE UofT')
    )
      and rules.rule = 'mwf'
  ) then
    raise exception 'U of T schedule rule is still mwf';
  end if;
end $$;
