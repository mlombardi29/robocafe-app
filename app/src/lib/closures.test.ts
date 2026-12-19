import { describe, expect, it } from "vitest";
import { closureFor, closedVisitLabel, previousOpenDate } from "./closures";
import { visitStatus } from "./due";
import { isServiceDay, nextServiceShifts, upcomingServiceDays, weekdayOf, type PlanSite } from "./homePlan";

const uoft: PlanSite = { id: "uoft", shortName: "UofT", name: "UofT Sidney Smith", cadence: "mwf", active: true };
const holiday = [{ siteId: "uoft", startsOn: "2026-12-19", endsOn: "2027-01-10", note: "Building closed" }];

describe("site closures", () => {
  it("matches every date in the range, including the first and last day", () => {
    expect(closureFor(holiday, "uoft", "2026-12-18")).toBeNull();
    expect(closureFor(holiday, "uoft", "2026-12-19")?.note).toBe("Building closed");
    expect(closureFor(holiday, "uoft", "2027-01-10")).not.toBeNull();
    expect(closureFor(holiday, "uoft", "2027-01-11")).toBeNull();
    expect(closureFor(holiday, "sinai", "2026-12-21")).toBeNull();
  });

  it("shows the closed label with the note", () => {
    expect(closedVisitLabel("Building closed")).toBe("Building closed, no visit. Building closed");
    expect(closedVisitLabel("  ")).toBe("Building closed, no visit");
  });

  it("skips closed Mon/Wed/Fri days and does not treat them as missed", () => {
    const openDay = (date: string) =>
      !closureFor(holiday, "uoft", date) && isServiceDay("mwf", weekdayOf(date), false);
    expect(previousOpenDate("2027-01-11", openDay)).toBe("2026-12-18");
    const status = visitStatus({
      cadence: "mwf",
      openingTime: "10:00",
      active: true,
      weekday: 1,
      nowMinutes: 10 * 60,
      showStartMinutes: null,
      showStatus: null,
      startedToday: false,
      completedDates: ["2026-12-18"],
      previousServiceDate: "2026-12-18",
      buildingClosed: true,
      closureNote: "Building closed",
    });
    expect(status.due).toBe(false);
    expect(status.missed).toBe(false);
    expect(status.label).toBe("Building closed, no visit. Building closed");
  });

  it("keeps Dec 18 on the schedule and marks the holiday days closed", () => {
    const rows = upcomingServiceDays([uoft], "2026-12-18", [], 7, holiday);
    expect(rows.map((row) => [row.date, row.closed])).toEqual([
      ["2026-12-18", false],
      ["2026-12-21", true],
      ["2026-12-23", true],
    ]);
    expect(rows[1]?.note).toBe("Building closed");
    expect(nextServiceShifts([uoft], "2026-12-18", [], 21, holiday).map((row) => row.date)).toEqual([]);
    expect(nextServiceShifts([uoft], "2027-01-08", [], 21, holiday).map((row) => row.date)).toEqual(["2027-01-11"]);
  });

  it("keeps the Sun/Tue/Thu holiday closed and the Dec 13 week open", () => {
    const uoftStt: PlanSite = { ...uoft, cadence: "sun_tue_thu" };
    const openDay = (date: string) =>
      !closureFor(holiday, "uoft", date) && isServiceDay("sun_tue_thu", weekdayOf(date), false);
    expect(previousOpenDate("2027-01-12", openDay)).toBe("2026-12-17");
    const rows = upcomingServiceDays([uoftStt], "2026-12-13", [], 14, holiday);
    expect(rows.map((row) => [row.date, row.closed])).toEqual([
      ["2026-12-13", false],
      ["2026-12-15", false],
      ["2026-12-17", false],
      ["2026-12-20", true],
      ["2026-12-22", true],
      ["2026-12-24", true],
    ]);
    expect(rows.filter((row) => row.closed).every((row) => row.note === "Building closed")).toBe(true);
    expect(nextServiceShifts([uoftStt], "2026-12-13", [], 21, holiday).map((row) => row.date)).toEqual(["2026-12-15"]);
    expect(nextServiceShifts([uoftStt], "2026-12-17", [], 21, holiday)).toEqual([]);
    expect(nextServiceShifts([uoftStt], "2026-12-17", [], 30, holiday).map((row) => row.date)).toEqual(["2027-01-12"]);
    const closedSunday = visitStatus({
      cadence: "sun_tue_thu",
      openingTime: null,
      active: true,
      weekday: weekdayOf("2026-12-20"),
      nowMinutes: 15 * 60,
      showStartMinutes: null,
      showStatus: null,
      startedToday: false,
      completedDates: ["2026-12-17"],
      previousServiceDate: "2026-12-17",
      buildingClosed: true,
      closureNote: "Building closed",
    });
    expect(closedSunday.due).toBe(false);
    expect(closedSunday.missed).toBe(false);
    expect(closedSunday.label).toBe("Building closed, no visit. Building closed");
  });
});
