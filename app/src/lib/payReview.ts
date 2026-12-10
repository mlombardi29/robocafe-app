import { torontoNow } from "./dates";
import { lineAmount, rateForDay, receiptHours } from "./pay";
import { sumMoney } from "./payPeriod";
import { FIRST_PAYROLL_WEEK, addIsoDays, defaultExportWeek, isMonday, lastFinishedMonday, type ExportLine } from "./payrollExport";

/** First Monday of the practice sample. Live filing still starts 7 Dec 2026. */
export const PRACTICE_FIRST_WEEK = "2026-11-16";

export const PRACTICE_SAMPLE_WEEKS = ["2026-11-16", "2026-11-23"] as const;

/** Sheet slot counts. Same limits as payroll_export_week. */
export const RECEIPT_LIMITS = { labour: 12, pickup: 9, reimbursement: 5 } as const;

export const MILK_RUN_PAY = 10;
export const WAREHOUSE_PAY = 12;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const SITES = [
  { name: "Sinai", label: "Mt.Sinai Servicing", display: "Mt. Sinai", order: 1 },
  { name: "UofT", label: "U of T Servicing", display: "UofT", order: 2 },
  { name: "RBC", label: "Bud Stage", display: "Bud Stage", order: 3 },
] as const;

export type ReviewPerson = {
  id: string;
  goesBy: string;
  fullName: string;
  role: string;
  active: boolean;
};

export type ReviewVisit = {
  id: string;
  personId: string;
  serviceDate: string;
  siteShort: string;
  startAt: string | null;
  endAt: string | null;
  status: string;
};

export type ReviewTrip = {
  id: string;
  personId: string;
  date: string;
  kind: "milk_run" | "warehouse_pickup";
  voided: boolean;
  rateAmount: number | null;
  milkCost: number | null;
};

export type ReviewCharge = {
  id: string;
  personId: string;
  amount: number;
  voided: boolean;
  tripId: string | null;
  createdAt: string | null;
};

export type ReviewRate = { personId: string; hourlyRate: number; effectiveOn: string };

export type PayRunStatus = {
  personId: string;
  id: string;
  status: string;
  paidOn: string | null;
  periodStart: string;
  voided?: boolean;
};

export type WeekChoice = { start: string; end: string; sample: boolean };

export type ReceiptBlocker = {
  code: string;
  message: string;
  serviceDate: string | null;
  sourceId: string | null;
};

export type ReceiptLine = {
  section: "labour" | "pickup" | "reimbursement";
  itemLabel: string;
  serviceDate: string;
  hours: number | null;
  /** Labour line pay, pickup flat, or supplies amount. Null when a labour line has no rate. */
  amount: number | null;
  rate: number | null;
  qty: number | null;
  sourceId: string;
};

export type PersonReview = {
  personId: string;
  fullName: string;
  goesBy: string;
  hourlyRate: number | null;
  ok: boolean;
  blockers: ReceiptBlocker[];
  /** Does not stop filing. A logged pickup amount that is not the sheet flat. */
  notes: string[];
  lines: ReceiptLine[];
  totals: {
    labourHours: number;
    labourPay: number | null;
    pickupPay: number;
    reimbursements: number;
    grandTotal: number | null;
  };
};

export type DayRow = {
  date: string;
  personId: string;
  tech: string;
  sites: string[];
  /** Countable labour hours. Null when the day has no finished visit. */
  hours: number | null;
  pickups: boolean;
  reimbursements: boolean;
};

export type WeekReview = {
  weekStart: string;
  weekEnd: string;
  people: PersonReview[];
  dayRows: DayRow[];
};

type Entry = {
  personId: string;
  section: "labour" | "pickup" | "reimbursement";
  itemLabel: string | null;
  serviceDate: string;
  hours: number | null;
  minutes: number | null;
  amount: number | null;
  qty: number | null;
  kiosk: string | null;
  display: string | null;
  sourceId: string;
  status: "ready" | "open_visit" | "missing_end" | "unmapped_site";
  sectionOrder: number;
  siteOrder: number;
  loggedRate: number | null;
};

/** "Mon Dec 7". The date string is a calendar day, so it does not shift across time zones. */
export function payDateLabel(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  const date = new Date(Date.UTC(year, month - 1, day));
  return `${WEEKDAYS[date.getUTCDay()]} ${MONTHS[month - 1]} ${day}`;
}

