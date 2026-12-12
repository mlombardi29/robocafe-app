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
});
