import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth";
import { inPractice } from "../lib/access";
import { formatVisitDay } from "../lib/correctionGlance";
import { torontoNow } from "../lib/dates";
import { amountForWorkedShift, money } from "../lib/pay";
import { supabase } from "../lib/supabase";
import { durationLabel, durationMinutes } from "../lib/timeRange";
import { buildPayPeriod, currentPayPeriod, pastPayPeriods, type PayPeriodDetail, type PayWindow, type PeriodTrip } from "../lib/payPeriod";
import { tripKindLabel, tripSitesLabel } from "../lib/trips";
import { LogTripCard } from "./LogTrip";
import { ChargesPage } from "./Charges";
import { Card, ErrorText, Screen, Title } from "../ui";

type TechCharge = {
  id: string;
  amount: number | null;
  note: string | null;
  created_at: string | null;
  voided?: boolean;
  paid?: boolean;
  trip_log_id?: string | null;
};
type TripSiteEmbed = {
  site_id: string;
  sites: { short_name: string } | { short_name: string }[] | null;
};
type TechTrip = {
  id: string;
  person_id: string;
  trip_on: string;
  kind: "warehouse_pickup" | "milk_run";
  rate_amount: number | null;
  note: string | null;
  milk_cost: number | null;
  receipt_received_at: string | null;
  voided?: boolean;
  created_at?: string;
  payment_id?: string | null;
  trip_log_sites?: TripSiteEmbed[] | null;
};

function siteName(value: TripSiteEmbed["sites"]): string {
  const row = one(value);
  return row?.short_name ?? "";
}

function asPeriodTrip(row: TechTrip): PeriodTrip {
  const sites = (row.trip_log_sites ?? []).map((link) => siteName(link.sites)).filter(Boolean);
  return {
    id: row.id,
    date: row.trip_on,
    kind: row.kind,
    sites,
    note: row.note?.trim() || "",
    amount: row.rate_amount == null ? null : Number(row.rate_amount),
    voided: Boolean(row.voided),
    milkCost: row.milk_cost == null ? null : Number(row.milk_cost),
    receiptReceived: Boolean(row.receipt_received_at),
    createdAt: row.created_at,
    personId: row.person_id,
  };
}

function sampleNote(note: string | null | undefined): boolean {
  return Boolean(note?.startsWith("SAMPLE"));
}

function one<T>(value: T | T[] | null): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

export function PayHome() {
  const [params, setParams] = useSearchParams();
  const reimbursements = params.get("tab") === "reimbursements";
  return (
    <Screen>
      {reimbursements ? (
        <>
          <button type="button" className="mb-3 text-sm font-semibold text-[var(--accent)]" onClick={() => setParams({})}>
            Your pay
          </button>
          <ChargesPage embedded />
        </>
      ) : (
        <TechPayList />
      )}
    </Screen>
  );
}

function TechPayList() {
  const { profile } = useAuth();
  const [params, setParams] = useSearchParams();
  const today = torontoNow().today;
  const current = currentPayPeriod(today);
  const requested = params.get("period");
  const selected = requested ? currentPayPeriod(requested) : current;
  const viewingCurrent = selected.from === current.from;
  const practice = profile ? inPractice(profile.role, profile.mode) : false;

  const sessions = useQuery({
    queryKey: ["my-shifts", profile?.id],
    enabled: Boolean(profile),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("service_sessions")
        .select("id, service_date, start_at, end_at, notes, site_id, sites(short_name)")
        .eq("person_id", profile!.id)
        .eq("status", "completed")
        .order("service_date", { ascending: false });
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
  const charges = useQuery({
    queryKey: ["my-charges-pay", profile?.id, practice],
    enabled: Boolean(profile),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("charges")
        .select("id, amount, note, created_at, voided, paid, is_sandbox, trip_log_id")
        .eq("person_id", profile!.id)
        .eq("is_sandbox", practice);
      if (error) return [] as TechCharge[];
      return (data ?? []) as TechCharge[];
    },
  });
  const trips = useQuery({
    queryKey: ["my-trips", profile?.id, practice],
    enabled: Boolean(profile),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("trip_logs")
        .select("id, person_id, trip_on, kind, rate_amount, note, milk_cost, receipt_received_at, voided, created_at, payment_id, trip_log_sites(site_id, sites(short_name))")
        .eq("person_id", profile!.id)
        .eq("is_sandbox", practice);
      if (error) return [] as TechTrip[];
      return (data ?? []) as TechTrip[];
    },
  });
  const rates = useQuery({
    queryKey: ["my-rates", profile?.id, practice],
    enabled: Boolean(profile),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pay_rates")
        .select("hourly_rate, effective_on, is_sandbox")
        .eq("person_id", profile!.id)
        .eq("is_sandbox", practice);
      if (error) return [] as { hourly_rate: number; effective_on: string }[];
      return (data ?? []) as { hourly_rate: number; effective_on: string }[];
    },
  });

  const workerRates = (rates.data ?? []).map((row) => ({ effectiveOn: row.effective_on, hourlyRate: Number(row.hourly_rate) }));
  const shifts = (sessions.data ?? []).map((row) => {
    const site = one(row.sites as { short_name: string } | { short_name: string }[] | null);
    const minutes = durationMinutes(row.start_at, row.end_at);
    return {
      date: row.service_date as string,
      site: site?.short_name ?? "Visit",
      minutes,
      amount: amountForWorkedShift({ workerRates, minutes, day: row.service_date as string }),
      sample: sampleNote((row as { notes?: string | null }).notes),
    };
  });
  const tripRows = (trips.data ?? []).map(asPeriodTrip);
  const tripById = new Map((trips.data ?? []).map((row) => [row.id, row]));
  const reimbursements = (charges.data ?? [])
    .filter((row) => !row.voided)
    .map((row) => {
      const trip = row.trip_log_id ? tripById.get(row.trip_log_id) : undefined;
      const held = Boolean(trip && !trip.voided && !trip.receipt_received_at);
      return {
        date: trip?.trip_on || (row.created_at ? torontoNow(new Date(row.created_at)).today : ""),
        note: row.note?.trim() || "Reimbursement",
        amount: row.amount == null ? null : Number(row.amount),
        held,
        alreadyPaid: Boolean(row.paid) && !held,
      };
    });
  const detail = buildPayPeriod({ ...selected, shifts, trips: tripRows, reimbursements });
  const past = pastPayPeriods(today, [
    ...shifts.map((row) => row.date),
    ...tripRows.map((row) => row.date),
    ...reimbursements.map((row) => row.date),
  ]);

  return (
    <>
    <LogTripCard />
    <PayPeriodDetailView
      heading={viewingCurrent ? "This period" : "Past period"}
      detail={detail}
      past={viewingCurrent ? past : []}
      onPast={(period) => setParams({ period: period.from })}
      onCurrent={viewingCurrent ? undefined : () => setParams({})}
      error={sessions.error instanceof Error ? sessions.error.message : ""}
    />
    </>
  );
}

