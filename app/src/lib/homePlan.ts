import { closureFor, type ClosureSpan } from "./closures";
import { addDays, isWeekdayService, type SiteCadence } from "./due";

export type Cadence = SiteCadence;

export type PlanSite = {
  id: string;
  shortName: string;
  name: string;
  cadence: Cadence;
  active: boolean;
};

export type TodaySiteState = {
  siteId: string;
  due: boolean;
  completed: boolean;
  inProgress: boolean;
  paused: boolean;
  label: string;
};

export type OutstandingVisit = {
  siteId: string;
  shortName: string;
  name: string;
  action: "Start visit" | "Continue visit";
  detail: string;
};

export type ScheduledStop = {
  date: string;
  siteId: string;
  shortName: string;
  name: string;
  closed: boolean;
  note: string | null;
};

export type ShowDay = { siteId: string; date: string; status: string | null };

/** Weekday of a calendar date. Noon UTC avoids a DST shift changing the day. */
export function weekdayOf(isoDate: string): number {
  return new Date(`${isoDate}T12:00:00Z`).getUTCDay();
}

export function showScheduledOn(shows: ShowDay[], siteId: string, date: string): boolean {
  return shows.some((row) => row.siteId === siteId && row.date === date && row.status === "scheduled");
}

/** Daily is every day. mwf is Mon/Wed/Fri. sun_tue_thu is Sun/Tue/Thu. A show site is due only on a scheduled show. */
export function isServiceDay(cadence: Cadence, weekday: number, showScheduled: boolean): boolean {
  if (cadence === "show_days") return showScheduled;
  return isWeekdayService(cadence, weekday);
}

export function outstandingVisits(sites: PlanSite[], states: TodaySiteState[]): OutstandingVisit[] {
  return sites.flatMap((site) => {
    if (!site.active) return [];
    const state = states.find((row) => row.siteId === site.id);
    if (!state?.due || state.completed) return [];
    return [
      {
        siteId: site.id,
        shortName: site.shortName,
        name: site.name,
        action: state.inProgress || state.paused ? "Continue visit" : "Start visit",
        detail: state.label,
      },
    ];
  });
}

/** The next calendar day, after today, that still has a service stop. */
export function nextServiceShifts(
  sites: PlanSite[],
  today: string,
  shows: ShowDay[],
  horizon = 21,
  closures: ClosureSpan[] = [],
): ScheduledStop[] {
  const active = sites.filter((site) => site.active);
  for (let offset = 1; offset <= horizon; offset += 1) {
    const date = addDays(today, offset);
    const stops = stopsOn(active, date, shows, closures).filter((stop) => !stop.closed);
    if (stops.length > 0) return stops;
  }
  return [];
}

/** Service stops from `from` inclusive, for `days` calendar days. Closed days stay visible. */
export function upcomingServiceDays(
  sites: PlanSite[],
  from: string,
  shows: ShowDay[],
  days = 14,
  closures: ClosureSpan[] = [],
): ScheduledStop[] {
  const active = sites.filter((site) => site.active);
  const rows: ScheduledStop[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    rows.push(...stopsOn(active, addDays(from, offset), shows, closures));
  }
  return rows;
}

function stopsOn(sites: PlanSite[], date: string, shows: ShowDay[], closures: ClosureSpan[]): ScheduledStop[] {
  const weekday = weekdayOf(date);
  return sites
    .filter((site) => isServiceDay(site.cadence, weekday, showScheduledOn(shows, site.id, date)))
    .map((site) => {
      const closed = closureFor(closures, site.id, date);
      return {
        date,
        siteId: site.id,
        shortName: site.shortName,
        name: site.name,
        closed: Boolean(closed),
        note: closed?.note ?? null,
      };
    });
}

export function formatPlanDay(isoDate: string): string {
  const date = new Date(`${isoDate}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export type ServiceDayChoice = { date: string; label: string };

/** "Thu Dec 17". Short weekday, short month, day of month, no comma. */
export function formatServiceDayLabel(isoDate: string): string {
  const date = new Date(`${isoDate}T12:00:00Z`);
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(date);
  return `${format({ weekday: "short" })} ${format({ month: "short" })} ${format({ day: "numeric" })}`;
}

/** The only service days a tech can work: yesterday and today, Toronto calendar dates. */
export function serviceDayChoices(today: string): { previous: ServiceDayChoice; current: ServiceDayChoice } {
  const previous = addDays(today, -1);
  return {
    previous: { date: previous, label: formatServiceDayLabel(previous) },
    current: { date: today, label: formatServiceDayLabel(today) },
  };
}

/** Yesterday or today. Anything else, including a blank, is rejected. */
export function acceptedServiceDate(today: string, requested: string | null | undefined): string | null {
  if (!requested) return null;
  const choices = serviceDayChoices(today);
  if (requested === choices.previous.date || requested === choices.current.date) return requested;
  return null;
}

/** Default is today. A picked date sticks only while it is still yesterday or today. */
export function selectedServiceDate(today: string, picked: string | null): string {
  return acceptedServiceDate(today, picked) ?? today;
}

/**
 * How a site appears on one service day. Live and practice use the same rule.
 * A closure hides the start button. A day off the cadence is omitted.
 */
export function listedOnServiceDay(
  site: PlanSite,
  date: string,
  shows: ShowDay[],
  closures: ClosureSpan[],
): "visit" | "closed" | "off" {
  if (closureFor(closures, site.id, date)) return "closed";
  if (!site.active) return "off";
  if (isServiceDay(site.cadence, weekdayOf(date), showScheduledOn(shows, site.id, date))) return "visit";
  return "off";
}
