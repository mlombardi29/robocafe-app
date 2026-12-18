import { describe, expect, it } from "vitest";
import { torontoNow } from "./dates";
import { visitStatus } from "./due";
import {
  acceptedServiceDate,
  formatPlanDay,
  formatServiceDayLabel,
  isServiceDay,
  listedOnServiceDay,
  nextServiceShifts,
  outstandingVisits,
  selectedServiceDate,
  serviceDayChoices,
  upcomingServiceDays,
  weekdayOf,
  type PlanSite,
  type TodaySiteState,
} from "./homePlan";

const sinai: PlanSite = { id: "sinai", shortName: "Sinai", name: "Mount Sinai Hospital", cadence: "daily", active: true };
const uoft: PlanSite = { id: "uoft", shortName: "UofT", name: "UofT Sidney Smith", cadence: "mwf", active: true };
const rbc: PlanSite = { id: "rbc", shortName: "RBC", name: "RBC", cadence: "show_days", active: true };

function state(partial: Partial<TodaySiteState> & Pick<TodaySiteState, "siteId">): TodaySiteState {
  return { due: false, completed: false, inProgress: false, paused: false, label: "Due today", ...partial };
}

describe("home plan", () => {
  it("treats daily, Mon/Wed/Fri, and scheduled shows as service days", () => {
    expect(isServiceDay("daily", 2, false)).toBe(true);
    expect(isServiceDay("mwf", 1, false)).toBe(true);
    expect(isServiceDay("mwf", 2, false)).toBe(false);
    expect(isServiceDay("show_days", 1, false)).toBe(false);
    expect(isServiceDay("show_days", 1, true)).toBe(true);
  });

  it("puts today's outstanding visits first, one or both", () => {
    const one = outstandingVisits([sinai, uoft], [state({ siteId: "sinai", due: true }), state({ siteId: "uoft", due: false })]);
    expect(one.map((row) => row.shortName)).toEqual(["Sinai"]);
    expect(one[0]?.action).toBe("Start visit");

    const both = outstandingVisits(
      [sinai, uoft],
      [state({ siteId: "sinai", due: true }), state({ siteId: "uoft", due: true, inProgress: true, label: "Resume this visit." })],
    );
    expect(both.map((row) => [row.shortName, row.action])).toEqual([
      ["Sinai", "Start visit"],
      ["UofT", "Continue visit"],
    ]);
  });

  it("hides a visit that is already done or not a service day", () => {
    const rows = outstandingVisits(
      [sinai, uoft],
      [state({ siteId: "sinai", due: false, completed: true }), state({ siteId: "uoft", due: false, label: "Not a service day" })],
    );
    expect(rows).toEqual([]);
  });

  it("shows the next shift when nothing is scheduled today", () => {
    const next = nextServiceShifts([uoft], "2026-11-17", []);
    expect(next.map((row) => row.date)).toEqual(["2026-11-18"]);
    expect(next[0]?.shortName).toBe("UofT");
    expect(formatPlanDay("2026-11-18")).toMatch(/Nov 18/);
  });

  it("groups both sites when the next day has two stops", () => {
    const next = nextServiceShifts([sinai, uoft], "2026-11-17", []);
    expect(next.map((row) => row.shortName)).toEqual(["Sinai", "UofT"]);
  });

  it("uses seven days as the short schedule and fourteen when showing more", () => {
    const week = upcomingServiceDays([sinai], "2026-11-16", [], 7);
    const more = upcomingServiceDays([sinai], "2026-11-16", [], 14);
    expect(week).toHaveLength(7);
    expect(more).toHaveLength(14);
    expect(more.slice(0, 7)).toEqual(week);
  });

  it("lists a show only on its scheduled day", () => {
    const rows = upcomingServiceDays([rbc], "2026-11-16", [{ siteId: "rbc", date: "2026-11-18", status: "scheduled" }], 4);
    expect(rows.map((row) => row.date)).toEqual(["2026-11-18"]);
  });

  it("lists U of T on Sun Dec 13, Tue Dec 15, and Thu Dec 17", () => {
    const uoftStt: PlanSite = { ...uoft, cadence: "sun_tue_thu" };
    expect(weekdayOf("2026-12-13")).toBe(0);
    expect(weekdayOf("2026-12-14")).toBe(1);
    expect(weekdayOf("2026-12-15")).toBe(2);
    expect(weekdayOf("2026-12-16")).toBe(3);
    expect(weekdayOf("2026-12-17")).toBe(4);
    expect(weekdayOf("2026-12-18")).toBe(5);
    expect(isServiceDay("sun_tue_thu", 0, false)).toBe(true);
    expect(isServiceDay("sun_tue_thu", 2, false)).toBe(true);
    expect(isServiceDay("sun_tue_thu", 4, false)).toBe(true);
    expect(isServiceDay("sun_tue_thu", 1, false)).toBe(false);
    expect(isServiceDay("sun_tue_thu", 3, false)).toBe(false);
    expect(isServiceDay("sun_tue_thu", 5, false)).toBe(false);
    expect(isServiceDay("sun_tue_thu", 6, false)).toBe(false);

    const week = upcomingServiceDays([sinai, uoftStt, rbc], "2026-12-13", [], 6);
    const dates = (siteId: string) => week.filter((row) => row.siteId === siteId).map((row) => row.date);
    expect(dates("uoft")).toEqual(["2026-12-13", "2026-12-15", "2026-12-17"]);
    expect(dates("sinai")).toEqual(["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]);
    expect(dates("rbc")).toEqual([]);
    expect(week.filter((row) => row.siteId === "uoft").every((row) => !row.closed)).toBe(true);
  });
});

describe("service day choice", () => {
  const sinai: PlanSite = { id: "sinai", shortName: "Sinai", name: "Mount Sinai Hospital", cadence: "daily", active: true };
  const uoft: PlanSite = { id: "uoft", shortName: "UofT", name: "UofT Sidney Smith", cadence: "sun_tue_thu", active: true };
  const rbc: PlanSite = { id: "rbc", shortName: "RBC", name: "RBC Amphitheatre", cadence: "show_days", active: true };
  const practiceUoft: PlanSite = { id: "practice-uoft", shortName: "PRACTICE UofT", name: "PRACTICE – UofT (2.2)", cadence: "sun_tue_thu", active: true };
  const holiday = [{ siteId: "uoft", startsOn: "2026-12-19", endsOn: "2027-01-10", note: "Holiday" }];
  const sites = [sinai, uoft, rbc];

  function offered(date: string, list = sites) {
    return list.filter((site) => listedOnServiceDay(site, date, [], holiday) === "visit").map((site) => site.shortName);
  }

  it("labels yesterday and today as Thu Dec 17 and Fri Dec 18", () => {
    expect(formatServiceDayLabel("2026-12-17")).toBe("Thu Dec 17");
    expect(formatServiceDayLabel("2026-12-18")).toBe("Fri Dec 18");
    expect(serviceDayChoices("2026-12-18")).toEqual({
      previous: { date: "2026-12-17", label: "Thu Dec 17" },
      current: { date: "2026-12-18", label: "Fri Dec 18" },
    });
  });

  it("defaults to Friday and offers Thursday when Imran is out after midnight", () => {
    const earlyFriday = torontoNow(new Date("2026-12-18T05:30:00.000Z"));
    expect(earlyFriday.today).toBe("2026-12-18");
    expect(earlyFriday.nowMinutes).toBe(30);

    expect(selectedServiceDate(earlyFriday.today, null)).toBe("2026-12-18");
    expect(offered("2026-12-18")).toEqual(["Sinai"]);

    const picked = selectedServiceDate(earlyFriday.today, "2026-12-17");
    expect(picked).toBe("2026-12-17");
    expect(offered(picked)).toEqual(["Sinai", "UofT"]);
    expect(listedOnServiceDay(practiceUoft, picked, [], holiday)).toBe("visit");
    expect(listedOnServiceDay(practiceUoft, "2026-12-18", [], holiday)).toBe("off");

    const status = visitStatus({
      cadence: "sun_tue_thu",
      openingTime: null,
      active: true,
      weekday: weekdayOf(picked),
      nowMinutes: earlyFriday.nowMinutes,
      showStartMinutes: null,
      showStatus: null,
      startedToday: false,
      completedDates: [],
      previousServiceDate: null,
      buildingClosed: listedOnServiceDay(uoft, picked, [], holiday) === "closed",
    });
    expect(status.due).toBe(true);
    expect(status.label).toBe("Due today");
  });

  it("does not offer U of T on a service day inside the holiday closure", () => {
    expect(listedOnServiceDay(uoft, "2026-12-20", [], holiday)).toBe("closed");
    expect(offered("2026-12-20")).toEqual(["Sinai"]);
    expect(acceptedServiceDate("2026-12-18", "2026-12-16")).toBeNull();
    expect(acceptedServiceDate("2026-12-18", "2026-12-19")).toBeNull();
    expect(acceptedServiceDate("2026-12-18", "2026-12-17")).toBe("2026-12-17");
    expect(selectedServiceDate("2026-12-18", "2026-12-16")).toBe("2026-12-18");
  });
});