function PaySection({
  title,
  empty,
  total,
  rows,
}: {
  title: string;
  empty: string;
  total: number;
  rows: { key: string; title: string; detail: string }[];
}) {
  return (
    <section className="mt-4 first:mt-0">
      <h3 className="text-lg font-semibold">{title}</h3>
      {rows.length === 0 ? <p className="mt-1 text-sm text-stone-600">{empty}</p> : null}
      <ul className="mt-2 grid gap-3">
        {rows.map((row) => (
          <li key={row.key}>
            <p className="font-semibold">{row.title}</p>
            {row.detail ? <p className="text-sm text-stone-600">{row.detail}</p> : null}
          </li>
        ))}
      </ul>
      <p className="mt-2 font-semibold">{title} {money(total)}</p>
    </section>
  );
}

export function PayPeriodDetailView({
  heading,
  detail,
  past,
  onPast,
  onCurrent,
  error,
}: {
  heading: string;
  detail: PayPeriodDetail;
  past: PayWindow[];
  onPast?: (period: PayWindow) => void;
  onCurrent?: () => void;
  error?: string;
}) {
  return (
    <>
      {onCurrent ? (
        <button type="button" className="mb-3 text-sm font-semibold text-[var(--accent)]" onClick={onCurrent}>
          This period
        </button>
      ) : null}
      <Title sub={`${formatVisitDay(detail.from)} – ${formatVisitDay(detail.to)}`}>Your pay</Title>
      <h2 className="mb-3 text-xl font-semibold">{heading}</h2>
      <Card>
        <PaySection
          title="Shifts"
          empty="No shifts"
          total={detail.shiftsTotal}
          rows={detail.shifts.map((shift) => ({
            key: `${shift.date}-${shift.site}-${shift.minutes}`,
            title: `${formatVisitDay(shift.date)} · ${shift.site}${shift.sample ? " · SAMPLE" : ""}`,
            detail: `${durationLabel(shift.minutes)}${shift.amount == null ? "" : ` · ${money(shift.amount)}`}`,
          }))}
        />
        <PaySection
          title="Trips"
          empty="No trips"
          total={detail.tripsTotal}
          rows={detail.trips.map((trip) => ({
            key: trip.id ?? `${trip.date}-${trip.kind}-${trip.sites.join("-")}`,
            title: `${formatVisitDay(trip.date)} · ${tripKindLabel(trip.kind)}${trip.sites.length ? ` · ${tripSitesLabel(trip.sites)}` : ""}`,
            detail: [
              trip.amount == null ? "" : money(trip.amount),
              trip.note,
              trip.kind === "milk_run" && trip.milkCost != null ? `Milk cost ${money(trip.milkCost)} is under Reimbursements` : "",
              trip.kind === "milk_run" && trip.receiptReceived === false ? "Receipt not in yet" : "",
            ].filter(Boolean).join(" · "),
          }))}
        />
        <PaySection
          title="Reimbursements"
          empty="No reimbursements"
          total={detail.reimbursementsTotal}
          rows={detail.reimbursements.map((row) => ({
            key: `${row.date}-${row.note}-${row.amount}`,
            title: row.note,
            detail: [
              formatVisitDay(row.date),
              row.amount == null ? "" : money(row.amount),
              row.held ? "Waiting for receipt" : "",
              row.alreadyPaid ? "Paid" : "",
            ].filter(Boolean).join(" · "),
          }))}
        />
        <p className="mt-4 text-xl font-semibold">Total {money(detail.total)}</p>
      </Card>
      {past.length > 0 ? (
        <section className="mt-5">
          <h2 className="mb-2 text-xl font-semibold">Past periods</h2>
          <div className="grid gap-2">
            {past.map((period) => (
              <button
                key={period.from}
                type="button"
                className="flex min-h-14 items-center justify-between rounded-2xl bg-white px-4 text-left text-base font-semibold shadow-sm ring-1 ring-black/5"
                onClick={() => onPast?.(period)}
              >
                <span>{formatVisitDay(period.from)} – {formatVisitDay(period.to)}</span>
                <span className="text-[var(--accent)]">Open</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
      <Link to="/pay?tab=reimbursements" className="mt-4 inline-block text-base font-semibold text-[var(--accent)]">Log a charge</Link>
      <ErrorText>{error}</ErrorText>
    </>
  );
}
