import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../auth";
import { inPractice } from "../lib/access";
import { torontoNow } from "../lib/dates";
import {
  buildWeekReview,
  defaultReviewWeek,
  filterReview,
  markPaidPlan,
  payFilterId,
  payFilterOptions,
  payRunWrite,
  reviewWeeks,
  undoPaidConfirm,
  undoTargets,
  weekAllowed,
  weekFinished,
  payDateLabel,
  payStatusText,
  weekOptionLabel,
  weekPaidState,
  type PayRunStatus,
  type ReviewCharge,
  type ReviewPerson,
  type ReviewRate,
  type ReviewTrip,
  type ReviewVisit,
  type WeekPaidState,
  type WeekReview,
} from "../lib/payReview";
import { NOT_TURNED_ON, turnedOff } from "../lib/rpcError";
import { supabase } from "../lib/supabase";
import { BackLink, Button, ErrorText, Field, Screen, Title, inputClass } from "../ui";

type WeekOption = { start: string; label: string };

export function PayrollPage() {
  const { profile } = useAuth();
  const practice = profile ? inPractice(profile.role, profile.mode) : false;
  const today = torontoNow().today;
  const queryClient = useQueryClient();
  const weeks = useMemo(() => reviewWeeks(today, practice), [today, practice]);
  const spanFrom = weeks[weeks.length - 1]?.start ?? today;
  const spanTo = weeks[0]?.end ?? today;
  const [weekStart, setWeekStart] = useState(() => defaultReviewWeek(today, practice));
  const [personId, setPersonId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "mark" | "undo">("");
  const writing = useRef(false);

  useEffect(() => {
    if (!weekAllowed(weekStart, practice)) setWeekStart(defaultReviewWeek(today, practice));
  }, [practice, today, weekStart]);

  const peopleQuery = useQuery({
    queryKey: ["pay-review-people"],
    queryFn: async () => {
      const { data, error: queryError } = await supabase.from("people").select("id, goes_by, full_name, role, active").order("goes_by");
      if (queryError) throw new Error(queryError.message);
      return (data ?? []) as { id: string; goes_by: string; full_name: string | null; role: string; active: boolean }[];
    },
  });
  const visitsQuery = useQuery({
    queryKey: ["pay-review-visits", practice, spanFrom, spanTo],
    queryFn: async () => {
      const { data, error: queryError } = await supabase
        .from("service_sessions")
        .select("id, person_id, service_date, start_at, end_at, status, sites(short_name)")
        .eq("is_sandbox", practice)
        .neq("status", "voided")
        .gte("service_date", spanFrom)
        .lte("service_date", spanTo);
      if (queryError) throw new Error(queryError.message);
      return data ?? [];
    },
  });
  const tripsQuery = useQuery({
    queryKey: ["pay-review-trips", practice],
    queryFn: async () => {
      const { data, error: queryError } = await supabase
        .from("trip_logs")
        .select("id, person_id, trip_on, kind, rate_amount, milk_cost, voided")
        .eq("is_sandbox", practice);
      if (queryError) throw new Error(queryError.message);
      return data ?? [];
    },
  });
  const chargesQuery = useQuery({
    queryKey: ["pay-review-charges", practice],
    queryFn: async () => {
      const { data, error: queryError } = await supabase
        .from("charges")
        .select("id, person_id, amount, voided, trip_log_id, created_at")
        .eq("is_sandbox", practice)
        .eq("voided", false);
      if (queryError) throw new Error(queryError.message);
      return data ?? [];
    },
  });
  const ratesQuery = useQuery({
    queryKey: ["pay-review-rates", practice],
    queryFn: async () => {
      const { data, error: queryError } = await supabase
        .from("pay_rates")
        .select("person_id, hourly_rate, effective_on")
        .eq("is_sandbox", practice);
      if (queryError) throw new Error(queryError.message);
      return data ?? [];
    },
  });
  const paymentsQuery = useQuery({
    queryKey: ["pay-review-payments", practice, spanFrom, spanTo],
    queryFn: async () => {
      const { data, error: queryError } = await supabase
        .from("payments")
        .select("id, person_id, status, paid_on, period_start, voided")
        .eq("is_sandbox", practice)
        .gte("period_start", spanFrom)
        .lte("period_start", spanTo);
      if (queryError) throw new Error(queryError.message);
      return data ?? [];
    },
  });

  const people = useMemo<ReviewPerson[]>(
    () =>
      (peopleQuery.data ?? []).map((person) => ({
        id: person.id,
        goesBy: person.goes_by,
        fullName: person.full_name?.trim() || person.goes_by,
        role: person.role,
        active: person.active,
      })),
    [peopleQuery.data],
  );
  const visits = useMemo<ReviewVisit[]>(
    () =>
      (visitsQuery.data ?? []).map((row) => ({
        id: row.id as string,
        personId: row.person_id as string,
        serviceDate: row.service_date as string,
        siteShort: siteShort(row.sites as { short_name: string } | { short_name: string }[] | null),
        startAt: (row.start_at as string | null) ?? null,
        endAt: (row.end_at as string | null) ?? null,
        status: row.status as string,
      })),
    [visitsQuery.data],
  );
  const trips = useMemo<ReviewTrip[]>(
    () =>
      (tripsQuery.data ?? []).map((row) => ({
        id: row.id as string,
        personId: row.person_id as string,
        date: row.trip_on as string,
        kind: row.kind as ReviewTrip["kind"],
        voided: Boolean(row.voided),
        rateAmount: row.rate_amount == null ? null : Number(row.rate_amount),
        milkCost: row.milk_cost == null ? null : Number(row.milk_cost),
      })),
    [tripsQuery.data],
  );
  const charges = useMemo<ReviewCharge[]>(
    () =>
      (chargesQuery.data ?? []).map((row) => ({
        id: row.id as string,
        personId: row.person_id as string,
        amount: Number(row.amount),
        voided: Boolean(row.voided),
        tripId: (row.trip_log_id as string | null) ?? null,
        createdAt: (row.created_at as string | null) ?? null,
      })),
    [chargesQuery.data],
  );
  const rates = useMemo<ReviewRate[]>(
    () =>
      (ratesQuery.data ?? []).map((row) => ({
        personId: row.person_id as string,
        hourlyRate: Number(row.hourly_rate),
        effectiveOn: row.effective_on as string,
      })),
    [ratesQuery.data],
  );
  const payments = useMemo<PayRunStatus[]>(
    () =>
      (paymentsQuery.data ?? []).map((row) => ({
        id: row.id as string,
        personId: row.person_id as string,
        status: row.status as string,
        paidOn: (row.paid_on as string | null) ?? null,
        periodStart: row.period_start as string,
        voided: Boolean(row.voided),
      })),
    [paymentsQuery.data],
  );

  const reviews = useMemo(() => {
    const map = new Map<string, WeekReview>();
    for (const week of weeks) {
      map.set(week.start, buildWeekReview({ weekStart: week.start, people, visits, trips, charges, rates }));
    }
    return map;
  }, [weeks, people, visits, trips, charges, rates]);

  const selected = reviews.get(weekStart) ?? buildWeekReview({ weekStart, people, visits, trips, charges, rates });
  const options = payFilterOptions(people, selected.people.map((person) => person.personId));
  const filterId = payFilterId(personId, options.map((option) => option.id));
  useEffect(() => {
    if (filterId !== personId) setPersonId("");
  }, [filterId, personId]);
  const shown = filterReview(selected, filterId);
  const runs = payments.filter((run) => run.periodStart === weekStart);
  const paid = weekPaidState(shown.people.map((person) => person.personId), runs);
  const finished = weekFinished(selected.weekEnd, today);
  const plan = markPaidPlan({
    personIds: shown.people.map((person) => person.personId),
    people: shown.people,
    runs,
  });
  const canMark = finished && plan.some((row) => row.action === "pay");
  const undoRows = undoTargets(shown.people.map((person) => person.personId), runs);
  const canUndo = undoRows.length > 0;
  const held = plan.find((row) => row.action === "incomplete" || row.action === "no-rate");
  const heldPerson = shown.people.find((person) => person.personId === held?.personId);
  const heldMessage = held && heldPerson
    ? `${heldPerson.goesBy}: ${held.action === "no-rate" ? "No hourly rate covers the visits in this week." : heldPerson.blockers.find((blocker) => blocker.code === "open_visit" || blocker.code === "missing_end")?.message ?? "A visit is not finished."}`
    : "";
  const loadError = [peopleQuery, visitsQuery, tripsQuery, chargesQuery, ratesQuery, paymentsQuery]
    .map((query) => (query.error instanceof Error ? query.error.message : ""))
    .find(Boolean) ?? "";
  const loading = [peopleQuery, visitsQuery, tripsQuery, chargesQuery, ratesQuery, paymentsQuery].some((query) => query.isLoading && query.data == null);

  async function markPaid() {
    if (writing.current || !canMark) return;
    const payable = plan.filter((row) => row.action === "pay");
    if (payable.length === 0) return;
    writing.current = true;
    setBusy("mark");
    setError("");
    const paidOn = torontoNow().today;
    let failed = "";
    try {
      for (const item of payable) {
        const own = runs.filter((row) => row.personId === item.personId && !row.voided);
        const run = own.find((row) => row.status === "paid") ?? own.find((row) => row.status === "submitted") ?? own[0];
        const write = payRunWrite(run?.status);
        if (write === "skip") continue;
        let id = run?.id;
        if (write === "save-and-mark") {
          const { data, error: rpcError } = await supabase.rpc("save_pay_run", {
            p_person: item.personId,
            p_start: selected.weekStart,
            p_end: selected.weekEnd,
            p_sessions: item.sessionIds,
            p_key: crypto.randomUUID(),
          });
          if (rpcError) {
            failed = turnedOff(rpcError, "save_pay_run") ? NOT_TURNED_ON : rpcError.message;
            break;
          }
          id = paymentId(data) ?? id;
        }
        if (!id) {
          failed = "Could not find this pay.";
          break;
        }
        const { error: markError } = await supabase.rpc("mark_pay_run", { p_id: id, p_status: "paid", p_paid_on: paidOn });
        if (markError) {
          failed = turnedOff(markError, "mark_pay_run") ? NOT_TURNED_ON : markError.message;
          break;
        }
      }
    } finally {
      writing.current = false;
      setBusy("");
    }
    setError(failed);
    await queryClient.invalidateQueries({ queryKey: ["pay-review-payments"] });
  }

  async function undoPaid() {
    if (writing.current || !canUndo) return;
    writing.current = true;
    const names = [...new Set(undoRows.map((row) => shown.people.find((person) => person.personId === row.personId)?.goesBy ?? "Someone"))].sort();
    const question = undoPaidConfirm({
      all: filterId === "",
      names,
      weekStart: selected.weekStart,
      weekEnd: selected.weekEnd,
    });
    if (!window.confirm(question)) {
      writing.current = false;
      return;
    }
    setBusy("undo");
    setError("");
    let failed = "";
    try {
      for (const row of undoRows) {
        const { error: rpcError } = await supabase.rpc("undo_pay_run", { p_id: row.paymentId });
        if (rpcError) {
          failed = turnedOff(rpcError, "undo_pay_run")
            ? "Undo isn't available until the database update is applied."
            : rpcError.message;
          break;
        }
      }
    } finally {
      writing.current = false;
      setBusy("");
    }
    setError(failed);
    await queryClient.invalidateQueries({ queryKey: ["pay-review-payments"] });
  }

  const weekOptions: WeekOption[] = weeks.map((week) => {
    const review = reviews.get(week.start);
    const state = weekPaidState(
      (review?.people ?? []).map((person) => person.personId),
      payments.filter((run) => run.periodStart === week.start),
    );
    return { start: week.start, label: weekOptionLabel(week, state.short) };
  });
  const selectedName = options.find((option) => option.id === filterId)?.name;
  const emptyLabel = selectedName ? `Nothing for ${selectedName} this week.` : "Nothing to pay this week.";

  return (
    <WeeklyPayView
      weeks={weekOptions}
      weekStart={weekStart}
      onWeek={(start) => {
        setWeekStart(start);
        setError("");
      }}
      options={options}
      personId={filterId}
      onPerson={(id) => {
        setPersonId(id);
        setError("");
      }}
      review={shown}
      paid={paid}
      statusLabel={selectedName ? `${selectedName} · ${paid.label}` : paid.label}
      finished={finished}
      loading={loading}
      error={error || loadError}
      busy={busy}
      canMark={canMark}
      onMarkPaid={() => void markPaid()}
      canUndo={canUndo}
      onUndo={() => void undoPaid()}
      emptyLabel={emptyLabel}
      notice={heldMessage}
    />
  );
}

function paymentId(data: unknown): string | undefined {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object" || !("id" in row)) return undefined;
  const id = (row as { id?: unknown }).id;
  return typeof id === "string" ? id : undefined;
}

function siteShort(value: { short_name: string } | { short_name: string }[] | null): string {
  const row = Array.isArray(value) ? value[0] : value;
  return row?.short_name ?? "";
}

export function WeeklyPayView({
  weeks,
  weekStart,
  onWeek,
  options,
  personId,
  onPerson,
  review,
  paid,
  statusLabel,
  finished,
  loading,
  error,
  busy,
  canMark,
  onMarkPaid,
  canUndo,
  onUndo,
  emptyLabel,
  notice = "",
}: {
  weeks: WeekOption[];
  weekStart: string;
  onWeek: (start: string) => void;
  options: { id: string; name: string }[];
  personId: string;
  onPerson: (id: string) => void;
  review: WeekReview;
  paid: WeekPaidState;
  statusLabel: string;
  finished: boolean;
  loading: boolean;
  error: string;
  busy: "" | "mark" | "undo";
  canMark: boolean;
  onMarkPaid: () => void;
  canUndo: boolean;
  onUndo: () => void;
  emptyLabel: string;
  notice?: string;
}) {
  return (
    <Screen>
      <BackLink to="/admin">Admin</BackLink>
      <Title>Weekly pay review</Title>
      <Field label="Week starting Monday">
        <select className={inputClass} value={weekStart} aria-describedby="pay-week-status" onChange={(event) => onWeek(event.target.value)}>
          {weeks.map((week) => (
            <option key={week.start} value={week.start}>{week.label}</option>
          ))}
        </select>
      </Field>
      <div className="-mt-2 mb-4 flex flex-wrap items-center justify-center gap-3">
        <p id="pay-week-status" className={`text-center text-base font-semibold ${paid.kind === "paid" ? "text-green-800" : "text-stone-700"}`}>
          {loading ? "Loading this week…" : payStatusText(statusLabel, finished, paid.kind)}
        </p>
        {canUndo ? (
          <Button tone="quiet" disabled={busy !== ""} onClick={onUndo}>
            {busy === "undo" ? "Undoing…" : "Undo"}
          </Button>
        ) : null}
      </div>
      {canMark ? (
        <Button className="mb-4 w-full" disabled={busy !== ""} onClick={onMarkPaid}>
          {busy === "mark" ? "Saving…" : "Mark paid"}
        </Button>
      ) : null}
      {notice ? <p className="mb-4 text-sm font-medium text-red-800">{notice}</p> : null}
      <Field label="Show pay for">
        <select className={inputClass} value={personId} onChange={(event) => onPerson(event.target.value)}>
          <option value="">All</option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>{option.name}</option>
          ))}
        </select>
      </Field>
      {loading || (error && review.dayRows.length === 0) ? null : review.dayRows.length === 0 ? (
        <p className="text-stone-600">{emptyLabel}</p>
      ) : (
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full border-separate border-spacing-0 text-left text-sm">
            <caption className="sr-only">Pay for the selected week</caption>
            <thead>
              <tr className="text-stone-600">
                <th scope="col" className="px-2 py-2 font-semibold">Date</th>
                <th scope="col" className="px-2 py-2 font-semibold">Tech</th>
                <th scope="col" className="px-2 py-2 font-semibold">Sites</th>
                <th scope="col" className="px-2 py-2 text-right font-semibold">Hours</th>
                <th scope="col" className="px-2 py-2 text-center font-semibold">Pickup</th>
                <th scope="col" className="px-2 py-2 text-center font-semibold">Supplies</th>
              </tr>
            </thead>
            <tbody>
              {review.dayRows.map((row) => (
                <tr key={`${row.date}-${row.personId}`} className="align-top">
                  <th scope="row" className="border-t border-stone-200 px-2 py-3 font-semibold">{payDateLabel(row.date)}</th>
                  <td className="border-t border-stone-200 px-2 py-3">{row.tech}</td>
                  <td className="border-t border-stone-200 px-2 py-3">
                    {row.sites.length === 0 ? "—" : row.sites.map((site) => <span key={site} className="block">{site}</span>)}
                  </td>
                  <td className="border-t border-stone-200 px-2 py-3 text-right tabular-nums">{row.hours == null ? "—" : row.hours.toFixed(2)}</td>
                  <td className="border-t border-stone-200 px-2 py-3 text-center"><YesNo yes={row.pickups} /></td>
                  <td className="border-t border-stone-200 px-2 py-3 text-center"><YesNo yes={row.reimbursements} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}

function YesNo({ yes }: { yes: boolean }) {
  return (
    <span className={`inline-flex min-h-6 min-w-6 items-center justify-center font-semibold ${yes ? "text-green-800" : "text-stone-400"}`} aria-label={yes ? "Yes" : "No"}>
      <svg viewBox="0 0 20 20" className="h-5 w-5" aria-hidden="true">
        {yes ? (
          <path fill="currentColor" d="M7.6 13.2 4.4 10l-1.2 1.2 4.4 4.4L17 6.2 15.8 5z" />
        ) : (
          <path fill="currentColor" d="m6.1 4.7-1.4 1.4L8.6 10l-3.9 3.9 1.4 1.4L10 11.4l3.9 3.9 1.4-1.4L11.4 10l3.9-3.9-1.4-1.4L10 8.6z" />
        )}
      </svg>
    </span>
  );
}