export function paidOnLabel(iso: string): string {
  const [, month, day] = iso.split("-").map(Number);
  if (!month || !day) return iso;
  return `${MONTHS[month - 1]} ${day}`;
}

/** Practice kiosks are stored as "PRACTICE Sinai". The receipt uses the live name. */
export function canonicalSite(shortName: string): string {
  return shortName.replace(/^PRACTICE\s+/, "").trim();
}

function siteRow(shortName: string) {
  const name = canonicalSite(shortName);
  return SITES.find((row) => row.name === name) ?? null;
}

export function kioskDisplayName(shortName: string): string {
  return siteRow(shortName)?.display ?? (canonicalSite(shortName) || "Kiosk");
}

/** Trip date when the charge is tied to a trip. Otherwise the Toronto calendar day it was logged. */
export function chargeServiceDate(createdAt: string | null, tripOn: string | null): string {
  if (tripOn) return tripOn;
  if (!createdAt) return "";
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "";
  return torontoNow(date).today;
}

/** Nearest minute. A missing or backwards clock is not a duration. */
export function visitMinutes(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const startMs = new Date(start).getTime();
  const endMs = new Date(end).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  return Math.round((endMs - startMs) / 60_000);
}

export function weekFinished(weekEnd: string, today: string): boolean {
  return today > weekEnd;
}

/**
 * Mondays the screen can show, newest first.
 * Live starts at 7 Dec 2026. Practice also includes the sample weeks from 16 Nov.
 * The current week is included so the days already worked are visible.
 */
export function reviewWeeks(today: string, practice: boolean): WeekChoice[] {
  const thisMonday = addIsoDays(lastFinishedMonday(today), 7);
  const earliest = practice ? PRACTICE_FIRST_WEEK : FIRST_PAYROLL_WEEK;
  const latest = thisMonday < earliest ? earliest : thisMonday;
  const weeks: WeekChoice[] = [];
  for (let start = latest; start >= earliest; start = addIsoDays(start, -7)) {
    weeks.push({
      start,
      end: addIsoDays(start, 6),
      sample: practice && (PRACTICE_SAMPLE_WEEKS as readonly string[]).includes(start),
    });
    if (weeks.length > 520) break;
  }
  return weeks;
}

/** Last finished week, or the first week the mode allows when that is still ahead. Practice opens on the sample week that has a milk run. */
export function defaultReviewWeek(today: string, practice: boolean): string {
  if (!practice) return defaultExportWeek(today);
  if (today < "2026-12-14") return "2026-11-23";
  const finished = lastFinishedMonday(today);
  return finished >= PRACTICE_FIRST_WEEK ? finished : PRACTICE_FIRST_WEEK;
}

export function weekAllowed(monday: string, practice: boolean): boolean {
  if (!isMonday(monday)) return false;
  return practice ? monday >= PRACTICE_FIRST_WEEK : monday >= FIRST_PAYROLL_WEEK;
}

export type WeekPaidKind = "empty" | "unpaid" | "partial" | "paid";

export type WeekPaidState = {
  kind: WeekPaidKind;
  /** Short label for the week list. */
  short: string;
  /** Status beside the buttons. */
  label: string;
  paidOn: string | null;
};

export function weekPaidState(personIds: string[], runs: PayRunStatus[]): WeekPaidState {
  const active = runs.filter((run) => !run.voided);
  if (personIds.length === 0) {
    return { kind: "empty", short: "", label: "Nothing to pay", paidOn: null };
  }
  const paidRuns = personIds.map((id) => active.find((run) => run.personId === id && run.status === "paid") ?? null);
  const paidCount = paidRuns.filter(Boolean).length;
  if (paidCount === 0) return { kind: "unpaid", short: "Not paid", label: "Not paid", paidOn: null };
  if (paidCount < personIds.length) {
    const label = `Paid for ${paidCount} of ${personIds.length}`;
    return { kind: "partial", short: "Part paid", label, paidOn: null };
  }
  const dates = [...new Set(paidRuns.map((run) => run?.paidOn).filter((day): day is string => Boolean(day)))].sort();
  const paidOn = dates.length === 1 ? dates[0] : null;
  const label = paidOn ? `Paid ${paidOnLabel(paidOn)}` : "Paid";
  return { kind: "paid", short: "Paid", label, paidOn };
}

/** Status line. An open week says so, unless it is already paid. */
export function payStatusText(label: string, finished: boolean, kind: WeekPaidKind): string {
  if (finished || kind === "paid") return label;
  return `${label} · not finished yet`;
}

