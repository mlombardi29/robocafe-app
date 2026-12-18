/**
 * Applies 0001–0006, installs the live visit functions, then applies 0036.
 * Those six migrations have no photo_audit_shots or kc_confirmations table.
 * Does not touch the hosted project.
 *
 * Run: cd app && npx tsx ../scripts/verify-0036-live-shape.ts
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

function assert(cond: unknown, message: string) {
  if (!cond) throw new Error(message);
}

async function main() {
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
  ]) {
    await db.exec(readFileSync(resolve(root, "supabase/migrations", file), "utf8"));
  }

  const missing = await db.query<{ kc: string | null; shots: string | null }>(
    "select to_regclass('public.kc_confirmations')::text as kc, to_regclass('public.photo_audit_shots')::text as shots",
  );
  assert(missing.rows[0].kc == null && missing.rows[0].shots == null, "the live-shaped database already had photo or KC tables");

  await db.exec(readFileSync(resolve(root, "scripts/fixtures/live-visit-functions.sql"), "utf8"));
  const before = await db.query<{ args: string }>(
    "select pg_get_function_identity_arguments(oid) as args from pg_proc where proname = 'start_session'",
  );
  assert(before.rows.length === 1 && before.rows[0].args.endsWith("p_estimated boolean"), `live start_session was not the 4-argument function: ${before.rows.map((row) => row.args).join(" | ")}`);

  await db.exec(readFileSync(resolve(root, "supabase/migrations", "0036_service_day.sql"), "utf8"));

  const after = await db.query<{ args: string; def: string }>(`
    select pg_get_function_identity_arguments(p.oid) as args, pg_get_functiondef(p.oid) as def
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'start_session'
  `);
  assert(after.rows.length === 1, `start_session overloads remained: ${after.rows.map((row) => row.args).join(" | ")}`);
  assert(after.rows[0].args.endsWith("p_service_date date"), `start_session args were ${after.rows[0].args}`);
  assert(!after.rows[0].def.includes("photo_audit") && !after.rows[0].def.includes("kc_confirmations"), "start_session still mentions a table the live database does not have");

  const bodies = await db.query<{ name: string; def: string }>(`
    select p.proname as name, pg_get_functiondef(p.oid) as def
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('complete_session', 'decide_correction')
  `);
  const body = (name: string) => bodies.rows.find((row) => row.name === name)?.def ?? "";
  assert(!body("complete_session").includes("service_date ="), "completing a visit still rewrites the service day");
  assert(!body("complete_session").includes("photo_audit") && !body("complete_session").includes("kc_confirmations"), "complete_session still reads a missing table");
  assert(!body("decide_correction").includes("service_date"), "an approved correction still rewrites the service day");
  assert(body("decide_correction").includes("no new start or end time"), "a blank correction is no longer rejected");
  assert(body("decide_correction").includes("does not change the visit times"), "an unchanged correction is no longer rejected");
  assert(body("decide_correction").includes("must be after the start time"), "a backwards correction is no longer rejected");

  const sinai = await db.query<{ id: string }>("select id from public.sites where short_name = 'Sinai' and is_sandbox = false");
  const practiceSinai = await db.query<{ id: string }>("select id from public.sites where short_name = 'PRACTICE Sinai'");
  await db.exec(`
    insert into public.people (id, auth_user_id, full_name, goes_by, role, active, mode) values
      ('${ADMIN}', '${ADMIN}', 'Admin Example', 'Admin', 'admin', true, 'live'),
      ('${TECH}', '${TECH}', 'Tech Example', 'Tech', 'tech', true, 'live');
    insert into public.person_sites (person_id, site_id) values ('${TECH}', '${sinai.rows[0].id}');
  `);

  async function asUser<T extends Record<string, unknown>>(userId: string, sql: string) {
    return db.transaction(async (tx) => {
      await tx.exec("set local role authenticated");
      await tx.exec(`select set_config('request.jwt.claim.sub', '${userId}', true)`);
      return tx.query<T>(sql);
    });
  }
  async function errorIncludes(userId: string, sql: string, text: string) {
    try {
      await asUser(userId, sql);
      return false;
    } catch (err) {
      return String(err).toLowerCase().includes(text.toLowerCase());
    }
  }

  const window = await db.query<{ today: string; yesterday: string; older: string }>(`
    select (now() at time zone 'America/Toronto')::date::text as today,
           ((now() at time zone 'America/Toronto')::date - 1)::text as yesterday,
           ((now() at time zone 'America/Toronto')::date - 2)::text as older
  `);
  const today = window.rows[0].today;
  const yesterday = window.rows[0].yesterday;
  const older = window.rows[0].older;
  const atToronto = (day: string, hhmm: string) => `(('${day}'::date + time '${hhmm}') at time zone 'America/Toronto')`;

  assert(
    await errorIncludes(TECH, `select public.start_session('${crypto.randomUUID()}'::uuid, '${sinai.rows[0].id}'::uuid, ${atToronto(today, "00:30")}, false, '${older}'::date)`, "today or yesterday"),
    "a service day older than yesterday was saved",
  );

  const visit = "d1111111-1111-4111-8111-111111111111";
  await asUser(TECH, `select public.start_session('${visit}'::uuid, '${sinai.rows[0].id}'::uuid, ${atToronto(today, "00:30")}, false, '${yesterday}'::date)`);
  await db.exec(`update public.service_sessions set checklist_snapshot = '{"sections":[]}'::jsonb where id = '${visit}'`);
  await asUser(TECH, `select public.complete_session('${visit}', ${atToronto(today, "01:15")}, null)`);
  const saved = await db.query<{ service_date: string; start_local: string; end_local: string }>(`
    select service_date::text as service_date,
           to_char(start_at at time zone 'America/Toronto', 'YYYY-MM-DD HH24:MI') as start_local,
           to_char(end_at at time zone 'America/Toronto', 'YYYY-MM-DD HH24:MI') as end_local
    from public.service_sessions where id = '${visit}'
  `);
  assert(saved.rows[0].service_date === yesterday, `service day followed the clock: ${saved.rows[0].service_date}`);
  assert(saved.rows[0].start_local === `${today} 00:30`, `start time moved: ${saved.rows[0].start_local}`);
  assert(saved.rows[0].end_local === `${today} 01:15`, `end time moved: ${saved.rows[0].end_local}`);

  const blank = "d2222222-2222-4222-8222-222222222222";
  const same = "d3333333-3333-4333-8333-333333333333";
  const backwards = "d4444444-4444-4444-8444-444444444444";
  const change = "d5555555-5555-4555-8555-555555555555";
  await db.exec(`
    insert into public.time_corrections (id, session_id, requested_by, reason, requested_start, requested_end, status) values
      ('${blank}', '${visit}', '${TECH}', 'blank', null, null, 'pending'),
      ('${same}', '${visit}', '${TECH}', 'same', ${atToronto(today, "00:30")}, ${atToronto(today, "01:15")}, 'pending'),
      ('${backwards}', '${visit}', '${TECH}', 'backwards', ${atToronto(today, "02:00")}, ${atToronto(today, "01:00")}, 'pending'),
      ('${change}', '${visit}', '${TECH}', 'clock only', ${atToronto(today, "00:45")}, ${atToronto(today, "01:15")}, 'pending');
  `);
  assert(await errorIncludes(ADMIN, `select public.decide_correction('${blank}', true, 'no')`, "no new start or end"), "a blank correction was approved");
  assert(await errorIncludes(ADMIN, `select public.decide_correction('${same}', true, 'no')`, "does not change"), "an unchanged correction was approved");
  assert(await errorIncludes(ADMIN, `select public.decide_correction('${backwards}', true, 'no')`, "must be after"), "a backwards correction was approved");
  await asUser(ADMIN, `select public.decide_correction('${change}', true, 'ok')`);
  const corrected = await db.query<{ service_date: string; start_local: string }>(`
    select service_date::text as service_date,
           to_char(start_at at time zone 'America/Toronto', 'YYYY-MM-DD HH24:MI') as start_local
    from public.service_sessions where id = '${visit}'
  `);
  assert(corrected.rows[0].service_date === yesterday, `correction moved the service day to ${corrected.rows[0].service_date}`);
  assert(corrected.rows[0].start_local === `${today} 00:45`, `correction did not keep the new clock: ${corrected.rows[0].start_local}`);

  await db.exec(`update public.people set mode = 'practice' where id = '${TECH}'`);
  const practiceVisit = "d6666666-6666-4666-8666-666666666666";
  await asUser(TECH, `select public.start_session('${practiceVisit}'::uuid, '${practiceSinai.rows[0].id}'::uuid, ${atToronto(today, "00:30")}, false, '${yesterday}'::date)`);
  await db.exec(`update public.service_sessions set checklist_snapshot = '{"sections":[]}'::jsonb where id = '${practiceVisit}'`);
  await asUser(TECH, `select public.complete_session('${practiceVisit}', ${atToronto(today, "01:15")}, null)`);
  const practice = await db.query<{ service_date: string; sandbox: boolean; start_local: string; end_local: string }>(`
    select service_date::text as service_date, is_sandbox as sandbox,
           to_char(start_at at time zone 'America/Toronto', 'YYYY-MM-DD HH24:MI') as start_local,
           to_char(end_at at time zone 'America/Toronto', 'YYYY-MM-DD HH24:MI') as end_local
    from public.service_sessions where id = '${practiceVisit}'
  `);
  assert(practice.rows[0].sandbox === true, "practice visit was saved as live");
  assert(practice.rows[0].service_date === yesterday, `practice service day followed the clock: ${practice.rows[0].service_date}`);
  assert(practice.rows[0].start_local === `${today} 00:30` && practice.rows[0].end_local === `${today} 01:15`, "practice clocks were rewritten");

  console.log("Live-shaped 0036 checks passed");
  await db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
