/**
 * Applies the migrations to an in-process Postgres and checks RLS.
 * Does not touch the hosted project.
 *
 * Run: cd app && npx tsx ../scripts/rls-test.ts
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../app/package.json", import.meta.url));
const { PGlite } = require("@electric-sql/pglite") as typeof import("@electric-sql/pglite");

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const ADMIN = "11111111-1111-4111-8111-111111111111";
const TECH = "22222222-2222-4222-8222-222222222222";
const TRAINEE = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";

function assert(cond: unknown, message: string) {
  if (!cond) throw new Error(message);
}

async function main() {
  const gas = readFileSync(resolve(root, "drive-relay/Code.gs"), "utf8");
  assert(!gas.includes("e.headers") && !gas.includes(".headers"), "Apps Script reads a request header");
  assert(gas.includes("postData") && gas.includes("relayToken"), "Apps Script does not read the token from postData");
  const waitAt = gas.indexOf("waitLock");
  const callAt = gas.indexOf("handleLocked_(body)");
  const releaseAt = gas.indexOf("releaseLock");
  assert(waitAt >= 0 && waitAt < callAt && callAt < releaseAt, "find/create is not inside the script lock");
  const lockedFn = gas.slice(gas.indexOf("function handleLocked_"));
  assert(lockedFn.indexOf("findInFolder_") < lockedFn.indexOf("createFile") && lockedFn.indexOf("createFile") < lockedFn.indexOf("setDescription"), "a file is created before its idempotency description");

  const db = new PGlite();
  await db.exec(`
    create schema if not exists auth;
    create or replace function auth.uid() returns uuid
    language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `);
  for (const file of [
    "0001_schema.sql",
    "0002_rls_grants.sql",
    "0003_seed_content.sql",
    "0004_sandbox.sql",
    "0005_harden_definer_functions.sql",
    "0006_fresh_practice.sql",
    "0007_milk_lock_not_needed.sql",
    "0008_phase1_batches.sql",
    "0009_phase2_pay_inventory.sql",
    "0010_milk_order_guidance.sql",
    "0011_ops_batch.sql",
    "0012_photo_audit_grandfather.sql",
    "0013_preview_relay_guards.sql",
    "0014_atomic_photo_relay.sql",
    "0015_servicing_feedback.sql",
    "0016_servicing_ops_facts.sql",
  ]) {
    const sql = readFileSync(resolve(root, "supabase/migrations", file), "utf8");
    await db.exec(sql);
  }

  const live = await db.query<{ id: string }>(
    "select id from public.sites where name = 'Mount Sinai Hospital'",
  );
  const practice = await db.query<{ id: string }>(
    "select id from public.sites where name like 'PRACTICE%' and cadence = 'daily'",
  );
  const sinai = live.rows[0].id;
  const practiceSinai = practice.rows[0].id;

  await db.exec(`
    insert into public.people (id, auth_user_id, full_name, goes_by, role, active, mode) values
      ('${ADMIN}', '${ADMIN}', 'Admin Example', 'Admin', 'admin', true, 'live'),
      ('${TECH}', '${TECH}', 'Tech Example', 'Tech', 'tech', true, 'live'),
      ('${TRAINEE}', '${TRAINEE}', 'Trainee Example', 'Trainee', 'trainee', true, 'live'),
      ('${OTHER}', '${OTHER}', 'Other Example', 'Other', 'tech', true, 'live');
    insert into public.person_sites (person_id, site_id) values ('${TECH}', '${sinai}');
  `);

  async function asUser<T extends Record<string, unknown>>(userId: string | null, sql: string) {
    return db.transaction(async (tx) => {
      await tx.exec("set local role authenticated");
      if (userId) await tx.exec(`select set_config('request.jwt.claim.sub', '${userId}', true)`);
      return tx.query<T>(sql);
    });
  }

  async function fails(userId: string | null, sql: string) {
    try {
      await asUser(userId, sql);
      return false;
    } catch {
      return true;
    }
  }

  async function errorIncludes(userId: string | null, sql: string, text: string) {
    try {
      await asUser(userId, sql);
      return false;
    } catch (err) {
      return String(err).toLowerCase().includes(text.toLowerCase());
    }
  }

  const anonDenied = await fails(null, "select * from public.sites");
  // anon is a different role
  let anonBlocked = false;
  try {
    await db.transaction(async (tx) => {
      await tx.exec("set local role anon");
      await tx.query("select * from public.sites");
    });
  } catch {
    anonBlocked = true;
  }
  assert(anonBlocked || anonDenied, "anon can read a table");

  let pinsBlocked = false;
  try {
    await db.transaction(async (tx) => {
      await tx.exec("set local role authenticated");
      await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
      await tx.query("select * from public.auth_pins");
    });
  } catch {
    pinsBlocked = true;
  }
  assert(pinsBlocked, "auth_pins is readable");

  const techSites = await asUser<{ name: string }>(
    TECH,
    "select name from public.sites order by name",
  );
  assert(techSites.rows.some((row) => row.name === "Mount Sinai Hospital"), "assigned tech cannot see Sinai");
  assert(!techSites.rows.some((row) => row.name.includes("UofT")), "tech can see an unassigned live site");
  assert(!techSites.rows.some((row) => row.name.startsWith("PRACTICE")), "live tech can see practice sites");

  const traineeSites = await asUser<{ name: string; is_sandbox: boolean }>(
    TRAINEE,
    "select name, is_sandbox from public.sites",
  );
  assert(traineeSites.rows.length > 0, "trainee sees no practice sites");
  assert(traineeSites.rows.every((row) => row.is_sandbox), "trainee can read a live site");

  await db.exec(`update public.people set mode = 'practice' where id = '${TECH}'`);
  const practiceView = await asUser<{ is_sandbox: boolean }>(TECH, "select is_sandbox from public.sites");
  assert(practiceView.rows.every((row) => row.is_sandbox), "tech in practice can read live rows");

  const liveWriteBlocked = await fails(
    TECH,
    `insert into public.service_sessions (site_id, person_id, service_date, status, is_sandbox)
     values ('${sinai}', '${TECH}', current_date, 'open', false)`,
  );
  assert(liveWriteBlocked, "tech in practice wrote a live session");

  await db.exec(`update public.people set mode = 'live' where id = '${TECH}'`);
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
    for (let i = 0; i < 5; i += 1) {
      await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-09T15:00:00Z')`, [
        "66666666-6666-4666-8666-666666666666",
        sinai,
      ]);
    }
  });
  const count = await db.query<{ n: number }>(
    "select count(*)::int as n from public.service_sessions where id = '66666666-6666-4666-8666-666666666666'",
  );
  assert(count.rows[0].n === 1, "start_session was not idempotent");

  const item = await db.query<{ id: string }>(
    `select i.id from public.checklist_items i
     join public.checklist_sections s on s.id = i.section_id
     join public.checklist_templates t on t.id = s.template_id
     join public.models m on m.id = t.model_id
     where m.code = 's35' and i.key = 'gloves' limit 1`,
  );
  const key = "77777777-7777-4777-8777-777777777777";
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
    for (let rev = 1; rev <= 3; rev += 1) {
      await tx.query(
        `select public.save_completion($1,$2,'done',null,'',null,$3,$4,'gloves')`,
        ["66666666-6666-4666-8666-666666666666", item.rows[0].id, rev, key],
      );
    }
  });
  const completions = await db.query<{ n: number }>(
    "select count(*)::int as n from public.service_item_completions where session_id = '66666666-6666-4666-8666-666666666666'",
  );
  assert(completions.rows[0].n === 1, "completion replay created extra rows");

  const requiredSteps = await db.query<{ id: string; key: string }>(`
    select item->>'id' as id, item->>'key' as key
    from public.service_sessions sess,
      jsonb_array_elements(sess.checklist_snapshot->'sections') sec,
      jsonb_array_elements(sec->'items') item
    where sess.id = '66666666-6666-4666-8666-666666666666'
      and coalesce((item->>'required')::boolean, true)
  `);
  await db.exec(`
    update public.service_sessions
    set checklist_snapshot = regexp_replace(checklist_snapshot::text, ',\\s*"not_needed_allowed"\\s*:\\s*(true|false)', '', 'g')::jsonb
    where id = '66666666-6666-4666-8666-666666666666'
  `);
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
    let n = 0;
    for (const row of requiredSteps.rows) {
      if (row.key === "gloves") continue;
      n += 1;
      const idem = `88888888-8888-4888-8888-${n.toString(16).padStart(12, "0")}`;
      await tx.query(
        `select public.save_completion($1,$2,'not_needed',null,'',null,1,$3,$4)`,
        ["66666666-6666-4666-8666-666666666666", row.id, idem, row.key],
      );
    }
  });
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
    await tx.query(`select public.complete_session('66666666-6666-4666-8666-666666666666', null, null)`);
  });
  let locked = false;
  try {
    await db.transaction(async (tx) => {
      await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
      await tx.exec(
        "update public.service_sessions set start_at = start_at + interval '1 hour' where id = '66666666-6666-4666-8666-666666666666'",
      );
    });
  } catch (err) {
    locked = String(err).includes("locked") || String(err).includes("Submitted");
    if (!locked) throw err;
  }
  assert(locked, "tech changed a submitted time");

  const resumeId = "99999999-9999-4999-8999-999999999999";
  await asUser(TECH, `select public.start_session('${resumeId}', '${sinai}', '2026-12-02T14:00:00Z')`);
  const paused = await asUser<{ id: string }>(
    TECH,
    `update public.service_sessions set end_at = '2026-12-02T15:00:00Z' where id = '${resumeId}' returning id`,
  );
  assert(paused.rows.length === 1, "the visit owner could not pause");
  const resumed = await asUser<{ id: string }>(
    TECH,
    `update public.service_sessions set end_at = null where id = '${resumeId}' returning id`,
  );
  assert(resumed.rows.length === 1, "the visit owner could not resume");
  const cleared = await db.query<{ end_at: string | null }>(`select end_at from public.service_sessions where id = '${resumeId}'`);
  assert(cleared.rows[0]?.end_at == null, "resume left a clock-out time");
  const otherPaused = await asUser<{ id: string }>(
    OTHER,
    `update public.service_sessions set end_at = '2026-12-02T16:00:00Z' where id = '${resumeId}' returning id`,
  );
  assert(otherPaused.rows.length === 0, "another tech changed this visit's clock-out");
  const beforeSubmitted = await db.query<{ end_at: string | null }>(
    "select end_at::text from public.service_sessions where id = '66666666-6666-4666-8666-666666666666'",
  );
  const submittedResume = await asUser<{ id: string }>(
    TECH,
    "update public.service_sessions set end_at = null where id = '66666666-6666-4666-8666-666666666666' returning id",
  );
  const afterSubmitted = await db.query<{ end_at: string | null }>(
    "select end_at::text from public.service_sessions where id = '66666666-6666-4666-8666-666666666666'",
  );
  assert(submittedResume.rows.length === 0, "a submitted visit could be resumed");
  assert(afterSubmitted.rows[0]?.end_at === beforeSubmitted.rows[0]?.end_at, "a submitted visit lost its clock-out");
  await db.exec(`update public.service_sessions set status = 'completed', submitted_at = now() where id = '${resumeId}'`);

  const sensorSinai = await db.query<{ details: string; status: string }>(`
    select i.details, i.status
    from public.checklist_items i
    join public.checklist_sections s on s.id = i.section_id
    join public.checklist_templates t on t.id = s.template_id
    join public.models m on m.id = t.model_id
    where i.key = 'arm_sensor' and m.code = 's35' limit 1
  `);
  assert(sensorSinai.rows[0].status === "active", "Sinai arm sensor should be active");
  assert(sensorSinai.rows[0].details.includes("solid green"), "Sinai arm sensor criteria missing");
  const sensorRbc = await db.query<{ details: string }>(`
    select i.details
    from public.checklist_items i
    join public.checklist_sections s on s.id = i.section_id
    join public.checklist_templates t on t.id = s.template_id
    join public.models m on m.id = t.model_id
    where i.key = 'arm_sensor' and m.code = 's5' limit 1
  `);
  assert(sensorRbc.rows[0].details.includes("Mount Sinai only"), "RBC arm sensor must stay Sinai-only");
  const opening = await db.query<{ opening_time: string | null }>(
    "select opening_time from public.sites where short_name = 'UofT' and is_sandbox = false",
  );
  assert(opening.rows[0].opening_time == null, "UofT opening time was set");
  const people = await db.query<{ n: number }>("select count(*)::int as n from public.people");
  assert(people.rows[0].n === 4, "seed created people");

  const helperExposed = await db.query<{ exposed: boolean }>(`
    select bool_or(has_function_privilege('authenticated', p.oid, 'execute')) as exposed
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'current_person_id', 'is_active', 'is_admin', 'in_practice',
        'can_see_site', 'can_write', 'toronto_date'
      )
  `);
  assert(helperExposed.rows[0].exposed !== true, "a public helper is still executable by authenticated");

  const policy = await db.query<{ qual: string }>(
    "select qual from pg_policies where schemaname = 'public' and policyname = 'people_select'",
  );
  assert(policy.rows[0].qual.includes("private.is_admin"), "policies no longer call the private helper");

  const mutable = await db.query<{ n: number }>(`
    select count(*)::int as n
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where p.prosecdef
      and n.nspname in ('public', 'private')
      and not exists (
        select 1
        from unnest(coalesce(p.proconfig, array[]::text[])) cfg
        where cfg like 'search_path=%'
      )
  `);
  assert(mutable.rows[0].n === 0, "a security-definer function has no fixed search_path");

  for (const sql of [
    "select public.reset_sandbox()",
    "select public.decide_correction('00000000-0000-4000-8000-000000000001', true, 'no')",
    "select public.set_training_status('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'solo', 0)",
    "select public.void_session('00000000-0000-4000-8000-000000000001', 'no')",
  ]) {
    let blocked = false;
    try {
      await asUser(TECH, sql);
    } catch (err) {
      blocked = String(err).includes("Not allowed");
      if (!blocked) throw err;
    }
    assert(blocked, `tech was allowed to run ${sql}`);
  }

  const traineeLive = await asUser<{ n: number }>(
    TRAINEE,
    "select count(*)::int as n from public.sites where is_sandbox = false",
  );
  assert(traineeLive.rows[0].n === 0, "trainee can read a live site");
  const traineeWrite = await fails(
    TRAINEE,
    `insert into public.service_sessions (site_id, person_id, service_date, status, is_sandbox)
     values ('${sinai}', '${TRAINEE}', current_date, 'open', false)`,
  );
  assert(traineeWrite, "trainee wrote a live visit");

  const practiceOpen = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
  const practiceNew = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
  const practiceReplay = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
  const practiceDone = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4";
  const traineeOpen = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5";
  const traineeNew = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6";
  const liveDoneAt = "2026-01-15T12:00:00Z";
  const practiceDoneAt = "2026-02-15T12:00:00Z";

  await db.exec(`update public.people set mode = 'practice' where id = '${TECH}'`);
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-10T15:00:00Z')`, [
      practiceOpen,
      practiceSinai,
    ]);
    await tx.query(
      `select public.save_completion($1,$2,'done','','kept',null,1,$3,'gloves')`,
      [practiceOpen, item.rows[0].id, "88888888-8888-4888-8888-888888888888"],
    );
  });
  await db.exec(`
    update public.service_sessions
      set milk_clean_started_at = '2026-11-10T15:05:00Z'
      where id = '${practiceOpen}';
    insert into public.site_item_state (site_id, item_id, last_done_at, is_sandbox)
    values
      ('${sinai}', '${item.rows[0].id}', '${liveDoneAt}', false),
      ('${practiceSinai}', '${item.rows[0].id}', '${practiceDoneAt}', true)
    on conflict (site_id, item_id) do update
      set last_done_at = excluded.last_done_at;
  `);
  const beforeCounts = await db.query<{ sessions: number; completions: number }>(`
    select
      (select count(*)::int from public.service_sessions) as sessions,
      (select count(*)::int from public.service_item_completions where session_id = '${practiceOpen}') as completions
  `);

  await db.exec(`update public.people set mode = 'live' where id = '${TECH}'`);
  let liveModeBlocked = false;
  try {
    await asUser(
      TECH,
      `select public.start_fresh_practice('${practiceOpen}', '${practiceNew}', '2026-11-11T15:00:00Z')`,
    );
  } catch (err) {
    liveModeBlocked = String(err).includes("Practice mode");
    if (!liveModeBlocked) throw err;
  }
  assert(liveModeBlocked, "live mode set aside a practice visit");
  const stillOpen = await db.query<{ status: string }>(
    `select status from public.service_sessions where id = '${practiceOpen}'`,
  );
  assert(stillOpen.rows[0].status === "open", "a refused fresh start changed the practice visit");

  await db.exec(`update public.people set mode = 'practice' where id in ('${TECH}', '${OTHER}')`);
  let otherBlocked = false;
  try {
    await asUser(
      OTHER,
      `select public.start_fresh_practice('${practiceOpen}', '${practiceReplay}', '2026-11-11T15:00:00Z')`,
    );
  } catch (err) {
    otherBlocked = String(err).includes("Not allowed");
    if (!otherBlocked) throw err;
  }
  assert(otherBlocked, "another person set aside a practice visit");

  const started = await asUser<{ id: string; status: string; milk_clean_started_at: string | null }>(
    TECH,
    `select value->>'id' as id, value->>'status' as status, value->>'milk_clean_started_at' as milk_clean_started_at
     from (select public.start_fresh_practice('${practiceOpen}', '${practiceNew}', '2026-11-11T16:00:00Z') as value) s`,
  );
  assert(started.rows[0].id === practiceNew, "fresh start did not return the new visit");
  assert(started.rows[0].status === "open", "fresh visit is not open");
  assert(started.rows[0].milk_clean_started_at == null, "fresh visit kept the old milk timer");

  const afterFresh = await db.query<{
    old_status: string;
    old_completions: number;
    new_completions: number;
    opens: number;
    sessions: number;
    live_done: string;
    practice_done: string;
  }>(`
    select
      (select status from public.service_sessions where id = '${practiceOpen}') as old_status,
      (select count(*)::int from public.service_item_completions where session_id = '${practiceOpen}') as old_completions,
      (select count(*)::int from public.service_item_completions where session_id = '${practiceNew}') as new_completions,
      (select count(*)::int from public.service_sessions where person_id = '${TECH}' and site_id = '${practiceSinai}' and status = 'open') as opens,
      (select count(*)::int from public.service_sessions) as sessions,
      (select last_done_at from public.site_item_state where site_id = '${sinai}' and item_id = '${item.rows[0].id}')::text as live_done,
      (select last_done_at from public.site_item_state where site_id = '${practiceSinai}' and item_id = '${item.rows[0].id}')::text as practice_done
  `);
  assert(afterFresh.rows[0].old_status === "voided", "old practice attempt was not kept");
  assert(afterFresh.rows[0].old_completions === beforeCounts.rows[0].completions, "old taps were deleted");
  assert(afterFresh.rows[0].new_completions === 0, "fresh visit carried taps");
  assert(afterFresh.rows[0].opens === 1, "fresh start left more than one open visit");
  assert(afterFresh.rows[0].sessions === beforeCounts.rows[0].sessions + 1, "fresh start deleted a visit");
  assert(String(afterFresh.rows[0].live_done).startsWith("2026-01-15"), "live last-done changed");
  assert(String(afterFresh.rows[0].practice_done).startsWith("2026-02-15"), "practice last-done changed");

  const replay = await asUser<{ id: string }>(
    TECH,
    `select public.start_fresh_practice('${practiceOpen}', '${practiceReplay}', '2026-11-11T17:00:00Z')->>'id' as id`,
  );
  assert(replay.rows[0].id === practiceNew, "a second tap created another visit");
  const opensAfterReplay = await db.query<{ n: number }>(
    `select count(*)::int as n from public.service_sessions where person_id = '${TECH}' and site_id = '${practiceSinai}' and status = 'open'`,
  );
  assert(opensAfterReplay.rows[0].n === 1, "replaying fresh start opened a second visit");

  await db.exec(
    `update public.service_sessions set status = 'completed', submitted_at = now() where id = '${practiceNew}'`,
  );
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-12T15:00:00Z')`, [
      practiceDone,
      practiceSinai,
    ]);
  });
  await db.exec(
    `update public.service_sessions set status = 'completed', submitted_at = now() where id = '${practiceDone}'`,
  );
  let finishedBlocked = false;
  try {
    await asUser(
      TECH,
      `select public.start_fresh_practice('${practiceDone}', '${practiceReplay}', '2026-11-12T18:00:00Z')`,
    );
  } catch (err) {
    finishedBlocked = String(err).includes("already finished");
    if (!finishedBlocked) throw err;
  }
  assert(finishedBlocked, "a finished practice visit was set aside");

  let liveBlocked = false;
  try {
    await asUser(
      TECH,
      `select public.start_fresh_practice('66666666-6666-4666-8666-666666666666', '${practiceReplay}', '2026-11-12T18:00:00Z')`,
    );
  } catch (err) {
    liveBlocked = String(err).includes("Live visits");
    if (!liveBlocked) throw err;
  }
  assert(liveBlocked, "a live visit was set aside");
  const liveStatus = await db.query<{ status: string }>(
    "select status from public.service_sessions where id = '66666666-6666-4666-8666-666666666666'",
  );
  assert(liveStatus.rows[0].status === "completed", "the live visit status changed");

  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${TRAINEE}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-13T15:00:00Z')`, [
      traineeOpen,
      practiceSinai,
    ]);
  });
  const traineeFresh = await asUser<{ id: string }>(
    TRAINEE,
    `select public.start_fresh_practice('${traineeOpen}', '${traineeNew}', '2026-11-13T16:00:00Z')->>'id' as id`,
  );
  assert(traineeFresh.rows[0].id === traineeNew, "a trainee could not start a fresh practice visit");
  let traineeLiveBlocked = false;
  try {
    await asUser(
      TRAINEE,
      `select public.start_fresh_practice('66666666-6666-4666-8666-666666666666', '${practiceReplay}', '2026-11-13T17:00:00Z')`,
    );
  } catch (err) {
    traineeLiveBlocked = String(err).includes("Not allowed") || String(err).includes("Live visits");
    if (!traineeLiveBlocked) throw err;
  }
  assert(traineeLiveBlocked, "a trainee changed a live visit");

  const freshPriv = await db.query<{ anon_can: boolean; auth_can: boolean }>(`
    select
      has_function_privilege('anon', 'public.start_fresh_practice(uuid, uuid, timestamptz)', 'execute') as anon_can,
      has_function_privilege('authenticated', 'public.start_fresh_practice(uuid, uuid, timestamptz)', 'execute') as auth_can
  `);
  assert(freshPriv.rows[0].anon_can !== true, "anon can call start_fresh_practice");
  assert(freshPriv.rows[0].auth_can === true, "a signed-in person cannot call start_fresh_practice");

  await db.exec(`update public.people set mode = 'live' where id in ('${TECH}', '${OTHER}')`);

  const stillWorks = await asUser<{ name: string }>(TECH, "select name from public.sites");
  assert(
    stillWorks.rows.some((row) => row.name === "Mount Sinai Hospital"),
    "revoking helper RPCs broke row level security",
  );

  const wipe = await db.query<{ id: string }>(
    `select i.id from public.checklist_items i
     join public.checklist_sections s on s.id = i.section_id
     join public.checklist_templates t on t.id = s.template_id
     join public.models m on m.id = t.model_id
     where m.code = 's35' and i.key = 'wipe_cameo' limit 1`,
  );
  const beans = await db.query<{ id: string }>(
    `select i.id from public.checklist_items i
     join public.checklist_sections s on s.id = i.section_id
     join public.checklist_templates t on t.id = s.template_id
     join public.models m on m.id = t.model_id
     where m.code = 's35' and i.key = 'fill_beans' limit 1`,
  );
  const lockVisit = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-14T15:00:00Z')`, [lockVisit, sinai]);
  });
  await db.exec(`
    update public.service_sessions set milk_clean_started_at = now(),
      checklist_snapshot = regexp_replace(checklist_snapshot::text, ',\\s*"not_needed_allowed"\\s*:\\s*(true|false)', '', 'g')::jsonb
    where id = '${lockVisit}'
  `);

  async function saveStep(itemId: string, state: string, rev: number, key: string) {
    return asUser(
      TECH,
      `select public.save_completion('${lockVisit}', '${itemId}', '${state}', null, '', null, ${rev}, '${key}', 'step')`,
    );
  }
  async function saveFails(itemId: string, state: string, rev: number, key: string, text: string) {
    try {
      await saveStep(itemId, state, rev, key);
      return false;
    } catch (err) {
      const message = String(err);
      if (!message.includes(text)) throw err;
      return true;
    }
  }

  assert(
    await saveFails(wipe.rows[0].id, "done", 1, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2", "Done unlocks"),
    "Wipe the Cameo accepted Done while cleaning was running",
  );
  await saveStep(wipe.rows[0].id, "not_needed", 2, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3");
  const skipped = await db.query<{ state: string }>(
    `select state from public.service_item_completions where session_id = '${lockVisit}' and item_id = '${wipe.rows[0].id}'`,
  );
  assert(skipped.rows[0].state === "not_needed", "Not needed was not saved on Wipe the Cameo");
  assert(
    await saveFails(wipe.rows[0].id, "done", 3, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3", "Done unlocks"),
    "Wipe the Cameo could switch to Done while cleaning was running",
  );
  assert(
    await saveFails(beans.rows[0].id, "not_needed", 1, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4", "stays locked"),
    "Fill beans accepted Not needed while cleaning was running",
  );
  assert(
    await saveFails(beans.rows[0].id, "done", 1, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5", "stays locked"),
    "Fill beans accepted Done while cleaning was running",
  );

  await db.exec(`update public.service_sessions set milk_clean_done_at = now() where id = '${lockVisit}'`);
  await saveStep(wipe.rows[0].id, "done", 4, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3");
  await saveStep(beans.rows[0].id, "done", 2, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5");
  const after = await db.query<{ key: string; state: string }>(
    `select i.key, c.state
     from public.service_item_completions c
     join public.checklist_items i on i.id = c.item_id
     where c.session_id = '${lockVisit}'
     order by i.key`,
  );
  assert(after.rows.find((row) => row.key === "wipe_cameo")?.state === "done", "Done stayed locked after cleaning finished");
  assert(after.rows.find((row) => row.key === "fill_beans")?.state === "done", "Fill beans stayed locked after cleaning finished");

  const openSinai = await db.query<{ id: string }>(
    `select id from public.service_sessions where person_id = '${TECH}' and site_id = '${sinai}' and status = 'open' limit 1`,
  );
  const abandonVisit = openSinai.rows[0].id;
  let abandonOther = false;
  try {
    await asUser(OTHER, `select public.abandon_visit('${abandonVisit}', 'I cannot finish')`);
  } catch (err) {
    abandonOther = String(err).includes("Not allowed");
    if (!abandonOther) throw err;
  }
  assert(abandonOther, "another person closed a live visit");
  let shortReason = false;
  try {
    await asUser(TECH, `select public.abandon_visit('${abandonVisit}', 'no')`);
  } catch (err) {
    shortReason = String(err).includes("why");
    if (!shortReason) throw err;
  }
  assert(shortReason, "a short reason closed a visit");
  await asUser(TECH, `select public.abandon_visit('${abandonVisit}', 'Machine is down')`);
  const abandoned = await db.query<{ status: string }>(
    `select status from public.service_sessions where id = '${abandonVisit}'`,
  );
  assert(abandoned.rows[0].status === "voided", "can't-finish did not close the visit");
  const replacement = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-15T18:00:00Z')`, [replacement, sinai]);
  });
  const reopened = await db.query<{ n: number }>(
    `select count(*)::int as n from public.service_sessions where id = '${replacement}' and status = 'open'`,
  );
  assert(reopened.rows[0].n === 1, "a new visit could not start after can't-finish");

  let techReset = false;
  try {
    await asUser(TECH, `select public.reset_person_sandbox('${TECH}')`);
  } catch (err) {
    techReset = String(err).includes("Not allowed");
    if (!techReset) throw err;
  }
  assert(techReset, "a tech reset practice data");

  await db.exec(`update public.people set mode = 'practice' where id = '${TECH}'`);
  const practiceOnly = "cccccccc-cccc-4ccc-8ccc-ccccccccccc3";
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-16T15:00:00Z')`, [practiceOnly, practiceSinai]);
  });
  await db.exec(`update public.people set mode = 'live' where id = '${ADMIN}'`);
  await asUser(ADMIN, `select public.reset_person_sandbox('${TECH}')`);
  const practiceLeft = await db.query<{ n: number }>(
    `select count(*)::int as n from public.service_sessions where id = '${practiceOnly}'`,
  );
  const liveLeft = await db.query<{ n: number }>(
    `select count(*)::int as n from public.service_sessions where id = '${replacement}'`,
  );
  assert(practiceLeft.rows[0].n === 0, "per-person reset left the practice visit");
  assert(liveLeft.rows[0].n === 1, "per-person reset removed a live visit");

  let techAsset = false;
  try {
    await asUser(
      TECH,
      `insert into public.person_access_items (person_id, site_id, kind) values ('${TECH}', '${sinai}', 'key_card')`,
    );
  } catch {
    techAsset = true;
  }
  assert(techAsset, "a tech inserted a held key");

  await db.exec(`update public.people set mode = 'live' where id = '${TECH}'`);
  let missingSteps = false;
  try {
    await asUser(TECH, `select public.complete_session('${replacement}', null, null)`);
  } catch (err) {
    missingSteps = String(err).includes("Required steps");
    if (!missingSteps) throw err;
  }
  assert(missingSteps, "complete accepted a visit with required steps open");
  let doneTooSoon = false;
  try {
    await asUser(TECH, `select public.set_milk_clean('${replacement}', 'done', null)`);
  } catch (err) {
    doneTooSoon = String(err).includes("Start milk cleaning");
    if (!doneTooSoon) throw err;
  }
  assert(doneTooSoon, "milk cleaning was marked done before it started");
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
    await tx.query(`select public.set_milk_clean($1, 'start', null)`, [replacement]);
  });
  const milkStarted = await db.query<{ started: string | null }>(
    `select milk_clean_started_at::text as started from public.service_sessions where id = '${replacement}'`,
  );
  assert(Boolean(milkStarted.rows[0].started), "milk cleaning stayed blocked by prep order");

  const cups = crypto.randomUUID();
  await db.exec(`
    insert into public.skus (id, name, base_unit, source, is_sandbox) values ('${cups}', 'Test cups', 'cups', 'dupont', false);
    insert into public.inventory_tx (sku_id, type, delta_base, location, is_sandbox, idempotency_key)
    values ('${cups}', 'receipt', 5, 'dupont', false, '${crypto.randomUUID()}');
  `);
  const pickupKey = crypto.randomUUID();
  await asUser(TECH, `select public.record_dupont_pickup('${cups}', '${sinai}', 1, 'test', '${pickupKey}')`);
  await asUser(TECH, `select public.record_dupont_pickup('${cups}', '${sinai}', 1, 'test', '${pickupKey}')`);
  const taken = await db.query<{ n: number; qty: number }>(
    `select count(*)::int as n, coalesce(sum(-delta_base), 0)::float as qty
     from public.inventory_tx where idempotency_key = '${pickupKey}'`,
  );
  assert(taken.rows[0].n === 1 && taken.rows[0].qty === 1, "pickup was not idempotent");
  await db.exec(`update public.people set mode = 'practice' where id = '${TECH}'`);
  let practiceLive = false;
  try {
    await asUser(TECH, `select public.record_dupont_pickup('${cups}', '${sinai}', 1, 'no', '${crypto.randomUUID()}')`);
  } catch (err) {
    practiceLive = String(err).includes("Practice cannot");
    if (!practiceLive) throw err;
  }
  assert(practiceLive, "practice pickup changed live Dupont stock");
  await db.exec(`update public.people set mode = 'live' where id = '${TECH}'`);

  await db.exec(`update public.service_sessions set milk_clean_done_at = now() where id = '${replacement}'`);
  const replacementSteps = await db.query<{ id: string; key: string }>(`
    select item->>'id' as id, item->>'key' as key
    from public.service_sessions sess,
      jsonb_array_elements(sess.checklist_snapshot->'sections') sec,
      jsonb_array_elements(sec->'items') item
    where sess.id = '${replacement}'
      and coalesce((item->>'required')::boolean, true)
  `);
  await db.exec(`
    update public.service_sessions
    set checklist_snapshot = regexp_replace(checklist_snapshot::text, ',\\s*"not_needed_allowed"\\s*:\\s*(true|false)', '', 'g')::jsonb
    where id = '${replacement}'
  `);
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
    let n = 0;
    for (const row of replacementSteps.rows) {
      n += 1;
      const idem = `99999999-9999-4999-8999-${n.toString(16).padStart(12, "0")}`;
      const state = row.key === "gloves" ? "done" : "not_needed";
      await tx.query(
        `select public.save_completion($1,$2,$3,null,'',null,1,$4,$5)`,
        [replacement, row.id, state, idem, row.key],
      );
    }
  });
  await db.exec(`
    update public.checklist_items set sku_id = '${cups}' where id = '${item.rows[0].id}';
    insert into public.site_skus (site_id, sku_id, kc_max, is_sandbox)
    values ('${sinai}', '${cups}', 10, false);
  `);
  let kcBlocked = false;
  try {
    await asUser(TECH, `select public.complete_session('${replacement}', null, null)`);
  } catch (err) {
    kcBlocked = String(err).includes("KC Manager");
    if (!kcBlocked) throw err;
  }
  assert(kcBlocked, "an already-open visit skipped a KC confirmation");
  await asUser(
    TECH,
    `select public.save_kc_confirmation('${replacement}', '${cups}', true, null, true, '${crypto.randomUUID()}')`,
  );
  await asUser(TECH, `select public.complete_session('${replacement}', null, null)`);
  const grandfathered = await db.query<{ status: string }>(
    `select status from public.service_sessions where id = '${replacement}'`,
  );
  assert(grandfathered.rows[0].status === "completed", "an already-open visit could not be completed without new photos");

  const photoVisit = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${ADMIN}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-21T15:00:00Z')`, [photoVisit, sinai]);
    await tx.query(`select public.freeze_photo_audit($1)`, [photoVisit]);
    await tx.query(`select public.freeze_photo_audit($1)`, [photoVisit]);
  });
  const frozen = await db.query<{ required: string | null }>(
    `select checklist_snapshot->'photo_audit'->>'required' as required from public.service_sessions where id = '${photoVisit}'`,
  );
  assert(frozen.rows[0].required === "true", "a new visit did not freeze photo audit as required");
  const photoSteps = await db.query<{ id: string; key: string }>(`
    select item->>'id' as id, item->>'key' as key
    from public.service_sessions sess,
      jsonb_array_elements(sess.checklist_snapshot->'sections') sec,
      jsonb_array_elements(sec->'items') item
    where sess.id = '${photoVisit}'
      and coalesce((item->>'required')::boolean, true)
  `);
  await db.exec(`
    update public.service_sessions
    set checklist_snapshot = regexp_replace(checklist_snapshot::text, ',\\s*"not_needed_allowed"\\s*:\\s*(true|false)', '', 'g')::jsonb
    where id = '${photoVisit}'
  `);
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${ADMIN}', true)`);
    let n = 0;
    for (const row of photoSteps.rows) {
      n += 1;
      const idem = `abababab-abab-4aba-8aba-${n.toString(16).padStart(12, "0")}`;
      await tx.query(
        `select public.save_completion($1,$2,'not_needed',null,'',null,1,$3,$4)`,
        [photoVisit, row.id, idem, row.key],
      );
    }
  });
  let photosMissing = false;
  try {
    await asUser(ADMIN, `select public.complete_session('${photoVisit}', null, null)`);
  } catch (err) {
    photosMissing = String(err).includes("Photo audit");
    if (!photosMissing) throw err;
  }
  assert(photosMissing, "a new visit completed without its photo audit");
  await db.exec(`
    insert into public.photo_audit_shots (session_id, person_id, site_id, shot_key, shot_label, storage_state, is_sandbox)
    select '${photoVisit}', '${ADMIN}', '${sinai}', shot, shot, 'local_only', false
    from unnest(array['overall','cleaning','beans','powders','cups','closed','spouts']) as shot
  `);
  await asUser(ADMIN, `select public.complete_session('${photoVisit}', null, null)`);

  const shot = await db.query<{ id: string }>(
    `select id from public.photo_audit_shots where session_id = '${photoVisit}' and shot_key = 'overall'`,
  );
  const fileId = "abcdef1234567890";
  const shaA = "a".repeat(64);
  const shaB = "b".repeat(64);
  async function asService(sql: string, params: unknown[]) {
    return db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      return tx.query(sql, params);
    });
  }
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${ADMIN}', true)`);
    await tx.query(`select public.register_photo_shot($1, 'overall', 'Overall', $2, 20, $3)`, [photoVisit, shaA, crypto.randomUUID()]);
  });
  const bound = await db.query<{ content_sha256: string; byte_size: number; content_version: number }>(
    `select content_sha256, byte_size, content_version from public.photo_audit_shots where id = '${shot.rows[0].id}'`,
  );
  await asService(
    `select public.record_drive_ack($1, $2, $3, $4, $5)`,
    [shot.rows[0].id, fileId, bound.rows[0].content_sha256, bound.rows[0].byte_size, bound.rows[0].content_version],
  );
  await asUser(ADMIN, `select public.mark_photo_stored('${shot.rows[0].id}', '${fileId}')`);
  await asUser(ADMIN, `select public.review_photo_shot('${shot.rows[0].id}', 'ok', null)`);
  await asUser(ADMIN, `select public.mark_photo_stored('${shot.rows[0].id}', '${fileId}')`);
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${ADMIN}', true)`);
    await tx.query(`select public.register_photo_shot($1, 'overall', 'Overall', $2, 20, $3)`, [photoVisit, shaA, crypto.randomUUID()]);
  });
  const retried = await db.query<{ review_status: string; storage_state: string; content_version: number }>(
    `select review_status, storage_state, content_version from public.photo_audit_shots where id = '${shot.rows[0].id}'`,
  );
  assert(retried.rows[0].review_status === "ok" && retried.rows[0].storage_state === "stored" && retried.rows[0].content_version === bound.rows[0].content_version, "the same photo bytes were sent again and lost their approval");
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${ADMIN}', true)`);
    await tx.query(`select public.register_photo_shot($1, 'overall', 'Overall', $2, 21, $3)`, [photoVisit, shaB, crypto.randomUUID()]);
  });
  const replaced = await db.query<{ review_status: string; drive_file_id: string | null; storage_state: string; content_version: number; byte_size: number }>(
    `select review_status, drive_file_id, storage_state, content_version, byte_size from public.photo_audit_shots where id = '${shot.rows[0].id}'`,
  );
  assert(replaced.rows[0].review_status === "pending" && replaced.rows[0].drive_file_id === null && replaced.rows[0].storage_state === "local_only" && replaced.rows[0].byte_size === 21 && replaced.rows[0].content_version === bound.rows[0].content_version + 1, "replacing the photo bytes kept the old approval");
  let staleAck = false;
  try {
    await asService(`select public.record_drive_ack($1, $2, $3, $4, $5)`, [shot.rows[0].id, fileId, shaA, 20, bound.rows[0].content_version]);
  } catch (err) {
    staleAck = String(err).includes("changed before Drive");
    if (!staleAck) throw err;
  }
  assert(staleAck, "an acknowledgement for the previous photo bytes was stored");
  let badProof = false;
  try {
    await asUser(ADMIN, `select public.mark_photo_stored('${shot.rows[0].id}', '${fileId}')`);
  } catch (err) {
    badProof = String(err).includes("did not confirm");
    if (!badProof) throw err;
  }
  assert(badProof, "a made-up Drive acknowledgement was accepted");
  const forgedAck = await fails(ADMIN, `select public.record_drive_ack('${shot.rows[0].id}', '${fileId}')`);
  assert(forgedAck, "a signed-in person wrote a Drive acknowledgement");
  let badFile = false;
  try {
    await asUser(ADMIN, `select public.mark_photo_stored('${shot.rows[0].id}', '../secret')`);
  } catch (err) {
    badFile = String(err).includes("Drive did not return");
    if (!badFile) throw err;
  }
  assert(badFile, "a path was accepted as a Drive file");
  const directStored = await fails(ADMIN, `update public.photo_audit_shots set storage_state = 'stored', review_status = 'ok', drive_file_id = '${fileId}' where id = '${shot.rows[0].id}'`);
  assert(directStored, "a photo was marked stored without the Drive acknowledgement");
  await db.exec(`update public.people set mode = 'practice' where id = '${ADMIN}'`);
  let reviewLive = false;
  try {
    await asUser(ADMIN, `select public.review_photo_shot('${shot.rows[0].id}', 'redo', null)`);
  } catch (err) {
    reviewLive = String(err).includes("Practice cannot");
    if (!reviewLive) throw err;
  }
  assert(reviewLive, "practice reviewed a live photo");
  await db.exec(`update public.people set mode = 'live' where id = '${ADMIN}'`);
  await db.exec(`update public.photo_audit_shots set is_sandbox = true where id = '${shot.rows[0].id}'`);
  let liveSandbox = false;
  try {
    await asUser(ADMIN, `select public.mark_photo_stored('${shot.rows[0].id}', '${fileId}')`);
  } catch (err) {
    liveSandbox = String(err).includes("Switch Practice");
    if (!liveSandbox) throw err;
  }
  assert(liveSandbox, "live mode stored a practice photo");
  await db.exec(`update public.photo_audit_shots set is_sandbox = false where id = '${shot.rows[0].id}'`);

  await db.exec(`insert into public.person_sites (person_id, site_id) values ('${OTHER}', '${sinai}') on conflict do nothing`);
  let stolen = false;
  try {
    await asUser(OTHER, `select public.record_dupont_pickup('${cups}', '${sinai}', 1, 'no', '${pickupKey}')`);
  } catch (err) {
    stolen = String(err).includes("another pickup");
    if (!stolen) throw err;
  }
  assert(stolen, "another person replayed a pickup save");
  let qtyMismatch = false;
  try {
    await asUser(TECH, `select public.record_dupont_pickup('${cups}', '${sinai}', 2, 'no', '${pickupKey}')`);
  } catch (err) {
    qtyMismatch = String(err).includes("another pickup");
    if (!qtyMismatch) throw err;
  }
  assert(qtyMismatch, "a pickup replay changed the quantity");

  const noticeKey = crypto.randomUUID();
  const firstNotice = await asUser<{ preview_ops_notification: { sent: boolean } }>(
    ADMIN,
    `select public.preview_ops_notification('reorder', '${noticeKey}', true) as preview_ops_notification`,
  );
  await asUser(ADMIN, `select public.preview_ops_notification('reorder', '${noticeKey}', true)`);
  const notices = await db.query<{ n: number; sent: boolean }>(
    `select count(*)::int as n, bool_or(sent) as sent from public.notification_outbox where idempotency_key = '${noticeKey}'`,
  );
  assert(firstNotice.rows[0].preview_ops_notification.sent === false, "a preview notification was sent");
  assert(notices.rows[0].n === 1 && notices.rows[0].sent === false, "a disabled notification was stored more than once or marked sent");
  const unconfigured = await db.query<{ n: number }>(
    `select jsonb_array_length(recipients) as n from public.notification_outbox where idempotency_key = '${noticeKey}'`,
  );
  assert(unconfigured.rows[0].n === 0, "reorder recipients were guessed before they were configured");
  const unconfiguredSender = await db.query<{ sender: string }>(
    `select sender from public.notification_outbox where idempotency_key = '${noticeKey}'`,
  );
  assert(unconfiguredSender.rows[0].sender === "", "a sender address was stored before it was configured");
  await db.exec(`
    update public.people set email = 'admin-list@example.com' where id = '${ADMIN}';
    insert into private.notification_recipients (kind, slot, email) values
      ('reorder', 'michael', 'slot-michael@example.com'),
      ('reorder', 'kajsa', 'slot-kajsa@example.com');
  `);
  const configuredKey = crypto.randomUUID();
  await asUser(ADMIN, `select public.preview_ops_notification('reorder', '${configuredKey}', true)`);
  const configured = await db.query<{ recipients: string[] }>(
    `select recipients from public.notification_outbox where idempotency_key = '${configuredKey}'`,
  );
  const recipientList = configured.rows[0].recipients;
  assert(recipientList.length === 2 && recipientList.includes("slot-michael@example.com") && recipientList.includes("slot-kajsa@example.com") && !recipientList.includes("admin-list@example.com"), "reorder recipients were not the two configured slots");
  await db.exec(`delete from private.notification_recipients where slot = 'kajsa'`);
  const partialKey = crypto.randomUUID();
  await asUser(ADMIN, `select public.preview_ops_notification('reorder', '${partialKey}', true)`);
  const partial = await db.query<{ n: number; sent: boolean }>(
    `select jsonb_array_length(recipients) as n, sent from public.notification_outbox where idempotency_key = '${partialKey}'`,
  );
  assert(partial.rows[0].n === 0 && partial.rows[0].sent === false, "a partial recipient list was accepted");
  const techNotice = await fails(TECH, `select public.preview_ops_notification('reorder', '${crypto.randomUUID()}', true)`);
  assert(techNotice, "a tech queued a notification");

  const noticeSku = crypto.randomUUID();
  await db.exec(`
    insert into public.skus (id, name, base_unit, source, is_sandbox) values ('${noticeSku}', 'Notice cups', 'cups', 'grocery', false);
    insert into public.reorder_notices (site_id, sku_id, on_hand, low_threshold, notice_on, status, is_sandbox)
    values ('${sinai}', '${noticeSku}', 1, 2, '2026-11-08', 'held', false);
  `);
  const sentNotice = await fails(ADMIN, `update public.reorder_notices set status = 'sent' where sku_id = '${noticeSku}'`);
  assert(sentNotice, "a reorder notice was marked sent");

  const voidedVisit = crypto.randomUUID();
  await db.exec(`
    insert into public.service_sessions (id, site_id, person_id, service_date, status, is_sandbox, checklist_snapshot)
    values ('${voidedVisit}', '${sinai}', '${ADMIN}', '2020-01-01', 'voided', false, '{"photo_audit":{"required":true}}'::jsonb);
    insert into public.photo_audit_shots (session_id, person_id, site_id, shot_key, shot_label, storage_state, review_status, drive_file_id, is_sandbox)
    select '${voidedVisit}', '${ADMIN}', '${sinai}', shot, shot, 'stored', 'ok', 'abcdef1234567890', false
    from unnest(array['overall','cleaning','beans','powders','cups','closed','spouts']) as shot;
  `);
  const afterVoid = crypto.randomUUID();
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${ADMIN}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-22T15:00:00Z')`, [afterVoid, sinai]);
    await tx.query(`select public.freeze_photo_audit($1)`, [afterVoid]);
  });
  const stillRequired = await db.query<{ required: string | null }>(
    `select checklist_snapshot->'photo_audit'->>'required' as required from public.service_sessions where id = '${afterVoid}'`,
  );
  assert(stillRequired.rows[0].required === "true", "a voided photo audit counted toward the three approved visits");

  const liveOpen = crypto.randomUUID();
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-23T15:00:00Z')`, [liveOpen, sinai]);
  });
  await db.exec(`update public.people set mode = 'practice' where id = '${TECH}'`);
  let practiceComplete = false;
  try {
    await asUser(TECH, `select public.complete_session('${liveOpen}', null, null)`);
  } catch (err) {
    practiceComplete = String(err).includes("Practice cannot");
    if (!practiceComplete) throw err;
  }
  assert(practiceComplete, "practice completed a live visit");
  let practiceKc = false;
  try {
    await asUser(TECH, `select public.save_kc_confirmation('${liveOpen}', '${cups}', true, null, true, '${crypto.randomUUID()}')`);
  } catch (err) {
    practiceKc = String(err).includes("Practice cannot");
    if (!practiceKc) throw err;
  }
  assert(practiceKc, "practice confirmed KC on a live visit");
  await db.exec(`update public.people set mode = 'live' where id = '${TECH}'`);

  const oldStart = crypto.randomUUID();
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${OTHER}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-24T15:00:00Z')`, [oldStart, sinai]);
  });
  const oldSnap = await db.query<{ photo: string | null; title: string | null }>(
    `select checklist_snapshot->'photo_audit'->>'required' as photo, checklist_snapshot->'sections'->0->>'title' as title
     from public.service_sessions where id = '${oldStart}'`,
  );
  assert(oldSnap.rows[0].photo == null, "an old start wrote a photo requirement");
  const section = await db.query<{ id: string }>(
    `select checklist_snapshot->'sections'->0->>'id' as id from public.service_sessions where id = '${oldStart}'`,
  );
  await db.exec(`update public.checklist_sections set title = title || ' changed' where id = '${section.rows[0].id}'`);
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${OTHER}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-24T15:00:00Z', false, true)`, [oldStart, sinai]);
  });
  const retriedOld = await db.query<{ photo: string | null; title: string | null }>(
    `select checklist_snapshot->'photo_audit'->>'required' as photo, checklist_snapshot->'sections'->0->>'title' as title
     from public.service_sessions where id = '${oldStart}'`,
  );
  assert(retriedOld.rows[0].photo == null && retriedOld.rows[0].title === oldSnap.rows[0].title, "a retry changed an existing visit snapshot");
  await db.exec(`update public.service_sessions set status = 'voided' where id = '${oldStart}'`);

  const atomicId = crypto.randomUUID();
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${OTHER}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-25T15:00:00Z', false, true)`, [atomicId, sinai]);
    const inside = await tx.query<{ required: string | null }>(
      `select checklist_snapshot->'photo_audit'->>'required' as required from public.service_sessions where id = '${atomicId}'`,
    );
    assert(inside.rows[0].required === "true", "photo eligibility was not visible before the start transaction finished");
  });
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${OTHER}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-25T15:00:00Z', false, true)`, [atomicId, sinai]);
  });
  const stillRequiredAtomic = await db.query<{ required: string }>(
    `select checklist_snapshot->'photo_audit'->>'required' as required from public.service_sessions where id = '${atomicId}'`,
  );
  assert(stillRequiredAtomic.rows[0].required === "true", "a lost-response retry downgraded the photo requirement");
  let secondOpen = false;
  try {
    await asUser(OTHER, `select public.start_session('${crypto.randomUUID()}'::uuid, '${sinai}'::uuid, '2026-11-25T16:00:00Z', false, true)`);
  } catch (err) {
    secondOpen = String(err).includes("already open");
    if (!secondOpen) throw err;
  }
  assert(secondOpen, "two open visits were created for one person");

  for (let n = 1; n <= 3; n += 1) {
    const doneId = crypto.randomUUID();
    await db.exec(`
      insert into public.service_sessions (id, site_id, person_id, service_date, status, is_sandbox, checklist_snapshot, start_at)
      values ('${doneId}', '${sinai}', '${OTHER}', '2026-10-0${n}', 'completed', false, '{}'::jsonb, '2026-10-0${n}T15:00:00Z');
      insert into public.photo_audit_shots (session_id, person_id, site_id, shot_key, shot_label, storage_state, review_status, drive_file_id, is_sandbox, content_sha256, byte_size, content_version)
      select '${doneId}', '${OTHER}', '${sinai}', shot, shot, 'stored', 'ok', 'abcdef1234567890', false, '${"c".repeat(64)}', 20, 1
      from unnest(array['overall','cleaning','beans','powders','cups','closed','spouts']) as shot;
    `);
  }
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${OTHER}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-25T15:00:00Z', false, true)`, [atomicId, sinai]);
  });
  const notDowngraded = await db.query<{ required: string }>(
    `select checklist_snapshot->'photo_audit'->>'required' as required from public.service_sessions where id = '${atomicId}'`,
  );
  assert(notDowngraded.rows[0].required === "true", "a later history change removed the photo requirement");
  await db.exec(`update public.service_sessions set status = 'voided' where person_id = '${OTHER}' and status = 'open'`);
  const quietId = crypto.randomUUID();
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${OTHER}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-26T15:00:00Z', false, true)`, [quietId, sinai]);
  });
  const quiet = await db.query<{ required: string }>(
    `select checklist_snapshot->'photo_audit'->>'required' as required from public.service_sessions where id = '${quietId}'`,
  );
  assert(quiet.rows[0].required === "false", "three completed photo audits still required photos");
  await db.exec(`update public.service_sessions set status = 'voided' where person_id = '${OTHER}' and status = 'completed' and service_date >= '2026-10-01' and service_date < '2026-10-04'`);
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${OTHER}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-26T15:00:00Z', false, true)`, [quietId, sinai]);
  });
  const notUpgraded = await db.query<{ required: string }>(
    `select checklist_snapshot->'photo_audit'->>'required' as required from public.service_sessions where id = '${quietId}'`,
  );
  assert(notUpgraded.rows[0].required === "false", "a retry added a photo requirement to an existing visit");

  await db.exec(`update public.people set mode = 'practice' where id = '${OTHER}'`);
  let practiceLiveStart = false;
  try {
    await asUser(OTHER, `select public.start_session('${crypto.randomUUID()}'::uuid, '${sinai}'::uuid, '2026-11-27T15:00:00Z', false, true)`);
  } catch (err) {
    practiceLiveStart = String(err).includes("Switch Practice");
    if (!practiceLiveStart) throw err;
  }
  assert(practiceLiveStart, "practice started a live visit");
  const practiceStart = crypto.randomUUID();
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${OTHER}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-27T15:00:00Z', false, true)`, [practiceStart, practiceSinai]);
  });
  const practiceRow = await db.query<{ required: string; sandbox: boolean }>(
    `select checklist_snapshot->'photo_audit'->>'required' as required, is_sandbox as sandbox from public.service_sessions where id = '${practiceStart}'`,
  );
  assert(practiceRow.rows[0].required === "true" && practiceRow.rows[0].sandbox === true, "a practice visit used the live photo history");
  await db.exec(`update public.people set mode = 'live' where id = '${OTHER}'`);

  await db.exec(`update public.service_sessions set status = 'voided' where person_id = '${TECH}' and status = 'open'`);
  const policyVisit = crypto.randomUUID();
  await db.transaction(async (tx) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
    await tx.query(`select public.start_session($1::uuid, $2::uuid, '2026-11-30T15:00:00Z')`, [policyVisit, sinai]);
  });
  const pour = await db.query<{ title: string; allowed: string | null }>(`
    select item->>'title' as title, item->>'not_needed_allowed' as allowed
    from public.service_sessions sess,
      jsonb_array_elements(sess.checklist_snapshot->'sections') sec,
      jsonb_array_elements(sec->'items') item
    where sess.id = '${policyVisit}' and item->>'key' = 'long_water'
  `);
  assert(pour.rows[0].title === "Long Water Pour" && pour.rows[0].allowed === "false", "a new visit did not lock Not needed on Long Water Pour");
  const gloves = await db.query<{ id: string }>(`
    select item->>'id' as id
    from public.service_sessions sess,
      jsonb_array_elements(sess.checklist_snapshot->'sections') sec,
      jsonb_array_elements(sec->'items') item
    where sess.id = '${policyVisit}' and item->>'key' = 'gloves'
  `);
  let everyService = false;
  try {
    await asUser(TECH, `select public.save_completion('${policyVisit}', '${gloves.rows[0].id}', 'not_needed', null, '', null, 1, '${crypto.randomUUID()}', 'gloves')`);
  } catch (err) {
    everyService = String(err).includes("every service");
    if (!everyService) throw err;
  }
  assert(everyService, "Not needed was accepted on a new every-service step");
  const beforeTitle = pour.rows[0].title;
  await db.exec(`update public.checklist_items set title = title || ' changed' where key = 'long_water'`);
  const afterTitle = await db.query<{ title: string }>(`
    select item->>'title' as title
    from public.service_sessions sess,
      jsonb_array_elements(sess.checklist_snapshot->'sections') sec,
      jsonb_array_elements(sec->'items') item
    where sess.id = '${policyVisit}' and item->>'key' = 'long_water'
  `);
  assert(afterTitle.rows[0].title === beforeTitle, "a template edit changed an open visit snapshot");

  // Trip pay is applied after the earlier checks. 0017 sets UofT hours, which those checks still expect to be unset.
  for (const file of ["0017_coverage_charges.sql", "0018_edit_charges.sql", "0019_tech_warehouse_recount.sql", "0020_trip_pay.sql", "0021_fix_distinct_sites_search_path.sql", "0022_checklist_wording.sql", "0023_weekly_schedule.sql", "0024_set_stock_flag.sql", "0025_warehouse_orders.sql", "0026_cancel_warehouse_order.sql", "0027_inventory_tx_read.sql", "0028_rbc_powder_history_line.sql", "0029_charge_sites.sql"]) {
    await db.exec(readFileSync(resolve(root, "supabase/migrations", file), "utf8"));
  }

  // Trip pay. One trip per tech per Toronto day. A milk run names many sites and pays once.
  await db.exec(`update public.people set mode = 'live' where id in ('${ADMIN}', '${TECH}', '${OTHER}')`);
  const tripDay = await db.query<{ today: string; yesterday: string; effective: string }>(`
    select (now() at time zone 'America/Toronto')::date::text as today,
           ((now() at time zone 'America/Toronto')::date - 1)::text as yesterday,
           (select value from public.config where key = 'trip_pay_effective_on') as effective
  `);
  const tripToday = tripDay.rows[0].today;
  const tripYesterday = tripDay.rows[0].yesterday;
  assert(tripToday >= tripDay.rows[0].effective, "trip tests need a clock on or after the trip effective date");
  assert(tripYesterday >= tripDay.rows[0].effective, "trip tests need yesterday on or after the trip effective date");
  const uoft = await db.query<{ id: string }>(
    `select id from public.sites where short_name = 'UofT' and is_sandbox = false`,
  );
  const practiceUoft = await db.query<{ id: string }>(
    `select id from public.sites where short_name = 'PRACTICE UofT'`,
  );
  await db.exec(`
    insert into public.person_sites (person_id, site_id)
    values ('${TECH}', '${uoft.rows[0].id}')
    on conflict (person_id, site_id) do nothing
  `);

  const noSite = await errorIncludes(
    TECH,
    `select public.log_trip('milk_run', '${tripToday}'::date, '{}'::uuid[], null, 4, true, '${crypto.randomUUID()}'::uuid)`,
    "at least one site",
  );
  assert(noSite, "a milk run with no site was saved");

  const milkKey = crypto.randomUUID();
  const milk = await asUser<{ id: string; rate: string; sites: number; charge: string }>(
    TECH,
    `select payload->>'id' as id,
            payload->>'rate_amount' as rate,
            jsonb_array_length(payload->'site_ids') as sites,
            payload->>'charge_id' as charge
     from (
       select public.log_trip(
         'milk_run', '${tripYesterday}'::date,
         array['${sinai}'::uuid, '${uoft.rows[0].id}'::uuid],
         null, 6.40, true, '${milkKey}'::uuid
       ) as payload
     ) s`,
  );
  assert(milk.rows[0].rate === "10.00" || Number(milk.rows[0].rate) === 10, "a two-site milk run did not pay $10 once");
  assert(Number(milk.rows[0].sites) === 2, "a milk run did not keep both sites");
  const milkCharges = await db.query<{ n: number; amount: string; url: string | null }>(
    `select count(*)::int as n, max(amount)::text as amount, max(receipt_url) as url
     from public.charges where trip_log_id = '${milk.rows[0].id}'`,
  );
  assert(milkCharges.rows[0].n === 1 && Number(milkCharges.rows[0].amount) === 6.4, "a milk run did not create one linked reimbursement");
  assert(milkCharges.rows[0].url == null, "a milk run stored a receipt url");
  const milkReplay = await asUser<{ id: string }>(
    TECH,
    `select public.log_trip('milk_run', '${tripYesterday}'::date, array['${sinai}'::uuid], null, 99, true, '${milkKey}'::uuid)->>'id' as id`,
  );
  assert(milkReplay.rows[0].id === milk.rows[0].id, "replaying a trip key created another trip");
  const milkChargeCount = await db.query<{ n: number }>(
    `select count(*)::int as n from public.charges where person_id = '${TECH}' and note = 'Milk run' and not voided`,
  );
  assert(milkChargeCount.rows[0].n === 1, "replaying a milk run created another reimbursement");

  const tripPickupKey = crypto.randomUUID();
  const pickup = await asUser<{ id: string; rate: string }>(
    TECH,
    `select payload->>'id' as id, payload->>'rate_amount' as rate
     from (select public.log_trip('warehouse_pickup', '${tripToday}'::date, '{}'::uuid[], 'bags', null, false, '${tripPickupKey}'::uuid) as payload) s`,
  );
  assert(Number(pickup.rows[0].rate) === 12, "warehouse pickup did not copy the $12 rate");
  const sameDayMilk = await asUser<{ rate: string }>(
    TECH,
    `select public.log_trip('milk_run', '${tripToday}'::date, array['${sinai}'::uuid, '${uoft.rows[0].id}'::uuid], null, 4.25, true, '${crypto.randomUUID()}'::uuid)->>'rate_amount' as rate`,
  );
  assert(Number(sameDayMilk.rows[0].rate) === 10, "a pickup and a milk run on the same day were not both allowed");
  const secondPickup = await errorIncludes(
    TECH,
    `select public.log_trip('warehouse_pickup', '${tripToday}'::date, '{}'::uuid[], null, null, false, '${crypto.randomUUID()}'::uuid)`,
    "warehouse pickup",
  );
  assert(secondPickup, "a second warehouse pickup on the same day was saved");
  const secondMilk = await errorIncludes(
    TECH,
    `select public.log_trip('milk_run', '${tripToday}'::date, array['${sinai}'::uuid], null, 1, true, '${crypto.randomUUID()}'::uuid)`,
    "milk run",
  );
  assert(secondMilk, "a second milk run on the same day was saved");

  await db.exec(`update public.config set value = '15' where key = 'trip_rate_milk_run'`);
  const editedMilk = await asUser<{ rate: string; sites: number }>(
    TECH,
    `select payload->>'rate_amount' as rate, jsonb_array_length(payload->'site_ids') as sites
     from (
       select public.edit_trip(
         '${milk.rows[0].id}'::uuid,
         array['${uoft.rows[0].id}'::uuid, '${sinai}'::uuid],
         'oat', 7.10, true, '${crypto.randomUUID()}'::uuid
       ) as payload
     ) s`,
  );
  assert(Number(editedMilk.rows[0].rate) === 10, "editing a trip rewrote the copied rate");
  assert(Number(editedMilk.rows[0].sites) === 2, "editing a trip dropped a site");
  await db.exec(`update public.config set value = '10' where key = 'trip_rate_milk_run'`);

  const otherKey = crypto.randomUUID();
  const otherTrip = await asUser<{ id: string; person: string }>(
    OTHER,
    `select payload->>'id' as id, payload->>'person_id' as person
     from (select public.log_trip('warehouse_pickup', '${tripToday}'::date, '{}'::uuid[], null, null, false, '${otherKey}'::uuid) as payload) s`,
  );
  assert(otherTrip.rows[0].person === OTHER, "a trip was logged for someone other than the signed-in tech");
  const editOther = await fails(
    TECH,
    `select public.edit_trip('${otherTrip.rows[0].id}'::uuid, '{}'::uuid[], 'no', null, false, '${crypto.randomUUID()}'::uuid)`,
  );
  assert(editOther, "a tech edited another person's trip");
  const insertOther = await fails(
    OTHER,
    `insert into public.trip_logs (person_id, trip_on, kind, rate_amount, receipt_attested, is_sandbox)
     values ('${TECH}', '${tripYesterday}'::date, 'warehouse_pickup', 12, false, false)`,
  );
  assert(insertOther, "a tech inserted a trip row for someone else");

  const otherSecond = await errorIncludes(
    OTHER,
    `select public.log_trip('warehouse_pickup', '${tripToday}'::date, '{}'::uuid[], null, null, false, '${crypto.randomUUID()}'::uuid)`,
    "warehouse pickup",
  );
  assert(otherSecond, "a second pickup was saved before the first was voided");
  await asUser(ADMIN, `select public.void_trip('${otherTrip.rows[0].id}'::uuid, '${crypto.randomUUID()}'::uuid)`);
  const freed = await asUser<{ id: string }>(
    OTHER,
    `select public.log_trip('warehouse_pickup', '${tripToday}'::date, '{}'::uuid[], 'replacement', null, false, '${crypto.randomUUID()}'::uuid)->>'id' as id`,
  );
  assert(freed.rows[0].id !== otherTrip.rows[0].id, "voiding a pickup did not free that slot");
  const editVoided = await errorIncludes(
    OTHER,
    `select public.edit_trip('${otherTrip.rows[0].id}'::uuid, '{}'::uuid[], 'back', null, false, '${crypto.randomUUID()}'::uuid)`,
    "voided",
  );
  assert(editVoided, "a voided trip was edited");
  const adminEditVoided = await fails(
    ADMIN,
    `select public.edit_trip('${otherTrip.rows[0].id}'::uuid, '{}'::uuid[], 'back', null, false, '${crypto.randomUUID()}'::uuid)`,
  );
  assert(adminEditVoided, "an admin edited a voided trip");

  const shiftId = crypto.randomUUID();
  await db.exec(`
    insert into public.pay_rates (person_id, hourly_rate, effective_on, is_sandbox)
    values ('${TECH}', 20, '2026-01-01', false);
    insert into public.service_sessions (id, site_id, person_id, service_date, status, start_at, end_at, is_sandbox)
    values (
      '${shiftId}', '${sinai}', '${TECH}', '${tripToday}'::date, 'completed',
      '${tripToday} 15:00:00+00', '${tripToday} 16:00:00+00', false
    );
  `);
  const savedPay = await asUser<{ amount: string; trips: string }>(
    ADMIN,
    `select payload->>'amount' as amount, payload->>'trips_amount' as trips
     from (
       select public.save_pay_run(
         '${TECH}'::uuid, date_trunc('week', '${tripToday}'::date)::date,
         (date_trunc('week', '${tripToday}'::date)::date + 6),
         array['${shiftId}'::uuid], '${crypto.randomUUID()}'::uuid
       ) as payload
     ) s`,
  );
  assert(Number(savedPay.rows[0].amount) === 20, "shift pay changed when trips were added");
  const paidRun = await asUser<{ id: string }>(
    ADMIN,
    `select public.mark_pay_run(
       (select id from public.payments where person_id = '${TECH}' and status = 'draft' and is_sandbox = false order by created_at desc limit 1),
       'paid', '${tripToday}'::date
     )->>'id' as id`,
  );
  assert(Boolean(paidRun.rows[0].id), "pay run was not marked paid");
  const editPaid = await errorIncludes(
    TECH,
    `select public.edit_trip('${pickup.rows[0].id}'::uuid, '{}'::uuid[], 'late', null, false, '${crypto.randomUUID()}'::uuid)`,
    "paid week",
  );
  assert(editPaid, "a trip on a paid week was edited");
  const voidPaid = await errorIncludes(
    ADMIN,
    `select public.void_trip('${pickup.rows[0].id}'::uuid, '${crypto.randomUUID()}'::uuid)`,
    "paid week",
  );
  assert(voidPaid, "a trip on a paid week was voided");

  await db.exec(`update public.people set mode = 'practice' where id = '${TECH}'`);
  const practiceTrip = await asUser<{ id: string; sandbox: boolean }>(
    TECH,
    `select payload->>'id' as id, (payload->>'is_sandbox')::boolean as sandbox
     from (
       select public.log_trip(
         'milk_run', '${tripToday}'::date,
         array['${practiceSinai}'::uuid, '${practiceUoft.rows[0].id}'::uuid],
         null, 3.25, true, '${crypto.randomUUID()}'::uuid
       ) as payload
     ) s`,
  );
  assert(practiceTrip.rows[0].sandbox === true, "a practice trip was stored as live");
  const liveSeesPractice = await asUser<{ n: number }>(
    TECH,
    `select count(*)::int as n from public.trip_logs where id = '${practiceTrip.rows[0].id}'`,
  );
  await db.exec(`update public.people set mode = 'live' where id = '${TECH}'`);
  const liveHidden = await asUser<{ n: number }>(
    TECH,
    `select count(*)::int as n from public.trip_logs where id = '${practiceTrip.rows[0].id}'`,
  );
  assert(liveHidden.rows[0].n === 0, "live mode can see a practice trip");
  const practiceBlocked = await fails(
    TECH,
    `select public.log_trip('milk_run', '${tripYesterday}'::date, array['${practiceSinai}'::uuid], null, 2, true, '${crypto.randomUUID()}'::uuid)`,
  );
  assert(practiceBlocked, "live mode logged a practice milk run");
  await db.exec(`update public.people set mode = 'practice' where id = '${TECH}'`);
  const practiceHidden = await asUser<{ n: number }>(
    TECH,
    `select count(*)::int as n from public.trip_logs where id = '${pickup.rows[0].id}'`,
  );
  assert(practiceHidden.rows[0].n === 0, "practice mode can see a live trip");
  assert(liveSeesPractice.rows[0].n === 1, "practice mode could not read its own trip");
  await db.exec(`update public.people set mode = 'live' where id = '${TECH}'`);

  const tripPriv = await db.query<{ anon_can: boolean; auth_can: boolean }>(`
    select
      has_function_privilege('anon', 'public.log_trip(text, date, uuid[], text, numeric, boolean, uuid)', 'execute') as anon_can,
      has_function_privilege('authenticated', 'public.log_trip(text, date, uuid[], text, numeric, boolean, uuid)', 'execute') as auth_can
  `);
  assert(tripPriv.rows[0].anon_can !== true, "anon can call log_trip");
  assert(tripPriv.rows[0].auth_can === true, "a signed-in person cannot call log_trip");

  const wording = await db.query<{ key: string; code: string; title: string; status: string; blocks: boolean; details: string | null }>(`
    select i.key, m.code, i.title, i.status, i.blocks_clean_start as blocks, i.details
    from public.checklist_items i
    join public.checklist_sections s on s.id = i.section_id
    join public.checklist_templates t on t.id = s.template_id
    join public.models m on m.id = t.model_id
    where (m.code = 's35' and i.key in ('empty_pucks', 'garbage', 'arm_calibration'))
       or (m.code = 's22' and i.key in ('garbage', 'test_drink'))
  `);
  const wordingRow = (code: string, key: string) => wording.rows.find((item) => item.code === code && item.key === key);
  assert(
    wordingRow("s35", "empty_pucks")?.title === "Empty puck drawer, if needed" && wordingRow("s35", "empty_pucks")?.blocks === false,
    "Sinai puck step was not renamed",
  );
  assert(wordingRow("s22", "garbage")?.status === "retired", "UofT garbage step was not retired");
  assert(wordingRow("s35", "garbage")?.status === "active", "Sinai garbage step was retired");
  assert(String(wordingRow("s35", "arm_calibration")?.details ?? "").includes("On the pick-up tablet, go to Robot API."), "Sinai calibration step 1 was not updated");
  const testDrink = String(wordingRow("s22", "test_drink")?.details ?? "");
  assert(testDrink.includes("The drink must include milk.") && !testDrink.includes("App-credit"), "UofT test drink was not updated");
  const roster = await asUser<{ n: number }>(ADMIN, "select count(*)::int as n from public.weekly_roster()");
  assert(roster.rows[0].n === 7, "weekly roster did not return seven days");
  await asUser(ADMIN, `update public.weekly_assignments set person_id = '${ADMIN}' where weekday = 1`);
  await asUser(TECH, "update public.weekly_assignments set person_id = null where weekday = 1");
  const kept = await db.query<{ person_id: string | null }>("select person_id from public.weekly_assignments where weekday = 1");
  assert(kept.rows[0].person_id === ADMIN, "a tech edited the weekly schedule");
  let anonRoster = false;
  try {
    await db.transaction(async (tx) => {
      await tx.exec("set local role anon");
      await tx.query("select * from public.weekly_roster()");
    });
  } catch {
    anonRoster = true;
  }
  assert(anonRoster, "anon can read the weekly roster");

  await db.exec(readFileSync(resolve(root, "supabase/migrations", "0024_set_stock_flag.sql"), "utf8"));
  await db.exec(readFileSync(resolve(root, "supabase/migrations", "0025_warehouse_orders.sql"), "utf8"));
  const flagPriv = await db.query<{ anon_can: boolean; auth_can: boolean }>(`
    select
      has_function_privilege('anon', 'public.set_stock_flag(uuid, uuid, text, uuid)', 'execute') as anon_can,
      has_function_privilege('authenticated', 'public.set_stock_flag(uuid, uuid, text, uuid)', 'execute') as auth_can
  `);
  assert(flagPriv.rows[0].anon_can !== true, "anon can call set_stock_flag");
  assert(flagPriv.rows[0].auth_can === true, "a signed-in person cannot call set_stock_flag");

  await db.exec(`update public.people set mode = 'practice' where id = '${ADMIN}'`);
  const oat = await db.query<{ id: string }>(`select id from public.skus where legacy_id = 'oat-milk:practice'`);
  const liveOat = await db.query<{ id: string }>(`select id from public.skus where legacy_id = 'oat-milk' and is_sandbox = false`);
  assert(oat.rows[0]?.id && liveOat.rows[0]?.id, "oat milk catalogue rows were not seeded");
  await asUser(ADMIN, `select public.set_stock_flag('${practiceSinai}', '${oat.rows[0].id}', 'out', '${crypto.randomUUID()}'::uuid)`);
  const flagged = await db.query<{ status: string; is_sandbox: boolean }>(`
    select status, is_sandbox from public.stock_flags
    where site_id = '${practiceSinai}' and sku_id = '${oat.rows[0].id}' and resolved_at is null
  `);
  assert(flagged.rows[0]?.status === "out" && flagged.rows[0]?.is_sandbox === true, "practice Out did not save a sandbox flag");
  assert(
    await errorIncludes(ADMIN, `select public.set_stock_flag('${practiceSinai}', '${oat.rows[0].id}', 'restocked', '${crypto.randomUUID()}'::uuid)`, "Flag Low or Out"),
    "a bad flag status was accepted",
  );
  assert(
    await errorIncludes(ADMIN, `select public.set_stock_flag('${sinai}', '${liveOat.rows[0].id}', 'out', '${crypto.randomUUID()}'::uuid)`, "Practice cannot change live stock"),
    "practice mode flagged live stock",
  );
  await asUser(ADMIN, `select public.set_stock_flag('${practiceSinai}', '${oat.rows[0].id}', 'clear', '${crypto.randomUUID()}'::uuid)`);

  const beforeTx = await db.query<{ n: number }>(`select count(*)::int as n from public.inventory_tx where sku_id = '${oat.rows[0].id}'`);
  await asUser(ADMIN, `select public.record_warehouse_order('${oat.rows[0].id}', 6, 'on the way', '${crypto.randomUUID()}'::uuid)`);
  const afterOrder = await db.query<{ n: number }>(`select count(*)::int as n from public.inventory_tx where sku_id = '${oat.rows[0].id}'`);
  assert(afterOrder.rows[0].n === beforeTx.rows[0].n, "recording an order changed on hand");
  const openOrder = await db.query<{ id: string; status: string }>(`
    select id, status from public.warehouse_orders
    where sku_id = '${oat.rows[0].id}' and status = 'en_route'
  `);
  assert(openOrder.rows.length === 1, "the warehouse order was not saved");
  assert(
    await fails(ADMIN, `insert into public.warehouse_orders (sku_id, qty_base, is_sandbox) values ('${oat.rows[0].id}', 1, true)`),
    "a direct warehouse order insert was allowed",
  );
  assert(
    await errorIncludes(TECH, `select public.receive_warehouse_order('${openOrder.rows[0].id}', '${crypto.randomUUID()}'::uuid)`, "Only an admin can change Dupont stock"),
    "a tech received a warehouse order",
  );
  await asUser(ADMIN, `select public.receive_warehouse_order('${openOrder.rows[0].id}', '${crypto.randomUUID()}'::uuid)`);
  const received = await db.query<{ status: string; on_hand: number }>(`
    select o.status, coalesce(sum(t.delta_base), 0)::float as on_hand
    from public.warehouse_orders o
    left join public.inventory_tx t on t.sku_id = o.sku_id and t.location = 'dupont' and t.is_sandbox = true
    where o.id = '${openOrder.rows[0].id}'
    group by o.status
  `);
  assert(received.rows[0]?.status === "received" && Number(received.rows[0]?.on_hand) === 6, "receiving did not add the order once");
  await asUser(ADMIN, `select public.receive_warehouse_order('${openOrder.rows[0].id}', '${crypto.randomUUID()}'::uuid)`);
  const still = await db.query<{ on_hand: number }>(`
    select coalesce(sum(delta_base), 0)::float as on_hand
    from public.inventory_tx
    where sku_id = '${oat.rows[0].id}' and location = 'dupont' and is_sandbox = true
  `);
  assert(Number(still.rows[0].on_hand) === 6, "receiving the same order twice changed on hand again");

  const beforeCancel = await db.query<{ n: number }>(`select count(*)::int as n from public.inventory_tx where sku_id = '${oat.rows[0].id}'`);
  await asUser(ADMIN, `select public.record_warehouse_order('${oat.rows[0].id}', 6, 'mistake', '${crypto.randomUUID()}'::uuid)`);
  const mistaken = await db.query<{ id: string }>(`
    select id from public.warehouse_orders
    where sku_id = '${oat.rows[0].id}' and status = 'en_route'
    order by created_at desc
    limit 1
  `);
  await asUser(ADMIN, `select public.cancel_warehouse_order('${mistaken.rows[0].id}')`);
  await asUser(ADMIN, `select public.cancel_warehouse_order('${mistaken.rows[0].id}')`);
  const cancelled = await db.query<{ status: string }>(`select status from public.warehouse_orders where id = '${mistaken.rows[0].id}'`);
  const afterCancel = await db.query<{ n: number }>(`select count(*)::int as n from public.inventory_tx where sku_id = '${oat.rows[0].id}'`);
  assert(cancelled.rows[0]?.status === "cancelled", "the order was not cancelled");
  assert(afterCancel.rows[0].n === beforeCancel.rows[0].n, "cancelling an order changed on hand");
  assert(
    await errorIncludes(ADMIN, `select public.receive_warehouse_order('${mistaken.rows[0].id}', '${crypto.randomUUID()}'::uuid)`, "not on the way"),
    "a cancelled order was received",
  );

  await db.exec(`update public.people set mode = 'live' where id = '${ADMIN}'`);

  const liveOatStock = await db.query<{ id: string }>(`select id from public.skus where legacy_id = 'oat-milk' and is_sandbox = false`);
  await db.exec(`
    insert into public.inventory_tx (sku_id, type, delta_base, location, site_id, is_sandbox, note)
    values ('${oat.rows[0].id}', 'receipt', 3000, 'dupont', null, false, 'read-rule-practice');
    update public.inventory_tx set is_sandbox = true where note = 'read-rule-practice';
    insert into public.inventory_tx (sku_id, type, delta_base, location, site_id, is_sandbox, note)
    values ('${liveOatStock.rows[0].id}', 'receipt', 12, 'dupont', null, false, 'read-rule-live');
  `);

  async function visibleSum(userId: string, note: string) {
    const rows = await asUser<{ total: number }>(
      userId,
      `select coalesce(sum(delta_base), 0)::float as total
       from public.inventory_tx
       where note = '${note}' and location = 'dupont'`,
    );
    return Number(rows.rows[0]?.total ?? 0);
  }

  await db.exec(`update public.people set mode = 'practice' where id in ('${ADMIN}', '${TECH}')`);
  assert(await visibleSum(ADMIN, "read-rule-practice") === 3000, "an admin in practice could not read the practice Dupont total");
  assert(await visibleSum(TECH, "read-rule-practice") === 3000, "a tech in practice could not read the practice Dupont total");
  assert(await visibleSum(TECH, "read-rule-live") === 0, "a tech in practice could read live Dupont stock");

  await db.exec(`update public.people set mode = 'live' where id in ('${ADMIN}', '${TECH}')`);
  assert(await visibleSum(ADMIN, "read-rule-live") === 12, "an admin in live mode could not read live Dupont stock");
  assert(await visibleSum(TECH, "read-rule-live") === 12, "a tech in live mode could not read live Dupont stock");
  assert(await visibleSum(TECH, "read-rule-practice") === 0, "a tech in live mode could read practice Dupont stock");

  const powder = await db.query<{ code: string; details: string }>(`
    select m.code, i.details
    from public.checklist_items i
    join public.checklist_sections s on s.id = i.section_id
    join public.checklist_templates t on t.id = s.template_id
    join public.models m on m.id = t.model_id
    where i.key = 'powder_clean' and m.code in ('s5', 's35', 's22')
  `);
  const powderText = (code: string) => powder.rows.find((row) => row.code === code)?.details ?? "";
  assert(powderText("s5").includes("Powdered matcha is not in use right now"), "RBC powder step lost the matcha note");
  assert(powderText("s5").includes("1. Lay a damp paper towel"), "RBC powder steps were rewritten");
  assert(!powderText("s5").includes("Do not delete history"), "RBC still tells techs not to delete matcha history");
  assert(!powderText("s35").includes("Do not delete history"), "Sinai powder step changed");
  assert(!powderText("s22").includes("Do not delete history"), "UofT powder step changed");
  assert(powderText("s22").includes("Powdered matcha is not in use right now"), "UofT matcha note changed");

  const oneKey = crypto.randomUUID();
  const manyKey = crypto.randomUUID();
  const allKey = crypto.randomUUID();
  const legacyKey = crypto.randomUUID();
  await asUser(ADMIN, `select public.add_charge(4.00, array['${sinai}']::uuid[], false, 'one kiosk', null, '${oneKey}'::uuid)`);
  await asUser(ADMIN, `select public.add_charge(10.00, array['${sinai}', '${uoft.rows[0].id}']::uuid[], false, 'several kiosks', null, '${manyKey}'::uuid)`);
  await asUser(ADMIN, `select public.add_charge(5.00, '{}'::uuid[], true, 'all kiosks', null, '${allKey}'::uuid)`);
  await asUser(ADMIN, `select public.add_charge(2.00, null, 'legacy all', null, '${legacyKey}'::uuid)`);

  const savedCharges = await db.query<{ note: string; amount: number; all_sites: boolean; site_id: string | null; n: number }>(`
    select c.note, c.amount::float as amount, c.all_sites, c.site_id::text, count(cs.site_id)::int as n
    from public.charges c
    left join public.charge_sites cs on cs.charge_id = c.id
    where c.idempotency_key in ('${oneKey}', '${manyKey}', '${allKey}', '${legacyKey}')
    group by c.note, c.amount, c.all_sites, c.site_id
  `);
  const chargeByNote = (note: string) => savedCharges.rows.find((row) => row.note === note);
  assert(chargeByNote("one kiosk")?.all_sites === false && chargeByNote("one kiosk")?.site_id === sinai && chargeByNote("one kiosk")?.n === 1, "one kiosk was not saved as that kiosk");
  assert(chargeByNote("several kiosks")?.all_sites === false && chargeByNote("several kiosks")?.site_id == null && chargeByNote("several kiosks")?.n === 2, "several kiosks were not saved as those kiosks");
  assert(chargeByNote("all kiosks")?.all_sites === true && chargeByNote("all kiosks")?.n === 0, "all kiosks was saved as a fixed list");
  assert(chargeByNote("legacy all")?.all_sites === true && chargeByNote("legacy all")?.n === 0, "an old all-kiosks charge was not kept as all");
  const chargeTotal = savedCharges.rows.reduce((sum, row) => sum + Number(row.amount), 0);
  assert(chargeTotal === 21, "naming several kiosks changed the reimbursement total");
  assert(
    await errorIncludes(
      TECH,
      `select public.add_charge(1.00, array['${practiceUoft.rows[0].id}']::uuid[], false, 'blocked', null, '${crypto.randomUUID()}'::uuid)`,
      "practice mode",
    ),
    "a live tech charged a practice kiosk",
  );

  await db.exec(readFileSync(resolve(root, "supabase/migrations", "0030_payroll_export_week.sql"), "utf8"));
  const exportSql = readFileSync(resolve(root, "supabase/migrations", "0030_payroll_export_week.sql"), "utf8");
  assert(!/E3|E8|B14|G26|G48|C50/.test(exportSql), "the payroll feed names a sheet cell");
  assert(await errorIncludes(ADMIN, "select public.payroll_export_week('2026-12-08')", "Monday"), "a Tuesday was accepted");
  assert(await errorIncludes(ADMIN, "select public.payroll_export_week('2026-11-30')", "7 Dec 2026"), "a week before 7 Dec 2026 was accepted");
  assert(await errorIncludes(TECH, "select public.payroll_export_week('2026-12-07')", "Not allowed"), "a tech read the payroll feed");
  const exportPriv = await db.query<{ anon_can: boolean }>(`
    select has_function_privilege('anon', 'public.payroll_export_week(date)', 'execute') as anon_can
  `);
  assert(exportPriv.rows[0].anon_can !== true, "anon can execute the payroll feed");

  await db.exec(`
    update public.pay_rates set hourly_rate = 27
    where person_id = '${TECH}' and effective_on = '2026-01-01' and is_sandbox = false;
    update public.service_sessions set status = 'voided'
    where person_id = '${TECH}' and service_date between '2026-12-07' and '2026-12-13' and status <> 'voided';
    update public.trip_logs set voided = true
    where person_id in ('${TECH}', '${OTHER}') and trip_on between '2026-12-07' and '2026-12-13' and voided = false;
    update public.charges set voided = true
    where person_id in ('${TECH}', '${OTHER}') and voided = false
      and (created_at at time zone 'America/Toronto')::date between '2026-12-01' and '2026-12-20';
    insert into public.service_sessions (id, site_id, person_id, service_date, status, start_at, end_at, is_sandbox) values
      ('a1111111-1111-4111-8111-111111111111', '${sinai}', '${TECH}', '2026-12-07', 'completed', '2026-12-07 14:00:00+00', '2026-12-07 15:30:00+00', false),
      ('a2222222-2222-4222-8222-222222222222', '${sinai}', '${TECH}', '2026-12-07', 'completed', '2026-12-07 18:00:00+00', '2026-12-07 18:30:00+00', false),
      ('a3333333-3333-4333-8333-333333333333', '${uoft.rows[0].id}', '${TECH}', '2026-12-09', 'completed', '2026-12-09 15:00:00+00', '2026-12-09 16:45:00+00', false),
      ('a5555555-5555-4555-8555-555555555555', '${sinai}', '${TECH}', '2026-12-06', 'completed', '2026-12-06 15:00:00+00', '2026-12-06 16:00:00+00', false);
    insert into public.trip_logs (id, person_id, trip_on, kind, rate_amount, milk_cost, receipt_attested, receipt_received_at, is_sandbox, voided) values
      ('b1111111-1111-4111-8111-111111111111', '${TECH}', '2026-12-08', 'milk_run', 10, 20.97, true, null, false, false),
      ('b2222222-2222-4222-8222-222222222222', '${TECH}', '2026-12-10', 'warehouse_pickup', 12, null, false, null, false, false);
    insert into public.trip_log_sites (trip_log_id, site_id)
    values ('b1111111-1111-4111-8111-111111111111', '${sinai}');
    insert into public.charges (id, person_id, amount, note, paid, voided, is_sandbox, trip_log_id, created_at) values
      ('c1111111-1111-4111-8111-111111111111', '${TECH}', 20.97, 'Milk run', false, false, false, 'b1111111-1111-4111-8111-111111111111', '2026-12-12 18:00:00+00'),
      ('c2222222-2222-4222-8222-222222222222', '${TECH}', 5.50, 'cleaning supplies', false, false, false, null, '2026-12-08 16:00:00+00');
  `);

  async function exportWeek(userId: string, week: string) {
    const rows = await asUser<{ feed: string }>(userId, `select public.payroll_export_week('${week}')::text as feed`);
    return JSON.parse(rows.rows[0].feed) as {
      week_start: string;
      week_end: string;
      people: {
        person_id: string;
        full_name: string;
        hourly_rate: number | null;
        ok: boolean;
        flags: string[];
        blockers: { code: string; message: string }[];
        lines: { section: string; item_label: string; service_date: string; qty_hours: number | null; amount: number | null; qty: number | null; line_number: number }[];
        totals: { labour_hours: number; labour_pay: number | null; pickup_pay: number; reimbursements: number; grand_total: number | null };
      }[];
    };
  }
  const filed = await exportWeek(ADMIN, "2026-12-07");
  assert(filed.week_start === "2026-12-07" && filed.week_end === "2026-12-13", "the week bounds were wrong");
  const techPay = filed.people.find((person) => person.person_id === TECH);
  assert(techPay, "the tech was missing from the feed");
  if (!techPay) throw new Error("unreachable");
  assert(techPay.ok === true, `the clean week was blocked: ${techPay.blockers.map((item) => item.message).join("; ")}`);
  assert(techPay.flags.length === 0, `unexpected flags ${techPay.flags.join(",")}`);
  assert(Number(techPay.hourly_rate) === 27, "the hourly rate was not 27");
  const labour = techPay.lines.filter((line) => line.section === "labour");
  assert(labour.length === 3, `expected 3 labour lines, got ${labour.length}`);
  assert(labour.filter((line) => line.service_date === "2026-12-07" && line.item_label === "Mt.Sinai Servicing").length === 2, "same-day visits were merged");
  assert(labour.some((line) => line.item_label === "U of T Servicing" && Number(line.qty_hours) === 1.75), "U of T hours were not 1.75");
  assert(!techPay.lines.some((line) => line.service_date === "2026-12-06"), "the day before the week was included");
  assert(Number(techPay.totals.labour_hours) === 3.75, `labour hours were ${techPay.totals.labour_hours}`);
  assert(Number(techPay.totals.labour_pay) === 101.25, `labour pay was ${techPay.totals.labour_pay}`);
  assert(Number(techPay.totals.pickup_pay) === 22, `pickup pay was ${techPay.totals.pickup_pay}`);
  const supplies = techPay.lines.filter((line) => line.section === "reimbursement");
  assert(supplies.every((line) => line.item_label === "Supplies"), "a reimbursement used the note as its label");
  assert(supplies.some((line) => line.service_date === "2026-12-08" && Number(line.amount) === 20.97), "the milk cost was dropped or dated from the log time");
  assert(Number(techPay.totals.reimbursements) === 26.47, `reimbursements were ${techPay.totals.reimbursements}`);
  assert(Number(techPay.totals.grand_total) === 149.72, `grand total was ${techPay.totals.grand_total}`);

  await db.exec(`
    insert into public.service_sessions (id, site_id, person_id, service_date, status, start_at, end_at, is_sandbox) values
      ('a7777777-7777-4777-8777-777777777777', '${sinai}', '${TECH}', '2026-12-10', 'completed', '2026-12-10 15:00:00+00', '2026-12-10 15:40:00+00', false),
      ('a6666666-6666-4666-8666-666666666666', '${sinai}', '${TECH}', '2026-12-13', 'completed', '2026-12-14 04:00:00+00', '2026-12-14 06:00:00+00', false),
      ('a8888888-8888-4888-8888-888888888888', '${sinai}', '${TECH}', '2026-12-14', 'completed', '2026-12-14 15:00:00+00', '2026-12-14 16:00:00+00', false);
    insert into public.charges (id, person_id, amount, note, paid, voided, is_sandbox, created_at) values
      ('c4444444-4444-4444-8444-444444444444', '${TECH}', 1.00, 'sunday night', false, false, false, '2026-12-14 04:59:00+00'),
      ('c5555555-5555-4555-8555-555555555555', '${TECH}', 9.00, 'monday morning', false, false, false, '2026-12-14 05:30:00+00');
  `);
  const edged = (await exportWeek(ADMIN, "2026-12-07")).people.find((person) => person.person_id === TECH);
  const edgeLabour = edged?.lines.filter((line) => line.section === "labour") ?? [];
  assert(edgeLabour.some((line) => line.service_date === "2026-12-10" && Number(line.qty_hours) === 0.67), "40 minutes was not 0.67 hours");
  assert(edgeLabour.some((line) => line.service_date === "2026-12-13" && Number(line.qty_hours) === 2), "a Sunday visit that ends after midnight was dropped");
  assert(!edgeLabour.some((line) => line.service_date === "2026-12-14"), "Monday's visit was pulled into the previous week");
  assert(Number(edged?.totals.labour_hours) === 6.42, `edge hours were ${edged?.totals.labour_hours}`);
  assert(Number(edged?.totals.labour_pay) === 173.34, `edge pay was ${edged?.totals.labour_pay}; raw minutes would not match the pasted hours`);
  const sundayCharge = edged?.lines.find((line) => line.section === "reimbursement" && Number(line.amount) === 1);
  assert(sundayCharge?.service_date === "2026-12-13", "Sunday 23:59 Toronto was dated as Monday");
  assert(!edged?.lines.some((line) => line.section === "reimbursement" && Number(line.amount) === 9), "Monday 00:30 Toronto was included");
  await db.exec(`
    delete from public.service_sessions where id in (
      'a7777777-7777-4777-8777-777777777777',
      'a6666666-6666-4666-8666-666666666666',
      'a8888888-8888-4888-8888-888888888888'
    );
    update public.charges set voided = true where id in (
      'c4444444-4444-4444-8444-444444444444',
      'c5555555-5555-4555-8555-555555555555'
    );
  `);

  await db.exec(`
    insert into public.pay_rates (person_id, hourly_rate, effective_on, is_sandbox)
    values ('${TECH}', 28, '2026-12-09', false);
  `);
  const mixed = (await exportWeek(ADMIN, "2026-12-07")).people.find((person) => person.person_id === TECH);
  assert(mixed?.ok === false && mixed.flags.includes("mixed_rates") && mixed.hourly_rate == null && mixed.totals.labour_pay == null, "a mid-week rate change was filed as one rate");
  await db.exec(`delete from public.pay_rates where person_id = '${TECH}' and effective_on = '2026-12-09'`);

  await db.exec(`update public.trip_logs set rate_amount = 15 where id = 'b1111111-1111-4111-8111-111111111111'`);
  const mismatched = (await exportWeek(ADMIN, "2026-12-07")).people.find((person) => person.person_id === TECH);
  assert(mismatched?.ok === true && mismatched.flags.includes("trip_rate_mismatch") && Number(mismatched.totals.pickup_pay) === 22, "a stored trip rate changed the flat pickup pay");
  await db.exec(`update public.trip_logs set rate_amount = 10 where id = 'b1111111-1111-4111-8111-111111111111'`);

  await db.exec(`
    insert into public.charges (id, person_id, amount, note, paid, voided, is_sandbox, created_at)
    values ('c3333333-3333-4333-8333-333333333333', '${TECH}', 4.00, 'unpaired', false, false, false, '2026-12-11 18:00:00+00');
  `);
  const unpaired = (await exportWeek(ADMIN, "2026-12-07")).people.find((person) => person.person_id === TECH);
  assert(unpaired?.ok === false && unpaired.blockers.some((item) => item.code === "unpaired_supplies") && unpaired.flags.includes("unpaired_milk_supplies"), "a Supplies line without a Milk Run that day was ready to file");
  await db.exec(`update public.charges set voided = true where id = 'c3333333-3333-4333-8333-333333333333'`);
  const pairedAgain = (await exportWeek(ADMIN, "2026-12-07")).people.find((person) => person.person_id === TECH);
  assert(pairedAgain?.ok === true, "voiding the unpaired Supplies line left the week blocked");

  await db.exec(`
    update public.service_sessions set status = 'voided'
    where person_id = '${TECH}' and status = 'open';
    insert into public.service_sessions (id, site_id, person_id, service_date, status, is_sandbox)
    values ('a4444444-4444-4444-8444-444444444444', '${uoft.rows[0].id}', '${TECH}', '2026-12-08', 'open', false);
  `);
  const opened = (await exportWeek(ADMIN, "2026-12-07")).people.find((person) => person.person_id === TECH);
  assert(opened?.ok === false && opened.blockers.some((item) => item.code === "open_visit"), "an open visit did not block filing");
  await db.exec(`delete from public.service_sessions where id = 'a4444444-4444-4444-8444-444444444444'`);

  await db.exec(`
    insert into public.pay_rates (person_id, hourly_rate, effective_on, is_sandbox)
    values ('${OTHER}', 28, '2026-01-01', false)
    on conflict (person_id, effective_on, is_sandbox) do update set hourly_rate = excluded.hourly_rate;
    update public.service_sessions set status = 'voided'
    where person_id = '${OTHER}' and service_date between '2026-12-07' and '2026-12-13' and status <> 'voided';
    insert into public.service_sessions (site_id, person_id, service_date, status, start_at, end_at, is_sandbox)
    select '${sinai}', '${OTHER}', '2026-12-07', 'completed',
      timestamptz '2026-12-07 12:00:00+00' + g * interval '1 minute',
      timestamptz '2026-12-07 13:00:00+00' + g * interval '1 minute',
      false
    from generate_series(0, 12) as g;
    insert into public.trip_logs (person_id, trip_on, kind, rate_amount, milk_cost, receipt_attested, is_sandbox, voided)
    select '${OTHER}'::uuid, (date '2026-12-07' + g), 'milk_run', 10::numeric, 4::numeric, true, false, false
    from generate_series(0, 6) as g
    union all
    select '${OTHER}'::uuid, (date '2026-12-07' + g), 'warehouse_pickup', 12::numeric, null::numeric, false, false, false
    from generate_series(0, 2) as g;
    insert into public.trip_log_sites (trip_log_id, site_id)
    select t.id, '${sinai}'
    from public.trip_logs t
    where t.person_id = '${OTHER}' and t.kind = 'milk_run' and t.voided = false
      and t.trip_on between '2026-12-07' and '2026-12-13';
    insert into public.charges (person_id, amount, note, paid, voided, is_sandbox, created_at)
    select '${OTHER}'::uuid, 3::numeric, 'extra', false, false, false, timestamptz '2026-12-07 15:00:00+00' + g * interval '1 day'
    from generate_series(0, 5) as g;
  `);
  const overflow = (await exportWeek(ADMIN, "2026-12-07")).people.find((person) => person.person_id === OTHER);
  assert(overflow?.ok === false, "overflow was ready to file");
  const codes = new Set((overflow?.blockers ?? []).map((item) => item.code));
  assert(codes.has("labour_overflow") && codes.has("pickup_overflow") && codes.has("reimbursement_overflow"), `overflow codes were ${[...codes].join(",")}`);

  const legacyServiceDenied = await db.transaction(async (tx) => {
    try {
      await tx.exec("set local role service_role");
      await tx.exec(`select set_config('request.jwt.claim.sub', '', true)`);
      await tx.exec(`select set_config('request.jwt.claim.role', 'service_role', true)`);
      await tx.query(`select public.payroll_export_week('2026-12-07')`);
      return false;
    } catch (err) {
      return String(err).toLowerCase().includes("not allowed");
    }
  });
  assert(legacyServiceDenied, "the removed per-claim role setting still opened the payroll feed");

  const authenticatedClaimsDenied = await db.transaction(async (tx) => {
    try {
      await tx.exec("set local role authenticated");
      await tx.exec(`select set_config('request.jwt.claim.sub', '${TECH}', true)`);
      await tx.exec(`select set_config('request.jwt.claims', '{"role":"authenticated","sub":"${TECH}"}', true)`);
      await tx.query(`select public.payroll_export_week('2026-12-07')`);
      return false;
    } catch (err) {
      return String(err).toLowerCase().includes("not allowed");
    }
  });
  assert(authenticatedClaimsDenied, "an authenticated non-admin read the payroll feed from current JWT claims");

  const serviceFeed = await db.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    await tx.exec(`select set_config('request.jwt.claim.sub', '', true)`);
    await tx.exec(`select set_config('request.jwt.claims', '{"iss":"supabase","role":"service_role"}', true)`);
    const rows = await tx.query<{ feed: string }>(`select public.payroll_export_week('2026-12-07')::text as feed`);
    return JSON.parse(rows.rows[0].feed) as { week_start: string };
  });
  assert(serviceFeed.week_start === "2026-12-07", "the service role could not read the feed");

  await db.exec(readFileSync(resolve(root, "supabase/migrations", "0031_pay_run_receipt_hours.sql"), "utf8"));
  const payPerson = "55555555-5555-4555-8555-555555555555";
  const otherRate = "66666666-6666-4666-8666-666666666666";
  await db.exec(`
    insert into public.people (id, auth_user_id, full_name, goes_by, role, active, mode) values
      ('${payPerson}', '${payPerson}', 'Pay Check', 'Pay', 'tech', true, 'live'),
      ('${otherRate}', '${otherRate}', 'Rate Check', 'Rate', 'tech', true, 'live');
    insert into public.pay_rates (person_id, hourly_rate, effective_on, is_sandbox) values
      ('${payPerson}', 28, '2026-01-01', false),
      ('${otherRate}', 27.50, '2026-01-01', false);
    insert into public.service_sessions (id, site_id, person_id, service_date, status, start_at, end_at, is_sandbox) values
      ('d1111111-1111-4111-8111-111111111111', '${sinai}', '${payPerson}', '2026-12-08', 'completed', '2026-12-08 15:00:00+00', '2026-12-08 15:40:00+00', false),
      ('d2222222-2222-4222-8222-222222222222', '${sinai}', '${payPerson}', '2026-12-09', 'completed', '2026-12-09 15:00:00+00', '2026-12-09 15:40:00+00', false),
      ('d3333333-3333-4333-8333-333333333333', '${sinai}', '${otherRate}', '2026-12-08', 'completed', '2026-12-08 16:00:00+00', '2026-12-08 16:40:00+00', false),
      ('d4444444-4444-4444-8444-444444444444', '${sinai}', '${otherRate}', '2026-12-09', 'completed', '2026-12-09 16:00:00+00', '2026-12-09 16:40:00+00', false);
  `);
  const oneLine = await asUser<{ amount: string; hours: string }>(
    ADMIN,
    `select (public.save_pay_run(
      '${payPerson}', '2026-12-07', '2026-12-13',
      array['d1111111-1111-4111-8111-111111111111']::uuid[],
      '${crypto.randomUUID()}'
    )->>'amount') as amount,
    (public.save_pay_run(
      '${payPerson}', '2026-12-07', '2026-12-13',
      array['d1111111-1111-4111-8111-111111111111']::uuid[],
      '${crypto.randomUUID()}'
    )->>'hours') as hours`,
  );
  assert(Number(oneLine.rows[0].amount) === 18.76 && Number(oneLine.rows[0].hours) === 0.67, `40 minutes at $28 was ${oneLine.rows[0].amount} over ${oneLine.rows[0].hours} h`);
  const twoLines = await asUser<{ amount: string; hours: string }>(
    ADMIN,
    `select (public.save_pay_run(
      '${payPerson}', '2026-12-07', '2026-12-13',
      array['d1111111-1111-4111-8111-111111111111','d2222222-2222-4222-8222-222222222222']::uuid[],
      '${crypto.randomUUID()}'
    )->>'amount') as amount,
    (public.save_pay_run(
      '${payPerson}', '2026-12-07', '2026-12-13',
      array['d1111111-1111-4111-8111-111111111111','d2222222-2222-4222-8222-222222222222']::uuid[],
      '${crypto.randomUUID()}'
    )->>'hours') as hours`,
  );
  assert(Number(twoLines.rows[0].amount) === 37.52 && Number(twoLines.rows[0].hours) === 1.34, `two 40-minute lines were ${twoLines.rows[0].amount} over ${twoLines.rows[0].hours} h`);
  const feedPay = (await exportWeek(ADMIN, "2026-12-07")).people.find((person) => person.person_id === payPerson);
  assert(Number(feedPay?.totals.labour_pay) === 37.52 && Number(feedPay?.totals.labour_hours) === 1.34, "the feed did not match the pay run");
  await asUser(
    ADMIN,
    `select public.save_pay_run(
      '${otherRate}', '2026-12-07', '2026-12-13',
      array['d3333333-3333-4333-8333-333333333333','d4444444-4444-4444-8444-444444444444']::uuid[],
      '${crypto.randomUUID()}'
    )`,
  );
  const odd = await db.query<{ amount: string; hours: string; line_sum: string }>(`
    select p.amount::text, p.hours::text, sum(l.amount)::text as line_sum
    from public.payments p
    join public.payment_lines l on l.payment_id = p.id
    where p.person_id = '${otherRate}' and p.voided = false
    group by p.amount, p.hours
  `);
  assert(Number(odd.rows[0].amount) === 36.86 && Number(odd.rows[0].line_sum) === 36.86 && Number(odd.rows[0].hours) === 1.34, `two lines at $27.50 were ${odd.rows[0].amount}, lines ${odd.rows[0].line_sum}`);
  const feedOdd = (await exportWeek(ADMIN, "2026-12-07")).people.find((person) => person.person_id === otherRate);
  assert(Number(feedOdd?.totals.labour_pay) === 36.86, "the feed did not sum the $27.50 lines");
  assert(await errorIncludes(TECH, `select public.save_pay_run('${payPerson}', '2026-12-07', '2026-12-13', '{}'::uuid[], '${crypto.randomUUID()}')`, "Not allowed"), "a tech saved a pay run");

  await db.exec(readFileSync(resolve(root, "supabase/migrations", "0032_undo_pay_run.sql"), "utf8"));
  const marked = await asUser<{ id: string }>(
    ADMIN,
    `select public.mark_pay_run(
       (select id from public.payments where person_id = '${payPerson}' and voided = false),
       'paid', '2026-12-14'::date
     )->>'id' as id`,
  );
  const payId = marked.rows[0].id;
  await db.exec(`
    insert into public.charges (person_id, amount, note, paid, voided, is_sandbox, payment_id)
    values ('${payPerson}', 4.50, 'undo check', true, false, false, '${payId}');
  `);
  assert(await errorIncludes(TECH, `select public.undo_pay_run('${payId}')`, "Not allowed"), "a tech undid a paid week");
  await db.exec(`update public.people set mode = 'practice' where id = '${ADMIN}'`);
  assert(await errorIncludes(ADMIN, `select public.undo_pay_run('${payId}')`, "practice"), "practice mode undid a live pay run");
  await db.exec(`update public.people set mode = 'live' where id = '${ADMIN}'`);
  const undone = await asUser<{ status: string; paid_on: string | null }>(
    ADMIN,
    `select payload->>'status' as status, payload->>'paid_on' as paid_on
     from (select public.undo_pay_run('${payId}') as payload) s`,
  );
  assert(undone.rows[0].status === "draft" && undone.rows[0].paid_on == null, "undo did not return the week to unpaid");
  const unlocked = await db.query<{ paid: boolean; payment_id: string | null }>(
    `select paid, payment_id::text from public.charges where note = 'undo check'`,
  );
  assert(unlocked.rows[0].paid === false && unlocked.rows[0].payment_id == null, "undo left a reimbursement locked to the paid run");
  const otherStill = await db.query<{ status: string }>(
    `select status from public.payments where person_id = '${otherRate}' and voided = false`,
  );
  assert(otherStill.rows[0].status !== "paid", "the other tech was paid before the undo test");
  await asUser(ADMIN, `select public.mark_pay_run((select id from public.payments where person_id = '${otherRate}' and voided = false), 'paid', '2026-12-14'::date)`);
  const again = await asUser<{ status: string }>(
    ADMIN,
    `select (public.undo_pay_run('${payId}')->>'status') as status`,
  );
  assert(again.rows[0].status === "draft", "a second undo changed the week again");
  const otherPaid = await db.query<{ status: string }>(
    `select status from public.payments where person_id = '${otherRate}' and voided = false`,
  );
  assert(otherPaid.rows[0].status === "paid", "undoing one tech unmarked the other");
  const remarked = await asUser<{ status: string; paid_on: string }>(
    ADMIN,
    `select payload->>'status' as status, payload->>'paid_on' as paid_on
     from (
       select public.mark_pay_run('${payId}', 'paid', '2026-12-15'::date) as payload
     ) s`,
  );
  assert(remarked.rows[0].status === "paid" && remarked.rows[0].paid_on === "2026-12-15", "Mark paid did not work after undo");
  const feedAfter = (await exportWeek(ADMIN, "2026-12-07")).people.find((person) => person.person_id === payPerson);
  assert(feedAfter != null && !JSON.stringify(feedAfter).includes('"paid"'), "the payroll feed reported an undone week as paid");

  await db.exec(readFileSync(resolve(root, "supabase/migrations", "0033_site_closures.sql"), "utf8"));
  await db.exec(`update public.people set mode = 'live' where id in ('${ADMIN}', '${TECH}')`);
  const closureKey = crypto.randomUUID();
  const closure = await asUser<{ id: string }>(
    ADMIN,
    `select (public.save_site_closure(null, '${sinai}', '2026-12-19', '2027-01-10', 'Holiday', '${closureKey}'::uuid)->>'id') as id`,
  );
  assert(Boolean(closure.rows[0]?.id), "an admin could not save a closure");
  assert(
    await errorIncludes(TECH, `select public.save_site_closure(null, '${sinai}', '2026-12-19', '2026-12-20', 'nope', '${crypto.randomUUID()}'::uuid)`, "Not allowed"),
    "a tech saved a closure",
  );
  const readable = await asUser<{ note: string }>(TECH, `select note from public.site_closures where id = '${closure.rows[0].id}'`);
  assert(readable.rows[0]?.note === "Holiday", "a tech could not read the closure");
  assert(
    await errorIncludes(TECH, `select public.request_coverage('${sinai}', '2026-12-21', 'cover', '${crypto.randomUUID()}'::uuid)`, "Building closed"),
    "coverage was requested on a closed day",
  );
  assert(
    await errorIncludes(
      TECH,
      `insert into public.service_sessions (site_id, person_id, service_date, status, is_sandbox) values ('${sinai}', '${TECH}', '2026-12-21', 'open', false)`,
      "Building closed",
    ),
    "a tech started a visit on a closed day",
  );
  await asUser(ADMIN, `select public.remove_site_closure('${closure.rows[0].id}')`);
  const gone = await db.query<{ n: number }>(`select count(*)::int as n from public.site_closures where id = '${closure.rows[0].id}'`);
  assert(gone.rows[0].n === 0, "an admin could not remove a closure");

  await db.exec(readFileSync(resolve(root, "supabase/migrations", "0034_sun_tue_thu.sql"), "utf8"));
  const rhythms = await db.query<{ short_name: string; cadence: string; rule: string }>(
    `select s.short_name, s.cadence, r.rule
     from public.sites s
     join public.schedule_rules r on r.site_id = s.id
     order by s.short_name`,
  );
  const rhythm = Object.fromEntries(rhythms.rows.map((row) => [row.short_name, row]));
  assert(rhythm.UofT?.cadence === "sun_tue_thu" && rhythm.UofT?.rule === "sun_tue_thu", "UofT was not moved to sun_tue_thu");
  assert(
    rhythm["PRACTICE UofT"]?.cadence === "sun_tue_thu" && rhythm["PRACTICE UofT"]?.rule === "sun_tue_thu",
    "practice UofT was not moved to sun_tue_thu",
  );
  assert(rhythm.Sinai?.cadence === "daily" && rhythm.Sinai?.rule === "daily", "Sinai cadence changed");
  assert(rhythm["PRACTICE Sinai"]?.cadence === "daily" && rhythm["PRACTICE Sinai"]?.rule === "daily", "practice Sinai cadence changed");
  assert(rhythm.RBC?.cadence === "show_days" && rhythm.RBC?.rule === "show_days", "RBC cadence changed");
  assert(rhythm["PRACTICE RBC"]?.cadence === "show_days" && rhythm["PRACTICE RBC"]?.rule === "show_days", "practice RBC cadence changed");
  assert(
    await errorIncludes(ADMIN, "update public.sites set cadence = 'nope' where short_name = 'Sinai'", "check"),
    "sites cadence check accepted an unknown value",
  );
  assert(
    await errorIncludes(
      ADMIN,
      "update public.schedule_rules set rule = 'nope' where site_id = (select id from public.sites where short_name = 'RBC')",
      "check",
    ),
    "schedule rule check accepted an unknown value",
  );
  const sinaiAfter = await db.query<{ cadence: string; rule: string }>(
    `select s.cadence, r.rule
     from public.sites s
     join public.schedule_rules r on r.site_id = s.id
     where s.short_name = 'Sinai'`,
  );
  assert(sinaiAfter.rows[0]?.cadence === "daily" && sinaiAfter.rows[0]?.rule === "daily", "Sinai changed after the rejected update");

  await db.exec(readFileSync(resolve(root, "supabase/migrations", "0035_payroll_pending_time_changes.sql"), "utf8"));
  type PendingFeed = {
    has_pending_time_changes: boolean;
    pending_time_change_count: number;
    people: {
      person_id: string;
      ok: boolean;
      blockers: { code: string }[];
      pending_time_changes: {
        id: string;
        session_id: string;
        service_date: string;
        kiosk: string;
        current_end: string | null;
        requested_end: string | null;
        status: string;
      }[];
      lines: { source_id: string; status: string; section: string; qty_hours: number | null; end_at: string | null }[];
      totals: { labour_hours: number };
    }[];
  };
  async function pendingFeed() {
    const rows = await asUser<{ feed: string }>(ADMIN, "select public.payroll_export_week('2026-12-07')::text as feed");
    return JSON.parse(rows.rows[0].feed) as PendingFeed;
  }
  const stillClean = await pendingFeed();
  const stillTech = stillClean.people.find((person) => person.person_id === TECH);
  assert(stillClean.has_pending_time_changes === false && stillClean.pending_time_change_count === 0, "a week with no requests was marked pending");
  assert(stillTech?.ok === true && Number(stillTech.totals.labour_hours) === 3.75, "the pending migration changed a clean week");
  assert(stillTech.lines.filter((line) => line.section === "labour").every((line) => line.status === "ready"), "a clean labour line was not ready");

  const pendingId = "e1111111-1111-4111-8111-111111111111";
  const secondId = "e2222222-2222-4222-8222-222222222222";
  const rejectedId = "e3333333-3333-4333-8333-333333333333";
  const otherWeekId = "e4444444-4444-4444-8444-444444444444";
  const practiceId = "e5555555-5555-4555-8555-555555555555";
  const pendingOnlyPerson = "77777777-7777-4777-8777-777777777777";
  const pendingVoidedVisit = "a7777777-7777-4777-8777-777777777777";
  const voidedRequest = "e6666666-6666-4666-8666-666666666666";
  const approveVisit = "a8888888-8888-4888-8888-888888888888";
  const approveRequest = "e7777777-7777-4777-8777-777777777777";
  await db.exec(`
    insert into public.time_corrections (id, session_id, requested_by, reason, requested_start, requested_end, status, is_sandbox) values
      ('${pendingId}', 'a1111111-1111-4111-8111-111111111111', '${TECH}', 'longer visit', '2026-12-07 14:00:00+00', '2026-12-07 16:00:00+00', 'pending', false),
      ('${secondId}', 'a1111111-1111-4111-8111-111111111111', '${TECH}', 'second note', '2026-12-07 14:10:00+00', '2026-12-07 16:10:00+00', 'pending', false),
      ('${rejectedId}', 'a2222222-2222-4222-8222-222222222222', '${TECH}', 'no', '2026-12-07 18:00:00+00', '2026-12-07 19:00:00+00', 'rejected', false),
      ('${otherWeekId}', 'a5555555-5555-4555-8555-555555555555', '${TECH}', 'last week', '2026-12-06 15:00:00+00', '2026-12-06 17:00:00+00', 'pending', false);
    insert into public.people (id, auth_user_id, full_name, goes_by, role, active, mode) values
      ('${pendingOnlyPerson}', '${pendingOnlyPerson}', 'Pending Only', 'Pending', 'tech', true, 'live');
    insert into public.service_sessions (id, site_id, person_id, service_date, status, start_at, end_at, is_sandbox) values
      ('${pendingVoidedVisit}', '${sinai}', '${pendingOnlyPerson}', '2026-12-08', 'voided', '2026-12-08 15:00:00+00', '2026-12-08 16:00:00+00', false),
      ('f1111111-1111-4111-8111-111111111111', '${practiceSinai}', '${TECH}', '2026-12-08', 'completed', '2026-12-08 15:00:00+00', '2026-12-08 16:00:00+00', true),
      ('${approveVisit}', '${sinai}', '${TECH}', '2026-12-11', 'completed', '2026-12-11 15:00:00+00', '2026-12-11 16:00:00+00', false);
    insert into public.time_corrections (id, session_id, requested_by, reason, requested_start, requested_end, status, is_sandbox) values
      ('${voidedRequest}', '${pendingVoidedVisit}', '${pendingOnlyPerson}', 'voided visit', '2026-12-08 15:00:00+00', '2026-12-08 17:00:00+00', 'pending', false),
      ('${practiceId}', 'f1111111-1111-4111-8111-111111111111', '${TECH}', 'practice', '2026-12-08 15:00:00+00', '2026-12-08 17:00:00+00', 'pending', true),
      ('${approveRequest}', '${approveVisit}', '${TECH}', 'stay later', '2026-12-11 15:00:00+00', '2026-12-11 17:00:00+00', 'pending', false);
  `);
  const waiting = await pendingFeed();
  assert(waiting.has_pending_time_changes === true && waiting.pending_time_change_count === 4, `pending count was ${waiting.pending_time_change_count}`);
  const waitingTech = waiting.people.find((person) => person.person_id === TECH);
  const changed = waitingTech?.lines.find((line) => line.source_id === "a1111111-1111-4111-8111-111111111111");
  assert(changed?.status === "pending_time_change", "a visit with a waiting request stayed ready");
  assert(waitingTech?.lines.find((line) => line.source_id === "a2222222-2222-4222-8222-222222222222")?.status === "ready", "a rejected request flagged the visit");
  assert(!waitingTech?.pending_time_changes.some((row) => row.id === rejectedId || row.id === otherWeekId || row.id === practiceId), "a rejected, other-week, or practice request was listed");
  assert(waitingTech?.pending_time_changes.filter((row) => row.session_id === "a1111111-1111-4111-8111-111111111111").length === 2, "two waiting requests on one visit were merged");
  assert(waitingTech?.pending_time_changes.every((row) => row.status === "pending" && row.kiosk === "Sinai" && row.requested_end), "a pending request was missing its kiosk or requested end");
  assert(Number(waitingTech?.totals.labour_hours) === 2.25, `pending hours were still counted: ${waitingTech?.totals.labour_hours}`);
  assert(waitingTech?.ok === false && waitingTech.blockers.some((item) => item.code === "pending_time_change"), "a waiting request did not block filing");
  const requestOnly = waiting.people.find((person) => person.person_id === pendingOnlyPerson);
  assert(requestOnly?.lines.length === 0 && requestOnly.pending_time_changes.length === 1 && requestOnly.pending_time_changes[0].id === voidedRequest, "a person with only a waiting request was dropped");
  await asUser(ADMIN, `select public.decide_correction('${approveRequest}', true, 'ok')`);
  const approved = await pendingFeed();
  const approvedTech = approved.people.find((person) => person.person_id === TECH);
  const approvedLine = approvedTech?.lines.find((line) => line.source_id === approveVisit);
  assert(approvedLine?.status === "ready", "an approved request left the visit pending");
  assert(!approvedTech?.pending_time_changes.some((row) => row.id === approveRequest), "an approved request was still pending");
  assert(approved.pending_time_change_count === 3, `approving one request left ${approved.pending_time_change_count}`);
  const storedEnd = await db.query<{ end_at: string }>(`select end_at::text from public.service_sessions where id = '${approveVisit}'`);
  assert(storedEnd.rows[0].end_at.startsWith("2026-12-11 17:00:00"), `approval did not write the requested end: ${storedEnd.rows[0].end_at}`);
  assert(String(approvedLine?.end_at).includes("17:00:00"), `the feed did not show the approved end: ${approvedLine?.end_at}`);

  await db.exec(readFileSync(resolve(root, "supabase/migrations", "0036_service_day.sql"), "utf8"));
  const dayWindow = await db.query<{ today: string; yesterday: string; older: string }>(`
    select (now() at time zone 'America/Toronto')::date::text as today,
           ((now() at time zone 'America/Toronto')::date - 1)::text as yesterday,
           ((now() at time zone 'America/Toronto')::date - 2)::text as older
  `);
  const serviceToday = dayWindow.rows[0].today;
  const serviceYesterday = dayWindow.rows[0].yesterday;
  const serviceOlder = dayWindow.rows[0].older;
  const atToronto = (day: string, hhmm: string) => `(('${day}'::date + time '${hhmm}') at time zone 'America/Toronto')`;
  await db.exec(`
    update public.people set mode = 'live' where id in ('${ADMIN}', '${TECH}');
    update public.service_sessions
      set status = 'voided'
      where person_id = '${TECH}'
        and status = 'open'
        and site_id in ('${uoft.rows[0].id}', '${practiceUoft.rows[0].id}', '${sinai}');
  `);

  const defs = await db.query<{ name: string; def: string }>(`
    select p.proname as name, pg_get_functiondef(p.oid) as def
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('start_session', 'complete_session', 'decide_correction')
  `);
  const defOf = (name: string) => defs.rows.find((row) => row.name === name)?.def ?? "";
  assert(defOf("start_session").includes("accepted_service_date"), "start does not keep the chosen service day");
  assert(defOf("start_session").includes("i.status is distinct from 'retired'"), "a new start shows retired steps");
  assert(!defOf("start_session").includes("photo_audit") && !defOf("start_session").includes("kc_confirmations"), "start_session mentions a table the live database does not have");
  assert(!defOf("complete_session").includes("service_date ="), "completing a visit rewrites service_date");
  assert(!defOf("complete_session").includes("photo_audit") && !defOf("complete_session").includes("kc_confirmations"), "complete_session mentions a table the live database does not have");
  assert(!defOf("decide_correction").includes("service_date"), "a time correction rewrites service_date");
  assert(defOf("decide_correction").includes("no new start or end time"), "a blank correction is no longer rejected");
  assert(defOf("decide_correction").includes("does not change the visit times"), "an unchanged correction is no longer rejected");
  assert(defOf("decide_correction").includes("must be after the start time"), "a backwards correction is no longer rejected");
  const startArgs = await db.query<{ args: string }>(
    "select pg_get_function_identity_arguments(oid) as args from pg_proc where proname = 'start_session'",
  );
  assert(startArgs.rows.length === 1 && startArgs.rows[0].args.endsWith("p_service_date date"), `start_session was left overloaded: ${startArgs.rows.map((row) => row.args).join(" | ")}`);

  const closedKey = crypto.randomUUID();
  const closed = await asUser<{ id: string }>(
    ADMIN,
    `select (public.save_site_closure(null, '${uoft.rows[0].id}', '${serviceYesterday}'::date, '${serviceYesterday}'::date, 'Holiday', '${closedKey}'::uuid)->>'id') as id`,
  );
  assert(
    await errorIncludes(
      TECH,
      `select public.start_session('${crypto.randomUUID()}'::uuid, '${uoft.rows[0].id}'::uuid, ${atToronto(serviceToday, "00:30")}, false, '${serviceYesterday}'::date)`,
      "Building closed",
    ),
    "a closed service day was started",
  );
  await asUser(ADMIN, `select public.remove_site_closure('${closed.rows[0].id}')`);

  assert(
    await errorIncludes(
      TECH,
      `select public.start_session('${crypto.randomUUID()}'::uuid, '${uoft.rows[0].id}'::uuid, ${atToronto(serviceToday, "00:30")}, false, '${serviceOlder}'::date)`,
      "today or yesterday",
    ),
    "a service day older than yesterday was saved",
  );
  assert(
    await errorIncludes(
      TECH,
      `select public.start_session('${crypto.randomUUID()}'::uuid, '${uoft.rows[0].id}'::uuid, ${atToronto(serviceToday, "00:30")}, false, ('${serviceToday}'::date + 1))`,
      "today or yesterday",
    ),
    "a future service day was saved",
  );

  const imranVisit = "c1111111-1111-4111-8111-111111111111";
  await asUser(
    TECH,
    `select public.start_session('${imranVisit}'::uuid, '${uoft.rows[0].id}'::uuid, ${atToronto(serviceToday, "00:30")}, false, '${serviceYesterday}'::date)`,
  );
  await db.exec(`update public.service_sessions set checklist_snapshot = '{"sections":[]}'::jsonb where id = '${imranVisit}'`);
  await asUser(TECH, `select public.complete_session('${imranVisit}', ${atToronto(serviceToday, "01:15")}, null)`);
  const imran = await db.query<{ service_date: string; start_local: string; end_local: string }>(`
    select service_date::text as service_date,
           to_char(start_at at time zone 'America/Toronto', 'YYYY-MM-DD HH24:MI') as start_local,
           to_char(end_at at time zone 'America/Toronto', 'YYYY-MM-DD HH24:MI') as end_local
    from public.service_sessions
    where id = '${imranVisit}'
  `);
  assert(imran.rows[0].service_date === serviceYesterday, `service day followed the clock: ${imran.rows[0].service_date}`);
  assert(imran.rows[0].start_local === `${serviceToday} 00:30`, `start time moved: ${imran.rows[0].start_local}`);
  assert(imran.rows[0].end_local === `${serviceToday} 01:15`, `end time moved: ${imran.rows[0].end_local}`);

  const corrId = "c2222222-2222-4222-8222-222222222222";
  await db.exec(`
    insert into public.time_corrections (id, session_id, requested_by, reason, requested_start, requested_end, status)
    values (
      '${corrId}',
      '${imranVisit}',
      '${TECH}',
      'clock only',
      ${atToronto(serviceToday, "00:45")},
      ${atToronto(serviceToday, "01:15")},
      'pending'
    )
  `);
  await asUser(ADMIN, `select public.decide_correction('${corrId}', true, 'ok')`);
  const corrected = await db.query<{ service_date: string; start_local: string }>(`
    select service_date::text as service_date,
           to_char(start_at at time zone 'America/Toronto', 'YYYY-MM-DD HH24:MI') as start_local
    from public.service_sessions
    where id = '${imranVisit}'
  `);
  assert(corrected.rows[0].service_date === serviceYesterday, `correction moved the service day to ${corrected.rows[0].service_date}`);
  assert(corrected.rows[0].start_local === `${serviceToday} 00:45`, `correction did not keep the new clock: ${corrected.rows[0].start_local}`);

  const plainVisit = "c3333333-3333-4333-8333-333333333333";
  await asUser(TECH, `select public.start_session('${plainVisit}'::uuid, '${sinai}'::uuid, ${atToronto(serviceToday, "09:00")})`);
  const plain = await db.query<{ service_date: string }>(`select service_date::text as service_date from public.service_sessions where id = '${plainVisit}'`);
  assert(plain.rows[0].service_date === serviceToday, `an omitted service day was not today: ${plain.rows[0].service_date}`);

  await db.exec(`update public.people set mode = 'practice' where id = '${TECH}'`);
  const practiceVisit = "c4444444-4444-4444-8444-444444444444";
  await asUser(
    TECH,
    `select public.start_session('${practiceVisit}'::uuid, '${practiceUoft.rows[0].id}'::uuid, ${atToronto(serviceToday, "00:30")}, false, '${serviceYesterday}'::date)`,
  );
  await db.exec(`update public.service_sessions set checklist_snapshot = '{"sections":[]}'::jsonb where id = '${practiceVisit}'`);
  await asUser(TECH, `select public.complete_session('${practiceVisit}', ${atToronto(serviceToday, "01:15")}, null)`);
  const practiceSaved = await db.query<{ service_date: string; sandbox: boolean; start_local: string; end_local: string }>(`
    select service_date::text as service_date,
           is_sandbox as sandbox,
           to_char(start_at at time zone 'America/Toronto', 'YYYY-MM-DD HH24:MI') as start_local,
           to_char(end_at at time zone 'America/Toronto', 'YYYY-MM-DD HH24:MI') as end_local
    from public.service_sessions
    where id = '${practiceVisit}'
  `);
  assert(practiceSaved.rows[0].sandbox === true, "practice visit was saved as live");
  assert(practiceSaved.rows[0].service_date === serviceYesterday, `practice service day followed the clock: ${practiceSaved.rows[0].service_date}`);
  assert(practiceSaved.rows[0].start_local === `${serviceToday} 00:30` && practiceSaved.rows[0].end_local === `${serviceToday} 01:15`, "practice clocks were rewritten");
  await db.exec(`update public.people set mode = 'live' where id = '${TECH}'`);

  const syrupSql = readFileSync(resolve(root, "supabase/migrations", "0037_syrup_every_2_days.sql"), "utf8");
  await db.exec(syrupSql);
  await db.exec(syrupSql);

  const stampDef = await db.query<{ def: string }>(
    "select pg_get_functiondef(p.oid) as def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'stamp_visit_not_needed'",
  );
  assert(!stampDef.rows[0].def.includes("'syrup'"), "syrup stayed on the Not needed blocklist");
  assert(!stampDef.rows[0].def.includes("syrup_topups"), "syrup_topups was added to the Not needed blocklist");

  const syrupRows = await db.query<{
    code: string;
    key: string;
    title: string;
    cadence_type: string;
    cadence_days: number | null;
    required: boolean;
    status: string;
    position: number;
    details: string | null;
  }>(`
    select m.code, i.key, i.title, i.cadence_type, i.cadence_days, i.required, i.status, i.position, i.details
    from public.checklist_items i
    join public.checklist_sections s on s.id = i.section_id
    join public.checklist_templates t on t.id = s.template_id
    join public.models m on m.id = t.model_id
    where i.key in ('syrup', 'syrup_topups')
      and i.is_sandbox = false
      and t.is_sandbox = false
      and t.published
    order by m.code, i.position
  `);
  assert(syrupRows.rows.length === 6, `expected syrup and syrup_topups on three templates, got ${syrupRows.rows.length}`);
  for (const code of ["s22", "s35", "s5"]) {
    const cleaning = syrupRows.rows.find((row) => row.code === code && row.key === "syrup");
    const topups = syrupRows.rows.find((row) => row.code === code && row.key === "syrup_topups");
    assert(cleaning?.title === "Syrup cleaning", `${code} syrup title was ${cleaning?.title}`);
    assert(cleaning?.cadence_type === "every_n_days" && cleaning.cadence_days === 2, `${code} syrup cadence was ${cleaning?.cadence_type}/${cleaning?.cadence_days}`);
    assert(cleaning?.required === true && cleaning.status === "active", `${code} syrup lost required/active`);
    assert(cleaning?.details?.includes("Open the syrup drawer"), `${code} syrup cleaning steps were rewritten`);
    assert(topups?.title === "Syrup top-ups", `${code} syrup_topups title was ${topups?.title}`);
    assert(topups?.cadence_type === "every_visit" && topups.cadence_days == null, `${code} syrup_topups cadence was ${topups?.cadence_type}/${topups?.cadence_days}`);
    assert(topups?.required === true && topups.status === "active", `${code} syrup_topups lost required/active`);
    assert(topups?.position === (cleaning?.position ?? -1) + 1, `${code} syrup_topups was not right after syrup`);
    assert(topups?.details?.includes("Check syrup bottle levels and top up as needed."), `${code} syrup_topups details missing`);
    assert(topups?.details?.includes("Make sure caps are tight on top."), `${code} syrup_topups cap step missing`);
  }
  const syrupDupes = await db.query<{ n: number }>(`
    select count(*)::int as n
    from public.checklist_items i
    join public.checklist_sections s on s.id = i.section_id
    join public.checklist_templates t on t.id = s.template_id
    where i.key = 'syrup_topups' and t.published and t.is_sandbox = false
  `);
  assert(syrupDupes.rows[0].n === 3, `a second 0037 run inserted extra syrup_topups rows: ${syrupDupes.rows[0].n}`);
  const positionClash = await db.query<{ n: number }>(`
    select count(*)::int as n
    from (
      select section_id, position
      from public.checklist_items
      group by section_id, position
      having count(*) > 1
    ) clash
  `);
  assert(positionClash.rows[0].n === 0, "syrup insert left duplicate checklist positions");
  const retiredGarbage = await db.query<{ status: string; position: number }>(`
    select i.status, i.position
    from public.checklist_items i
    join public.checklist_sections s on s.id = i.section_id
    join public.checklist_templates t on t.id = s.template_id
    join public.models m on m.id = t.model_id
    where m.code = 's22' and i.key = 'garbage' and t.published and t.is_sandbox = false
  `);
  assert(retiredGarbage.rows[0]?.status === "retired", "UofT garbage was not kept retired after the syrup insert");

  await db.exec(`
    update public.service_sessions
      set status = 'voided'
      where person_id = '${TECH}'
        and status = 'open'
        and site_id = '${sinai}';
  `);
  const syrupVisit = crypto.randomUUID();
  await asUser(TECH, `select public.start_session('${syrupVisit}'::uuid, '${sinai}'::uuid, ${atToronto(serviceToday, "11:45")})`);
  const syrupFlags = await db.query<{ key: string; id: string; allowed: string | null; title: string }>(`
    select item->>'key' as key, item->>'id' as id, item->>'not_needed_allowed' as allowed, item->>'title' as title
    from public.service_sessions sess,
      jsonb_array_elements(sess.checklist_snapshot->'sections') sec,
      jsonb_array_elements(sec->'items') item
    where sess.id = '${syrupVisit}' and item->>'key' in ('syrup', 'syrup_topups', 'powder_clean')
  `);
  const syrupFlag = syrupFlags.rows.find((row) => row.key === "syrup");
  const topupFlag = syrupFlags.rows.find((row) => row.key === "syrup_topups");
  const powderFlag = syrupFlags.rows.find((row) => row.key === "powder_clean");
  assert(syrupFlag?.allowed === "true" && syrupFlag.title === "Syrup cleaning", "a new visit still locked Not needed on syrup cleaning");
  assert(topupFlag?.allowed === "true" && topupFlag.title === "Syrup top-ups", "a new visit locked Not needed on syrup top-ups");
  assert(powderFlag?.allowed === "false", "powder clean lost its Not needed lock");
  await asUser(TECH, `select public.save_completion('${syrupVisit}', '${syrupFlag!.id}', 'not_needed', null, '', null, 1, '${crypto.randomUUID()}', 'syrup')`);
  await asUser(TECH, `select public.save_completion('${syrupVisit}', '${topupFlag!.id}', 'not_needed', null, '', null, 1, '${crypto.randomUUID()}', 'syrup_topups')`);
  assert(
    await errorIncludes(
      TECH,
      `select public.save_completion('${syrupVisit}', '${powderFlag!.id}', 'not_needed', null, '', null, 1, '${crypto.randomUUID()}', 'powder_clean')`,
      "every service",
    ),
    "Not needed was accepted on powder clean after the syrup change",
  );

  const stockHome = readFileSync(resolve(root, "app/src/screens/StockPages.tsx"), "utf8");
  const stockViews = readFileSync(resolve(root, "app/src/screens/stockViews.tsx"), "utf8");
  const stockApp = readFileSync(resolve(root, "app/src/App.tsx"), "utf8");
  const homePage = stockHome.slice(stockHome.indexOf("export function StockHomePage"), stockHome.indexOf("export function WarehousePage"));
  const warehousePage = stockHome.slice(stockHome.indexOf("export function WarehousePage"), stockHome.indexOf("export function LowOutPage"));
  assert(homePage.includes("<StockTabs") && homePage.includes("<StockGlanceView") && homePage.includes("<FlagStockPanel"), "Kiosk stock is missing the glance, flag panel, or tab switcher");
  assert(!homePage.includes("<DupontBoard"), "Kiosk stock still shows the Dupont warehouse board");
  assert(warehousePage.includes("<StockTabs") && warehousePage.includes("<DupontBoard"), "Dupont warehouse is missing the board or tab switcher");
  assert(!warehousePage.includes("<StockGlanceView") && !warehousePage.includes("<FlagStockPanel"), "Dupont warehouse still shows kiosk stock flags");
  assert(stockViews.includes("DUPONT_WAREHOUSE_PATH") && stockViews.includes("canManageOrders"), "the reorder banner or admin-only order controls are missing");
  assert(stockApp.includes('path="/flags" element={<Navigate to="/inventory" replace />}'), "/flags no longer opens Kiosk stock");

  const stockSql = readFileSync(resolve(root, "supabase/migrations", "0038_dupont_tech_stock_adjust.sql"), "utf8");
  assert(!stockSql.includes("photo_audit") && !stockSql.includes("kc_confirmations"), "0038 depends on a table the live database does not have");
  await db.exec(stockSql);
  await db.exec(stockSql);
  const stockDef = await db.query<{ def: string }>(
    "select pg_get_functiondef(p.oid) as def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'record_stock'",
  );
  assert(!stockDef.rows[0].def.includes("Only an admin can add or take Dupont stock"), "techs are still blocked from adding or taking Dupont stock");
  const stockPriv = await db.query<{ anon_can: boolean; auth_can: boolean }>(`
    select
      has_function_privilege('anon', 'public.record_stock(uuid, uuid, text, numeric, text, uuid)', 'execute') as anon_can,
      has_function_privilege('authenticated', 'public.record_stock(uuid, uuid, text, numeric, text, uuid)', 'execute') as auth_can
  `);
  assert(stockPriv.rows[0].anon_can !== true, "anon can call record_stock");
  assert(stockPriv.rows[0].auth_can === true, "a signed-in person cannot call record_stock");

  const VISITOR = "88888888-8888-4888-8888-888888888888";
  await db.exec(`
    insert into public.people (id, auth_user_id, full_name, goes_by, role, active, mode)
    values ('${VISITOR}', '${VISITOR}', 'Visitor Example', 'Visitor', 'visitor', true, 'live');
    update public.people set mode = 'live', active = true where id in ('${ADMIN}', '${TECH}', '${OTHER}');
  `);

  async function dupontQty(skuId: string, sandbox: boolean) {
    const row = await db.query<{ n: number }>(`
      select coalesce(sum(delta_base), 0)::float as n
      from public.inventory_tx
      where sku_id = '${skuId}' and location = 'dupont' and site_id is null and is_sandbox = ${sandbox}
    `);
    return Number(row.rows[0]?.n ?? 0);
  }

  const liveSku = liveOatStock.rows[0].id;
  const practiceSku = oat.rows[0].id;
  await asUser(ADMIN, `select public.record_stock('${liveSku}', null, 'recount', 20, 'seed live dupont', '${crypto.randomUUID()}'::uuid)`);
  await asUser(TECH, `select public.record_stock('${liveSku}', null, 'add', 3, 'tech added', '${crypto.randomUUID()}'::uuid)`);
  assert(await dupontQty(liveSku, false) === 23, "a tech could not add Dupont stock");
  await asUser(TECH, `select public.record_stock('${liveSku}', null, 'take', 2, 'tech took', '${crypto.randomUUID()}'::uuid)`);
  assert(await dupontQty(liveSku, false) === 21, "a tech could not take Dupont stock");
  await asUser(TECH, `select public.record_stock('${liveSku}', null, 'recount', 18, 'tech recount', '${crypto.randomUUID()}'::uuid)`);
  assert(await dupontQty(liveSku, false) === 18, "a tech could not recount Dupont stock");

  await db.exec(`update public.people set mode = 'practice' where id = '${TECH}'`);
  const practiceBefore = await dupontQty(practiceSku, true);
  await asUser(TECH, `select public.record_stock('${practiceSku}', null, 'add', 4, 'practice add', '${crypto.randomUUID()}'::uuid)`);
  await asUser(TECH, `select public.record_stock('${practiceSku}', null, 'take', 1, 'practice take', '${crypto.randomUUID()}'::uuid)`);
  await asUser(TECH, `select public.record_stock('${practiceSku}', null, 'recount', ${practiceBefore + 5}, 'practice recount', '${crypto.randomUUID()}'::uuid)`);
  assert(await dupontQty(practiceSku, true) === practiceBefore + 5, "a tech in practice could not adjust practice Dupont stock");
  assert(await dupontQty(liveSku, false) === 18, "a tech in practice changed live Dupont stock");
  await db.exec(`update public.people set mode = 'live' where id = '${TECH}'`);

  const traineeBefore = await dupontQty(practiceSku, true);
  await asUser(TRAINEE, `select public.record_stock('${practiceSku}', null, 'add', 2, 'trainee add', '${crypto.randomUUID()}'::uuid)`);
  await asUser(TRAINEE, `select public.record_stock('${practiceSku}', null, 'take', 1, 'trainee take', '${crypto.randomUUID()}'::uuid)`);
  await asUser(TRAINEE, `select public.record_stock('${practiceSku}', null, 'recount', ${traineeBefore + 3}, 'trainee recount', '${crypto.randomUUID()}'::uuid)`);
  assert(await dupontQty(practiceSku, true) === traineeBefore + 3, "a trainee could not adjust practice Dupont stock");
  await asUser(TRAINEE, `select public.record_stock('${liveSku}', null, 'add', 1, 'live sku in practice', '${crypto.randomUUID()}'::uuid)`);
  assert(await dupontQty(liveSku, false) === 18, "a trainee changed live Dupont stock");

  assert(
    await errorIncludes(VISITOR, `select public.record_stock('${liveSku}', null, 'add', 1, 'visitor', '${crypto.randomUUID()}'::uuid)`, "Not allowed"),
    "a visitor added Dupont stock",
  );
  assert(
    await fails(null, `select public.record_stock('${liveSku}', null, 'take', 1, 'anon', '${crypto.randomUUID()}'::uuid)`),
    "a signed-out caller changed Dupont stock",
  );
  await db.exec(`update public.people set active = false where id = '${TECH}'`);
  assert(
    await errorIncludes(TECH, `select public.record_stock('${liveSku}', null, 'recount', 18, 'inactive', '${crypto.randomUUID()}'::uuid)`, "Not allowed"),
    "an inactive tech changed Dupont stock",
  );
  await db.exec(`update public.people set active = true, mode = 'live' where id = '${TECH}'`);

  await asUser(ADMIN, `select public.record_warehouse_order('${liveSku}', 6, 'admin order', '${crypto.randomUUID()}'::uuid)`);
  const liveOrder = await db.query<{ id: string }>(`
    select id from public.warehouse_orders
    where sku_id = '${liveSku}' and status = 'en_route' and is_sandbox = false
    order by created_at desc
    limit 1
  `);
  assert(liveOrder.rows[0]?.id, "the live warehouse order was not saved");
  assert(
    await errorIncludes(TECH, `select public.record_warehouse_order('${liveSku}', 2, 'tech order', '${crypto.randomUUID()}'::uuid)`, "Only an admin can record a warehouse order"),
    "a tech recorded a warehouse order",
  );
  assert(
    await errorIncludes(TECH, `select public.receive_warehouse_order('${liveOrder.rows[0].id}', '${crypto.randomUUID()}'::uuid)`, "Only an admin can change Dupont stock"),
    "a tech received a warehouse order",
  );
  assert(
    await errorIncludes(TECH, `select public.cancel_warehouse_order('${liveOrder.rows[0].id}')`, "Only an admin can cancel a warehouse order"),
    "a tech cancelled a warehouse order",
  );
  assert(
    await errorIncludes(TRAINEE, `select public.record_warehouse_order('${practiceSku}', 2, 'trainee order', '${crypto.randomUUID()}'::uuid)`, "Only an admin can record a warehouse order"),
    "a trainee recorded a warehouse order",
  );
  await asUser(ADMIN, `select public.cancel_warehouse_order('${liveOrder.rows[0].id}')`);

  console.log("RLS checks passed");
  await db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
