import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { inPractice } from "../lib/access";
import { torontoNow } from "../lib/dates";
import {
  FIRST_PAYROLL_WEEK,
  defaultExportWeek,
  isMonday,
  readyLinesTsv,
  type ExportLine,
} from "../lib/payrollExport";
import { NOT_TURNED_ON, turnedOff } from "../lib/rpcError";
import { supabase } from "../lib/supabase";
import { BackLink, Button, Card, ErrorText, Field, Screen, Title, inputClass } from "../ui";

type Blocker = {
  code: string;
  source_id: string | null;
  service_date: string | null;
  kiosk: string | null;
  message: string;
};

type PersonExport = {
  person_id: string;
  full_name: string;
  hourly_rate: number | null;
  ok: boolean;
  flags: string[];
  blockers: Blocker[];
  counts: { labour: number; pickup: number; reimbursement: number };
  lines: (ExportLine & { source_id: string; line_number: number })[];
  totals: {
    labour_hours: number;
    labour_pay: number | null;
    pickup_pay: number;
    reimbursements: number;
    grand_total: number | null;
  };
};

type Feed = {
  week_start: string;
  week_end: string;
  first_week: string;
  limits: { labour: number; pickup: number; reimbursement: number };
  people: PersonExport[];
};

function money(value: number | null): string {
  if (value == null || Number.isNaN(value)) return "—";
  return `$${Number(value).toFixed(2)}`;
}

export function PayrollExportPage() {
  const { profile } = useAuth();
  const practice = profile ? inPractice(profile.role, profile.mode) : false;
  const today = torontoNow().today;
  const [week, setWeek] = useState(defaultExportWeek(today));
  const [copied, setCopied] = useState("");
  const weekOk = isMonday(week) && week >= FIRST_PAYROLL_WEEK;

  const feed = useQuery({
    queryKey: ["payroll-export", week],
    enabled: weekOk,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("payroll_export_week", { p_week_start: week });
      if (error) throw error;
      return data as Feed;
    },
  });

  async function copy(label: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopied(label);
  }

  const error = feed.error as { code?: string; message?: string } | null;
  const message = !weekOk
    ? `Pick a Monday on or after ${FIRST_PAYROLL_WEEK}.`
    : error
      ? turnedOff(error, "payroll_export_week")
        ? NOT_TURNED_ON
        : error.message
      : "";

  return (
    <Screen>
      <BackLink to="/admin/payroll">Weekly pay</BackLink>
      <Title sub="Live pay for one finished Monday–Sunday week. Sterling uses the same rows. Sheet cells are in the Sterling runbook, not in this feed.">
        Receipt export
      </Title>
      {practice ? (
        <p className="mb-4 rounded-2xl bg-orange-100 px-4 py-3 text-sm text-orange-950">
          You are in practice. This export still reads live pay.
        </p>
      ) : null}
      <Field label="Week starting Monday">
        <input
          className={inputClass}
          type="date"
          min={FIRST_PAYROLL_WEEK}
          value={week}
          onChange={(event) => {
            setCopied("");
            setWeek(event.target.value);
          }}
        />
      </Field>
      {message ? <ErrorText>{message}</ErrorText> : null}
      {feed.data ? (
        <div className="grid gap-3">
          <p className="text-sm text-stone-600">
            {feed.data.week_start} to {feed.data.week_end}. Caps are {feed.data.limits.labour} labour, {feed.data.limits.pickup} pickups, {feed.data.limits.reimbursement} reimbursements.
          </p>
          <Button tone="quiet" onClick={() => void copy("json", JSON.stringify(feed.data, null, 2))}>
            {copied === "json" ? "Copied" : "Copy week JSON"}
          </Button>
          {feed.data.people.length === 0 ? <p className="text-stone-600">Nothing to file in that week.</p> : null}
          {feed.data.people.map((person) => (
            <Card key={person.person_id}>
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-xl font-semibold">{person.full_name}</h2>
                <span className={person.ok ? "text-sm font-semibold text-emerald-800" : "text-sm font-semibold text-red-800"}>
                  {person.ok ? "Ready to file" : "Do not file"}
                </span>
              </div>
              <p className="mt-1 text-sm text-stone-600">
                {person.hourly_rate == null ? "No single hourly rate" : `${money(person.hourly_rate)} / hour`}
                {person.flags.length ? ` · ${person.flags.join(", ")}` : ""}
              </p>
              <p className="mt-2 text-sm">
                Hours {Number(person.totals.labour_hours).toFixed(2)} · Labour {money(person.totals.labour_pay)} · Pickups {money(person.totals.pickup_pay)} · Supplies {money(person.totals.reimbursements)} · Total {money(person.totals.grand_total)}
              </p>
              {person.blockers.length ? (
                <ul className="mt-2 list-disc pl-5 text-sm text-red-900">
                  {person.blockers.map((blocker) => (
                    <li key={`${blocker.code}-${blocker.source_id ?? blocker.message}`}>{blocker.message}</li>
                  ))}
                </ul>
              ) : null}
              <ol className="mt-3 grid gap-1 text-sm">
                {person.lines.map((line) => (
                  <li key={`${line.section}-${line.source_id}`}>
                    {line.line_number}. {line.item_label} · {line.service_date}
                    {line.section === "labour" ? ` · ${Number(line.qty_hours).toFixed(2)} h` : ""}
                    {line.section === "pickup" ? " · 1" : ""}
                    {line.section === "reimbursement" ? ` · ${money(line.amount)}` : ""}
                  </li>
                ))}
              </ol>
              <Button className="mt-3" tone="quiet" onClick={() => void copy(person.person_id, readyLinesTsv(person.lines))}>
                {copied === person.person_id ? "Copied" : "Copy lines"}
              </Button>
            </Card>
          ))}
          <Link to="/admin/payroll/rates" className="font-semibold text-[var(--accent)]">
            Pay rates
          </Link>
        </div>
      ) : null}
    </Screen>
  );
}
