import { json, preflight } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/supabase.ts";

/**
 * Read-only door for the bookkeeping agent.
 * PAYROLL_EXPORT_TOKEN is a function secret. It is not the service-role key
 * and it must not be committed. The service-role key stays inside this function.
 */

/** Compare SHA-256 digests so a shorter guess does not return early. */
async function tokensMatch(expected: string, got: string): Promise<boolean> {
  if (!expected) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
    crypto.subtle.digest("SHA-256", enc.encode(got)),
  ]);
  const aa = new Uint8Array(a);
  const bb = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < aa.length; i += 1) diff |= aa[i] ^ bb[i];
  return diff === 0;
}

function isMonday(iso: string): boolean {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return false;
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 1;
}

function bearer(req: Request): string {
  const header = req.headers.get("authorization") ?? "";
  return header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return preflight(req);
  if (req.method !== "POST") return json(req, 405, { error: "Method not allowed." });
  const expected = Deno.env.get("PAYROLL_EXPORT_TOKEN") ?? "";
  if (!(await tokensMatch(expected, bearer(req)))) return json(req, 401, { error: "Not allowed." });

  let body: { week_start?: string };
  try {
    body = await req.json();
  } catch {
    return json(req, 400, { error: "Week is required." });
  }
  const week = body.week_start ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week) || !isMonday(week)) {
    return json(req, 400, { error: "Week must start on a Monday." });
  }
  if (week < "2026-12-07") return json(req, 400, { error: "The first week this feed files is 7 Dec 2026." });

  const db = serviceClient();
  const { data, error } = await db.rpc("payroll_export_week", { p_week_start: week });
  if (error) return json(req, 400, { error: "Payroll week could not be read." });
  return json(req, 200, data);
});
