import { describe, expect, it } from "vitest";
import {
  formatPlanDay,
  isServiceDay,
  nextServiceShifts,
  outstandingVisits,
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