function monthDay(iso: string): string {
  const [, month, day] = iso.split("-").map(Number);
  if (!month || !day) return iso;
  return `${MONTHS[month - 1]} ${day}`;
}

/** Short enough to fit the week menu on a phone. */
export function weekOptionLabel(week: WeekChoice, paidShort: string): string {
  const startMonth = week.start.split("-").map(Number)[1];
  const endMonth = week.end.split("-").map(Number)[1];
  const endDay = Number(week.end.split("-")[2]);
  const range = startMonth === endMonth ? `${monthDay(week.start)}–${endDay}` : `${monthDay(week.start)}–${monthDay(week.end)}`;
  const tail = [week.sample ? "Practice" : "", paidShort].filter(Boolean).join(" · ");
  return tail ? `${range} · ${tail}` : range;
}

/** People who have a visit, pickup, or supplies line in this week. */
export function payFilterOptions(people: ReviewPerson[], weekPersonIds: string[]): { id: string; name: string }[] {
  const byId = new Map(people.map((person) => [person.id, person]));
  return [...new Set(weekPersonIds)]
    .map((id) => {
      const person = byId.get(id);
      return { id, name: person?.goesBy || person?.fullName || "Person" };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** Keep the selected person when they have lines this week. Otherwise All. */
export function payFilterId(selectedId: string, optionIds: string[]): string {
  return selectedId && optionIds.includes(selectedId) ? selectedId : "";
}

export function filterReview(review: WeekReview, personId: string): WeekReview {
  if (!personId) return review;
  return {
    ...review,
    people: review.people.filter((person) => person.personId === personId),
    dayRows: review.dayRows.filter((row) => row.personId === personId),
  };
}

export type MarkPlan = {
  personId: string;
  sessionIds: string[];
  action: "pay" | "skip" | "no-rate" | "incomplete";
};

/**
 * Who Paid? should write, for the current filter.
 * Already-paid people are left out, so a second click does not write again.
 * A person with no finished visit and no pickup or supplies is skipped.
 */
export function markPaidPlan(input: {
  personIds: string[];
  people: PersonReview[];
  runs: PayRunStatus[];
}): MarkPlan[] {
  const paid = new Set(input.runs.filter((run) => !run.voided && run.status === "paid").map((run) => run.personId));
  return input.personIds.filter((id) => !paid.has(id)).map((personId) => {
    const person = input.people.find((row) => row.personId === personId);
    const sessionIds = person?.lines.filter((line) => line.section === "labour").map((line) => line.sourceId) ?? [];
    const other = person?.lines.some((line) => line.section === "pickup" || line.section === "reimbursement") ?? false;
    const unfinished = person?.blockers.find((blocker) => blocker.code === "open_visit" || blocker.code === "missing_end");
    if (unfinished) return { personId, sessionIds, action: "incomplete" as const };
    if (sessionIds.length === 0 && !other) return { personId, sessionIds, action: "skip" as const };
    if (sessionIds.length > 0 && person?.blockers.some((blocker) => blocker.code === "no_hourly_rate")) {
      return { personId, sessionIds, action: "no-rate" as const };
    }
    return { personId, sessionIds, action: "pay" as const };
  });
}

/** Draft weeks are saved, then marked. A submitted week is only marked. Paid weeks are not touched. */
export function payRunWrite(status: string | undefined): "save-and-mark" | "mark" | "skip" {
  if (status === "paid") return "skip";
  if (status === "submitted") return "mark";
  return "save-and-mark";
}

export function readyLinesForCopy(lines: ReceiptLine[], section: ReceiptLine["section"]): ExportLine[] {
  return lines
    .filter((line) => line.section === section)
    .map((line) => ({
      section: line.section,
      item_label: line.itemLabel,
      service_date: line.serviceDate,
      qty_hours: line.hours,
      amount: line.section === "reimbursement" ? line.amount : null,
      qty: line.section === "pickup" ? 1 : null,
    }));
}

function inWeek(date: string, start: string, end: string): boolean {
  return date >= start && date <= end;
}

function blockerMessage(code: string, date: string | null, count: number): string {
  const when = date ? ` on ${payDateLabel(date)}` : "";
  switch (code) {
    case "open_visit":
      return `A visit${when} is still open.`;
    case "missing_end":
      return `A visit${when} is missing a start or end time.`;
    case "unmapped_site":
      return `A kiosk${when} is not one the receipt knows.`;
    case "labour_overflow":
      return `${count} labour lines is more than ${RECEIPT_LIMITS.labour}. The sheet only has ${RECEIPT_LIMITS.labour} rows.`;
    case "pickup_overflow":
      return `${count} pickups is more than ${RECEIPT_LIMITS.pickup}. The sheet only has ${RECEIPT_LIMITS.pickup} rows.`;
    case "reimbursement_overflow":
      return `${count} reimbursements is more than ${RECEIPT_LIMITS.reimbursement}. The sheet only has ${RECEIPT_LIMITS.reimbursement} rows.`;
    case "no_hourly_rate":
      return "No hourly rate covers the visits in this week.";
    case "mixed_rates":
      return "The hourly rate changes during this week.";
    case "unpaired_supplies":
      return `Supplies${when} has no milk run that day.`;
    case "unpaired_milk":
      return `Milk run${when} has no supplies that day.`;
    default:
      return code;
  }
}

/**
 * Receipt rows for one Monday–Sunday week.
 * Same rules as payroll_export_week: two-decimal hours, line pay rounded per visit,
 * milk $10, warehouse $12, every Supplies line paired with a milk run that day.
 * Practice kiosk names are read as the live kiosk. The caller chooses practice or live rows.
 */
export function buildWeekReview(input: {
  weekStart: string;
  people: ReviewPerson[];
  visits: ReviewVisit[];
  trips: ReviewTrip[];
  charges: ReviewCharge[];
  rates: ReviewRate[];
}): WeekReview {
  const weekEnd = addIsoDays(input.weekStart, 6);
  const names = new Map(input.people.map((person) => [person.id, person]));
  const tripsById = new Map(input.trips.map((trip) => [trip.id, trip]));
  const entries: Entry[] = [];

  for (const visit of input.visits) {
    if (visit.status === "voided" || !inWeek(visit.serviceDate, input.weekStart, weekEnd)) continue;
    const site = siteRow(visit.siteShort);
    const minutes = visitMinutes(visit.startAt, visit.endAt);
    let status: Entry["status"] = "ready";
    if (visit.status !== "completed") status = "open_visit";
    else if (!site) status = "unmapped_site";
    else if (minutes == null) status = "missing_end";
    entries.push({
      personId: visit.personId,
      section: "labour",
      itemLabel: site?.label ?? null,
      serviceDate: visit.serviceDate,
      hours: status === "ready" && minutes != null ? receiptHours(minutes) : null,
      minutes: status === "ready" ? minutes : null,
      amount: null,
      qty: null,
      kiosk: visit.siteShort,
      display: kioskDisplayName(visit.siteShort),
      sourceId: visit.id,
      status,
      sectionOrder: 1,
      siteOrder: site?.order ?? 9,
      loggedRate: null,
    });
  }

  for (const trip of input.trips) {
    if (trip.voided || !inWeek(trip.date, input.weekStart, weekEnd)) continue;
    if (trip.kind !== "milk_run" && trip.kind !== "warehouse_pickup") continue;
    const milk = trip.kind === "milk_run";
    entries.push({
      personId: trip.personId,
      section: "pickup",
      itemLabel: milk ? "Milk Run" : "Warehouse Pick Up",
      serviceDate: trip.date,
      hours: null,
      minutes: null,
      amount: null,
      qty: 1,
      kiosk: null,
      display: null,
      sourceId: trip.id,
      status: "ready",
      sectionOrder: 2,
      siteOrder: milk ? 1 : 2,
      loggedRate: trip.rateAmount,
    });
  }

  const linkedCharge = new Set(
    input.charges.filter((charge) => !charge.voided && charge.amount > 0 && charge.tripId).map((charge) => charge.tripId as string),
  );

  for (const charge of input.charges) {
    if (charge.voided || !(charge.amount > 0)) continue;
    const trip = charge.tripId ? tripsById.get(charge.tripId) : undefined;
    if (trip?.voided) continue;
    const date = chargeServiceDate(charge.createdAt, trip?.date ?? null);
    if (!inWeek(date, input.weekStart, weekEnd)) continue;
    entries.push({
      personId: charge.personId,
      section: "reimbursement",
      itemLabel: "Supplies",
      serviceDate: date,
      hours: null,
      minutes: null,
      amount: Math.round(charge.amount * 100 + 1e-8) / 100,
      qty: null,
      kiosk: null,
      display: null,
      sourceId: charge.id,
      status: "ready",
      sectionOrder: 3,
      siteOrder: 1,
      loggedRate: null,
    });
  }

  for (const trip of input.trips) {
    if (trip.voided || trip.kind !== "milk_run" || !(trip.milkCost != null && trip.milkCost > 0)) continue;
    if (!inWeek(trip.date, input.weekStart, weekEnd)) continue;
    if (linkedCharge.has(trip.id)) continue;
    entries.push({
      personId: trip.personId,
      section: "reimbursement",
      itemLabel: "Supplies",
      serviceDate: trip.date,
      hours: null,
      minutes: null,
      amount: Math.round(trip.milkCost * 100 + 1e-8) / 100,
      qty: null,
      kiosk: null,
      display: null,
      sourceId: trip.id,
      status: "ready",
      sectionOrder: 3,
      siteOrder: 2,
      loggedRate: null,
    });
  }

  const personIds = [...new Set(entries.map((entry) => entry.personId))];
  const people: PersonReview[] = personIds.map((personId) => {
    const own = entries.filter((entry) => entry.personId === personId);
    const ready = own.filter((entry) => entry.status === "ready");
    const labourDays = [...new Set(ready.filter((entry) => entry.section === "labour").map((entry) => entry.serviceDate))].sort();
    const rates = input.rates
      .filter((rate) => rate.personId === personId)
      .map((rate) => ({ effectiveOn: rate.effectiveOn, hourlyRate: rate.hourlyRate }));
    const dayRate = new Map(labourDays.map((day) => [day, rateForDay(rates, day)]));
    const distinctRates = [...new Set([...dayRate.values()].filter((rate): rate is number => rate != null))];
    const dayMissing = [...dayRate.values()].some((rate) => rate == null);
    const fallback = rateForDay(
      rates.filter((rate) => rate.effectiveOn <= weekEnd),
      weekEnd,
    );
    const firstLabourRate = labourDays.length ? dayRate.get(labourDays[0]) ?? null : null;
    const hourlyRate = labourDays.length ? firstLabourRate : fallback;

    const lines: ReceiptLine[] = ready
      .slice()
      .sort((a, b) => a.sectionOrder - b.sectionOrder || a.serviceDate.localeCompare(b.serviceDate) || a.siteOrder - b.siteOrder || a.sourceId.localeCompare(b.sourceId))
      .map((entry) => {
        const rate = entry.section === "labour" ? dayRate.get(entry.serviceDate) ?? null : null;
        const flat = entry.itemLabel === "Milk Run" ? MILK_RUN_PAY : entry.itemLabel === "Warehouse Pick Up" ? WAREHOUSE_PAY : null;
        let amount = entry.amount;
        if (entry.section === "labour" && entry.minutes != null && rate != null) {
          amount = lineAmount(entry.minutes, rate);
        }
        if (entry.section === "pickup") amount = flat;
        return {
          section: entry.section,
          itemLabel: entry.itemLabel ?? "",
          serviceDate: entry.serviceDate,
          hours: entry.hours,
          amount,
          rate,
          qty: entry.qty,
          sourceId: entry.sourceId,
        };
      });

    const labourLines = lines.filter((line) => line.section === "labour");
    const labourHours = sumMoney(labourLines.map((line) => line.hours));
    const labourPay = labourLines.some((line) => line.amount == null) ? null : sumMoney(labourLines.map((line) => line.amount));
    const pickupPay = sumMoney(lines.filter((line) => line.section === "pickup").map((line) => line.amount));
    const reimbursements = sumMoney(lines.filter((line) => line.section === "reimbursement").map((line) => line.amount));
    const rateBlocked = labourHours > 0 && (distinctRates.length > 1 || dayMissing || hourlyRate == null);
    const shownRate = distinctRates.length > 1 || dayMissing ? null : hourlyRate;
    const labourTotal = labourHours === 0 ? 0 : rateBlocked ? null : labourPay;
    const grandTotal = rateBlocked ? null : sumMoney([labourTotal, pickupPay, reimbursements]);

    const blockers: ReceiptBlocker[] = [];
    for (const entry of own.filter((row) => row.status !== "ready")) {
      blockers.push({
        code: entry.status,
        message: blockerMessage(entry.status, entry.serviceDate, 0),
        serviceDate: entry.serviceDate,
        sourceId: entry.sourceId,
      });
    }
    const labourCount = labourLines.length;
    const pickupCount = lines.filter((line) => line.section === "pickup").length;
    const supplyCount = lines.filter((line) => line.section === "reimbursement").length;
    if (labourCount > RECEIPT_LIMITS.labour) {
      blockers.push({ code: "labour_overflow", message: blockerMessage("labour_overflow", null, labourCount), serviceDate: null, sourceId: null });
    }
    if (pickupCount > RECEIPT_LIMITS.pickup) {
      blockers.push({ code: "pickup_overflow", message: blockerMessage("pickup_overflow", null, pickupCount), serviceDate: null, sourceId: null });
    }
    if (supplyCount > RECEIPT_LIMITS.reimbursement) {
      blockers.push({ code: "reimbursement_overflow", message: blockerMessage("reimbursement_overflow", null, supplyCount), serviceDate: null, sourceId: null });
    }
    if (labourHours > 0 && (dayMissing || distinctRates.length === 0)) {
      blockers.push({ code: "no_hourly_rate", message: blockerMessage("no_hourly_rate", null, 0), serviceDate: null, sourceId: null });
    }
    if (distinctRates.length > 1) {
      blockers.push({ code: "mixed_rates", message: blockerMessage("mixed_rates", null, 0), serviceDate: null, sourceId: null });
    }
    const milkDates = new Set(lines.filter((line) => line.itemLabel === "Milk Run").map((line) => line.serviceDate));
    const supplyDates = new Set(lines.filter((line) => line.section === "reimbursement").map((line) => line.serviceDate));
    for (const line of lines.filter((row) => row.section === "reimbursement")) {
      if (!milkDates.has(line.serviceDate)) {
        blockers.push({
          code: "unpaired_supplies",
          message: blockerMessage("unpaired_supplies", line.serviceDate, 0),
          serviceDate: line.serviceDate,
          sourceId: line.sourceId,
        });
      }
    }
    for (const line of lines.filter((row) => row.itemLabel === "Milk Run")) {
      if (!supplyDates.has(line.serviceDate)) {
        blockers.push({
          code: "unpaired_milk",
          message: blockerMessage("unpaired_milk", line.serviceDate, 0),
          serviceDate: line.serviceDate,
          sourceId: line.sourceId,
        });
      }
    }

    const notes: string[] = [];
    if (ready.some((entry) => entry.section === "pickup" && entry.itemLabel != null && entry.loggedRate !== (entry.itemLabel === "Milk Run" ? MILK_RUN_PAY : WAREHOUSE_PAY))) {
      notes.push("A pickup was logged at a different amount. The sheet uses $10 for a milk run and $12 for a warehouse pickup.");
    }

    const person = names.get(personId);
    return {
      personId,
      fullName: person?.fullName || person?.goesBy || "Person",
      goesBy: person?.goesBy || person?.fullName || "Person",
      hourlyRate: shownRate,
      ok: blockers.length === 0,
      blockers,
      notes,
      lines,
      totals: { labourHours, labourPay: labourTotal, pickupPay, reimbursements, grandTotal },
    };
  });

  people.sort((a, b) => a.fullName.localeCompare(b.fullName) || a.personId.localeCompare(b.personId));

  const dayKeys = new Map<string, DayRow>();
  for (const entry of entries) {
    const key = `${entry.serviceDate}:${entry.personId}`;
    const person = names.get(entry.personId);
    const tech = person?.goesBy || person?.fullName || "Person";
    let row = dayKeys.get(key);
    if (!row) {
      row = { date: entry.serviceDate, personId: entry.personId, tech, sites: [], hours: null, pickups: false, reimbursements: false };
      dayKeys.set(key, row);
    }
    if (entry.section === "labour" && entry.display && !row.sites.includes(entry.display)) row.sites.push(entry.display);
    if (entry.section === "pickup") row.pickups = true;
    if (entry.section === "reimbursement") row.reimbursements = true;
  }
  for (const row of dayKeys.values()) {
    const hours = entries
      .filter((entry) => entry.personId === row.personId && entry.serviceDate === row.date && entry.section === "labour" && entry.status === "ready" && entry.hours != null)
      .map((entry) => entry.hours);
    row.hours = hours.length ? sumMoney(hours) : null;
    row.sites.sort((a, b) => siteOrder(a) - siteOrder(b) || a.localeCompare(b));
  }
  const dayRows = [...dayKeys.values()].sort((a, b) => a.date.localeCompare(b.date) || a.tech.localeCompare(b.tech) || a.personId.localeCompare(b.personId));

  return { weekStart: input.weekStart, weekEnd, people, dayRows };
}

function siteOrder(display: string): number {
  return SITES.find((row) => row.display === display)?.order ?? 9;
}
