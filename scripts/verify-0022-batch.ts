/**
 * Local Postgres gate for checklist wording, the weekly roster, and sample pay.
 * Applies the repo migrations. Does not touch the hosted project.
 *
 * Run from the repo root: npx tsx scripts/verify-0022-batch.ts
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { amountForWorkedShift } from "../app/src/lib/pay.ts";
import { buildPayPeriod, type PeriodReimbursement, type PeriodShift, type PeriodTrip } from "../app/src/lib/payPeriod.ts";

const require = createRequire("/tmp/node_modules/pg/package.json");
const { Client } = require("pg") as typeof import("pg");

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const socket = "postgresql:///postgres?host=/var/run/postgresql";
const ADMIN = "11111111-1111-4111-8111-111111111111";
const PETER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const IMRAN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const through0021 = [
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
  "0017_coverage_charges.sql",
  "0018_edit_charges.sql",
  "0019_tech_warehouse_recount.sql",
  "0020_trip_pay.sql",
  "0021_fix_distinct_sites_search_path.sql",
];

const liveThrough0021 = through0021.filter((name) => !/^001[1-5]_/.test(name));

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

function sha256(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

function sqlFile(name: string) {
  return readFileSync(resolve(root, "supabase/migrations", name), "utf8");
}

function psql(databaseUrl: string, sql: string) {
  const result = spawnSync("psql", [databaseUrl, "-v", "ON_ERROR_STOP=1", "-f", "-"], {
    input: sql,
    encoding: "utf8",
  });
  return result;
}

function psqlOk(databaseUrl: string, sql: string) {
  const result = psql(databaseUrl, sql);
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || "psql failed");
}

function freshDb(name: string) {
  const admin = socket;
  spawnSync("psql", [admin, "-c", `drop database if exists ${name}`], { encoding: "utf8" });
  const created = spawnSync("psql", [admin, "-v", "ON_ERROR_STOP=1", "-c", `create database ${name} owner ubuntu`], {
    encoding: "utf8",
  });
  if (created.status !== 0) throw new Error(created.stderr || created.stdout || "create database failed");
  const url = `postgresql:///${name}?host=/var/run/postgresql`;
  psqlOk(
    url,
    `
    create schema if not exists auth;
    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `,
  );
  return url;
}

function apply(url: string, files: string[]) {
  for (const name of files) psqlOk(url, sqlFile(name));
}

async function asUser(client: import("pg").Client, userId: string, sql: string) {
  await client.query("begin");
  try {
    await client.query("set local role authenticated");
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    const result = await client.query(sql);
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback");
    throw err;
  }
}

async function wording(client: import("pg").Client) {
  const rows = await client.query<{ code: string; key: string; title: string; status: string; blocks: boolean; details: string | null }>(`
    select m.code, i.key, i.title, i.status, i.blocks_clean_start as blocks, i.details
    from public.checklist_items i
    join public.checklist_sections s on s.id = i.section_id
    join public.checklist_templates t on t.id = s.template_id
    join public.models m on m.id = t.model_id
    where i.key in (
      'arm_calibration', 'arm_sensor', 'empty_pucks', 'long_water', 'syrup',
      'powder_clean', 'powder_fill', 'door_check', 'exit_maint', 'deep_clean_nozzles',
      'test_drink', 'garbage'
    )
  `);
  const get = (code: string, key: string) => {
    const row = rows.rows.find((item) => item.code === code && item.key === key);
    if (!row) throw new Error(`missing ${code}/${key}`);
    return row;
  };
  assert(get("s35", "arm_calibration").details?.startsWith("1. On the pick-up tablet, go to Robot API."), "Sinai calibration");
  assert(get("s5", "arm_calibration").details?.includes("On the order tablet go to Robot API."), "RBC calibration changed");
  assert(get("s35", "arm_sensor").details?.includes("near the wrist of the claw, should be solid green."), "Sinai sensor step 3");
  assert(get("s35", "arm_sensor").details?.includes("Look at the light on the sensor on the side of the robot arm, near the wrist of the claw."), "Sinai sensor step 1");
  assert(get("s35", "empty_pucks").title === "Empty puck drawer, if needed" && get("s35", "empty_pucks").blocks === false, "Sinai pucks");
  assert(get("s5", "empty_pucks").title === "Empty pucks, if needed", "RBC puck title changed");
  assert(get("s35", "long_water").details?.includes("Select the Long Water Pour 2x-3x."), "Sinai long water");
  for (const code of ["s35", "s22"]) {
    const syrup = get(code, "syrup").details ?? "";
    assert(syrup.includes("3. Follow the prompts on the syrup screen."), `${code} syrup step 3`);
    assert(syrup.includes("4. Use scalding hot water for cleaning."), `${code} syrup step 4`);
    assert(!syrup.includes("syrup containers"), `${code} old syrup prompt`);
  }
  assert(!get("s5", "syrup").details?.includes("syrup screen"), "RBC syrup changed");
  assert(!get("s35", "powder_clean").details?.includes("matcha"), "Sinai powder clean still mentions matcha");
  assert(!get("s35", "powder_clean").details?.includes("Do not delete history"), "Sinai history sentence");
  const uoftPowder = get("s22", "powder_clean").details ?? "";
  assert(uoftPowder.includes("Powdered matcha is not in use right now"), "UofT matcha note removed");
  assert(!uoftPowder.includes("Do not delete history"), "UofT history sentence");
  assert(get("s5", "powder_clean").details?.includes("Do not delete history"), "RBC history sentence removed");
  assert(get("s35", "powder_fill").details === "Fill only if below half.", "Sinai powder fill");
  assert(get("s22", "powder_fill").details?.includes("Matcha is unused"), "UofT powder fill changed");
  const door = get("s35", "door_check").details ?? "";
  assert(door.includes("the drink elevators move up and down to the customer opening."), "Sinai elevator step 1");
  assert(door.includes("especially above them."), "Sinai elevator step 2");
  assert(door.includes("A blocked elevator stops the kiosk and can break it."), "Sinai elevator step 3");
  assert(door.includes("Other doors on the kiosk are separate. Do not block those either."), "Sinai elevator extra info");
  assert(get("s35", "exit_maint").details === "Press the logo 5x.", "Sinai exit");
  assert(get("s22", "exit_maint").details === "Press the logo 5x.", "UofT exit");
  assert(get("s5", "exit_maint").details == null, "RBC exit changed");
  assert(get("s35", "deep_clean_nozzles").details === "Use a toothbrush on the bottom nozzles to clear build-up.", "Sinai nozzles");
  assert(get("s22", "deep_clean_nozzles").details === "Use a toothbrush on the bottom nozzles to clear build-up.", "UofT nozzles");
  const drink = get("s22", "test_drink").details ?? "";
  assert(drink.includes("The drink must include milk.") && !drink.includes("App-credit") && !drink.includes("Additional info"), "UofT test drink");
  assert(get("s22", "garbage").status === "retired", "UofT garbage retired");
  assert(get("s35", "garbage").status === "active", "Sinai garbage retired");
  assert(get("s5", "garbage").status === "active", "RBC garbage retired");
}

async function payroll(client: import("pg").Client) {
  const sessions = await client.query<{ goes_by: string; service_date: string; short_name: string; minutes: number; notes: string }>(`
    select p.goes_by, s.service_date::text, site.short_name,
           round(extract(epoch from (s.end_at - s.start_at)) / 60)::int as minutes,
           s.notes
    from public.service_sessions s
    join public.people p on p.id = s.person_id
    join public.sites site on site.id = s.site_id
    where s.legacy_id = 'sample-pay-v1' and s.is_sandbox and s.status = 'completed'
  `);
  assert(sessions.rows.length === 28, `expected 28 sample visits, got ${sessions.rows.length}`);
  assert(sessions.rows.every((row) => row.notes.startsWith("SAMPLE")), "a visit note does not start with SAMPLE");

  const trips = await client.query<{ goes_by: string; trip_on: string; kind: "warehouse_pickup" | "milk_run"; amount: string; note: string; milk: string | null; received: boolean }>(`
    select p.goes_by, t.trip_on::text, t.kind, t.rate_amount::text as amount, t.note,
           t.milk_cost::text as milk, t.receipt_received_at is not null as received
    from public.trip_logs t
    join public.people p on p.id = t.person_id
    where t.legacy_id = 'sample-pay-v1' and t.is_sandbox and not t.voided
  `);
  assert(trips.rows.every((row) => row.note.startsWith("SAMPLE")), "a trip note does not start with SAMPLE");

  const charges = await client.query<{ goes_by: string; amount: string; note: string; trip_on: string | null; created_on: string; received: boolean | null; site: string | null }>(`
    select p.goes_by, c.amount::text, c.note,
           t.trip_on::text as trip_on,
           (c.created_at at time zone 'America/Toronto')::date::text as created_on,
           t.receipt_received_at is not null as received,
           site.short_name as site
    from public.charges c
    join public.people p on p.id = c.person_id
    left join public.trip_logs t on t.id = c.trip_log_id
    left join public.sites site on site.id = c.site_id
    where c.legacy_id = 'sample-pay-v1' and c.is_sandbox and not c.voided
  `);
  assert(charges.rows.every((row) => row.note.startsWith("SAMPLE")), "a charge note does not start with SAMPLE");
  const allKiosks = charges.rows.find((row) => row.goes_by === "Imran" && row.note === "SAMPLE reimbursement");
  assert(allKiosks && allKiosks.site == null && Number(allKiosks.amount) === 22.5, "Imran all-kiosks reimbursement");
  const sinaiCharge = charges.rows.find((row) => row.goes_by === "Peter" && row.note === "SAMPLE reimbursement");
  assert(sinaiCharge?.site === "PRACTICE Sinai" && Number(sinaiCharge.amount) === 14.99, "Peter Sinai reimbursement");

  const payments = await client.query("select count(*)::int as n from public.payments");
  assert(payments.rows[0].n === 0, "sample seed wrote a payment");

  function totals(name: string, from: string, to: string) {
    const shifts: PeriodShift[] = sessions.rows
      .filter((row) => row.goes_by === name)
      .map((row) => ({
        date: row.service_date,
        site: row.short_name,
        minutes: row.minutes,
        amount: amountForWorkedShift({
          workerRates: [{ effectiveOn: "2026-11-01", hourlyRate: 20 }],
          minutes: row.minutes,
          day: row.service_date,
        }),
      }));
    const periodTrips: PeriodTrip[] = trips.rows
      .filter((row) => row.goes_by === name)
      .map((row) => ({
        date: row.trip_on,
        kind: row.kind,
        sites: [],
        note: row.note,
        amount: Number(row.amount),
        milkCost: row.milk == null ? null : Number(row.milk),
        receiptReceived: row.received,
      }));
    const reimbursements: PeriodReimbursement[] = charges.rows
      .filter((row) => row.goes_by === name)
      .map((row) => ({
        date: row.trip_on || row.created_on,
        note: row.note,
        amount: Number(row.amount),
        held: Boolean(row.trip_on) && row.received === false,
      }));
    return buildPayPeriod({ from, to, shifts, trips: periodTrips, reimbursements });
  }

  const peter1 = totals("Peter", "2026-11-16", "2026-11-22");
  const imran1 = totals("Imran", "2026-11-16", "2026-11-22");
  const peter2 = totals("Peter", "2026-11-23", "2026-11-29");
  const imran2 = totals("Imran", "2026-11-23", "2026-11-29");
  assert(peter1.shiftsTotal === 140 && peter1.reimbursementsTotal === 14.99 && peter1.tripsTotal === 0, `Peter week 1 ${JSON.stringify(peter1)}`);
  assert(imran1.shiftsTotal === 105 && imran1.total === 105, `Imran week 1 ${JSON.stringify(imran1)}`);
  assert(peter2.shiftsTotal === 140 && peter2.tripsTotal === 10 && peter2.total === 150, `Peter week 2 ${JSON.stringify(peter2)}`);
  assert(peter2.reimbursements.some((row) => row.held && row.amount === 9.98), "Peter held milk was counted or missing");
  assert(imran2.shiftsTotal === 105 && imran2.tripsTotal === 22 && imran2.reimbursementsTotal === 40.97 && imran2.total === 167.97, `Imran week 2 ${JSON.stringify(imran2)}`);
  return {
    peterWeek1: { shifts: peter1.shiftsTotal, reimbursements: peter1.reimbursementsTotal },
    imranWeek1: imran1.total,
    peterWeek2: { total: peter2.total, held: 9.98 },
    imranWeek2: imran2.total,
  };
}

async function main() {
  const hash0022 = sha256(sqlFile("0022_checklist_wording.sql"));
  const hash0023 = sha256(sqlFile("0023_weekly_schedule.sql"));

  const fullUrl = freshDb("kioskops_batch_full");
  apply(fullUrl, through0021);
  const full = new Client({ connectionString: fullUrl });
  await full.connect();
  await full.query(
    `insert into public.people (id, auth_user_id, full_name, goes_by, email, role, active, mode)
     values ($1, $1, 'Admin Example', 'Admin', 'admin@example.com', 'admin', true, 'live')`,
    [ADMIN],
  );
  const uoft = await full.query<{ id: string }>("select id from public.sites where short_name = 'UofT' and is_sandbox = false");
  await full.query(
    `insert into public.service_sessions (site_id, person_id, service_date, status, checklist_snapshot, notes)
     values ($1, $2, '2026-10-02', 'completed', $3::jsonb, 'historical visit')`,
    [uoft.rows[0].id, ADMIN, JSON.stringify({ sections: [{ items: [{ key: "garbage", title: "Cup and drink garbage" }] }] })],
  );
  apply(fullUrl, ["0022_checklist_wording.sql"]);
  const kept = await full.query<{ title: string }>(`
    select item->>'title' as title
    from public.service_sessions s,
      jsonb_array_elements(s.checklist_snapshot->'sections') sec,
      jsonb_array_elements(sec->'items') item
    where s.notes = 'historical visit' and item->>'key' = 'garbage'
  `);
  assert(kept.rows[0]?.title === "Cup and drink garbage", "0022 rewrote a past visit snapshot");
  await wording(full);
  const versionBefore = await full.query<{ version: number }>(`
    select t.version from public.checklist_templates t
    join public.models m on m.id = t.model_id where m.code = 's22'
  `);
  apply(fullUrl, ["0022_checklist_wording.sql"]);
  const versionAfter = await full.query<{ version: number }>(`
    select t.version from public.checklist_templates t
    join public.models m on m.id = t.model_id where m.code = 's22'
  `);
  assert(versionAfter.rows[0].version === versionBefore.rows[0].version, "re-applying 0022 bumped the template version");

  await full.query(
    `insert into public.people (id, auth_user_id, full_name, goes_by, email, role, active, mode)
     values ($1, $1, 'Peter Example', 'Peter', 'peter@example.com', 'tech', true, 'live')`,
    [PETER],
  );
  apply(fullUrl, ["0023_weekly_schedule.sql"]);
  const beforeImran = await full.query<{ weekday: number; goes_by: string | null }>(`
    select w.weekday, p.goes_by
    from public.weekly_assignments w
    left join public.people p on p.id = w.person_id
    order by w.weekday
  `);
  const nameOn = (weekday: number) => beforeImran.rows.find((row) => row.weekday === weekday)?.goes_by ?? null;
  assert([1, 2, 6, 0].every((day) => nameOn(day) === "Peter"), "Peter was not seeded onto Mon/Tue/Sat/Sun");
  assert([3, 4, 5].every((day) => nameOn(day) == null), "Imran was assigned before he existed");

  const missing = psql(fullUrl, readFileSync(resolve(root, "supabase/scripts/sample-pay-v1.sql"), "utf8"));
  assert(missing.status !== 0 && (missing.stderr || "").includes("Imran"), "seed did not fail clearly when Imran was missing");

  await full.query(
    `insert into public.people (id, auth_user_id, full_name, goes_by, email, role, active, mode)
     values ($1, $1, 'Imran Aslam', 'Imran', 'imran7757@yahoo.com', 'tech', true, 'live')`,
    [IMRAN],
  );
  psqlOk(fullUrl, readFileSync(resolve(root, "supabase/scripts/sample-pay-v1.sql"), "utf8"));
  const figures = await payroll(full);
  const afterSeed = await full.query<{ weekday: number; goes_by: string | null }>(`
    select w.weekday, p.goes_by
    from public.weekly_assignments w
    left join public.people p on p.id = w.person_id
  `);
  assert(afterSeed.rows.filter((row) => row.goes_by === "Imran").map((row) => row.weekday).sort().join() === "3,4,5", "seed did not fill Imran's empty days");

  await asUser(full, ADMIN, `select public.start_session(gen_random_uuid(), '${uoft.rows[0].id}', now(), false)`);
  const fresh = await full.query<{ n: number }>(`
    select count(*)::int as n
    from public.service_sessions s,
      jsonb_array_elements(s.checklist_snapshot->'sections') sec,
      jsonb_array_elements(sec->'items') item
    where s.person_id = $1 and s.status = 'open' and item->>'key' = 'garbage'
  `, [ADMIN]);
  assert(fresh.rows[0].n === 0, "a new UofT visit still includes the retired garbage step");

  psqlOk(fullUrl, readFileSync(resolve(root, "supabase/scripts/remove-sample-pay-v1.sql"), "utf8"));
  const left = await full.query<{ n: number }>(`
    select (
      (select count(*) from public.service_sessions where legacy_id = 'sample-pay-v1')
      + (select count(*) from public.trip_logs where legacy_id = 'sample-pay-v1')
      + (select count(*) from public.charges where legacy_id = 'sample-pay-v1')
      + (select count(*) from public.pay_rates where legacy_id = 'sample-pay-v1')
    )::int as n
  `);
  assert(left.rows[0].n === 0, "remove left sample rows");
  const rosterKept = await full.query<{ n: number }>("select count(*)::int as n from public.weekly_assignments where person_id is not null");
  assert(rosterKept.rows[0].n === 7, "remove deleted the weekly roster");
  const historyKept = await full.query<{ n: number }>("select count(*)::int as n from public.service_sessions where notes = 'historical visit'");
  assert(historyKept.rows[0].n === 1, "remove deleted a non-sample visit");
  await full.end();

  const liveUrl = freshDb("kioskops_batch_live");
  apply(liveUrl, [...liveThrough0021, "0022_checklist_wording.sql"]);
  const live = new Client({ connectionString: liveUrl });
  await live.connect();
  await wording(live);
  await live.query(
    `insert into public.people (id, auth_user_id, full_name, goes_by, email, role, active, mode) values
      ($1, $1, 'Admin Example', 'Admin', 'admin@example.com', 'admin', true, 'live'),
      ($2, $2, 'Peter Example', 'Peter', 'peter@example.com', 'tech', true, 'live'),
      ($3, $3, 'Imran Aslam', 'Imran', 'imran7757@yahoo.com', 'tech', true, 'live')`,
    [ADMIN, PETER, IMRAN],
  );
  apply(liveUrl, ["0023_weekly_schedule.sql"]);
  psqlOk(liveUrl, readFileSync(resolve(root, "supabase/scripts/sample-pay-v1.sql"), "utf8"));
  const liveFigures = await payroll(live);
  assert(JSON.stringify(liveFigures) === JSON.stringify(figures), "live migration chain payroll differed from the full chain");
  const liveUoft = await live.query<{ id: string }>("select id from public.sites where short_name = 'UofT' and is_sandbox = false");
  await asUser(live, ADMIN, `select public.start_session(gen_random_uuid(), '${liveUoft.rows[0].id}', now(), false)`);
  const liveFresh = await live.query<{ n: number }>(`
    select count(*)::int as n
    from public.service_sessions s,
      jsonb_array_elements(s.checklist_snapshot->'sections') sec,
      jsonb_array_elements(sec->'items') item
    where s.person_id = $1 and s.status = 'open' and item->>'key' = 'garbage'
  `, [ADMIN]);
  assert(liveFresh.rows[0].n === 0, "live-chain start_session still snapshots UofT garbage");
  psqlOk(liveUrl, readFileSync(resolve(root, "supabase/scripts/remove-sample-pay-v1.sql"), "utf8"));
  await live.end();

  console.log(JSON.stringify({ hash0022, hash0023, figures }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
