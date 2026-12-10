import { describe, expect, it } from "vitest";
import {
  buildWeekReview,
  chargeServiceDate,
  defaultReviewWeek,
  filterReview,
  markPaidPlan,
  payDateLabel,
  payFilterId,
  payFilterOptions,
  payRunWrite,
  payStatusText,
  reviewWeeks,
  undoPaidConfirm,
  undoTargets,
  visitMinutes,
  weekAllowed,
  weekFinished,
  weekOptionLabel,
  weekPaidState,
  type ReviewCharge,
  type ReviewPerson,
  type ReviewRate,
  type ReviewTrip,
  type ReviewVisit,
} from "./payReview";

const peter: ReviewPerson = { id: "peter", goesBy: "Peter", fullName: "Peter Example", role: "tech", active: true };
const imran: ReviewPerson = { id: "imran", goesBy: "Imran", fullName: "Imran Example", role: "tech", active: true };
const kajsa: ReviewPerson = { id: "kajsa", goesBy: "Kajsa", fullName: "Kajsa Example", role: "admin", active: true };

function visit(partial: Partial<ReviewVisit> & Pick<ReviewVisit, "id" | "personId" | "serviceDate">): ReviewVisit {
  return {
    siteShort: "Sinai",
    startAt: `${partial.serviceDate}T20:00:00Z`,
    endAt: `${partial.serviceDate}T21:00:00Z`,
    status: "completed",
    ...partial,
  };
}

function review(input: {
  weekStart?: string;
  people?: ReviewPerson[];
  visits?: ReviewVisit[];
  trips?: ReviewTrip[];
  charges?: ReviewCharge[];
  rates?: ReviewRate[];
}) {
  return buildWeekReview({
    weekStart: input.weekStart ?? "2026-12-07",
    people: input.people ?? [peter, imran],
    visits: input.visits ?? [],
    trips: input.trips ?? [],
    charges: input.charges ?? [],
    rates: input.rates ?? [{ personId: "peter", hourlyRate: 28, effectiveOn: "2026-01-01" }],
  });
}

describe("week boundaries", () => {
  it("labels Monday 7 Dec 2026 as Mon Dec 7", () => {
    expect(payDateLabel("2026-12-07")).toBe("Mon Dec 7");
    expect(payDateLabel("2026-12-13")).toBe("Sun Dec 13");
  });

  it("keeps live weeks on or after 7 Dec and practice weeks from 16 Nov", () => {
    expect(weekAllowed("2026-12-07", false)).toBe(true);
    expect(weekAllowed("2026-11-30", false)).toBe(false);
    expect(weekAllowed("2026-12-08", false)).toBe(false);
    expect(weekAllowed("2026-11-16", true)).toBe(true);
    expect(weekAllowed("2026-11-23", true)).toBe(true);
    expect(weekAllowed("2026-11-09", true)).toBe(false);
    expect(reviewWeeks("2026-12-10", false).map((week) => week.start)).toEqual(["2026-12-07"]);
    expect(reviewWeeks("2026-12-10", true).map((week) => week.start)).toEqual([
      "2026-12-07",
      "2026-11-30",
      "2026-11-23",
      "2026-11-16",
    ]);
    expect(reviewWeeks("2026-12-10", true).find((week) => week.start === "2026-11-23")?.sample).toBe(true);
  });

  it("defaults live to the last finished week, and practice to the sample week before 14 Dec", () => {
    expect(defaultReviewWeek("2026-12-10", false)).toBe("2026-12-07");
    expect(defaultReviewWeek("2026-12-08", false)).toBe("2026-12-07");
    expect(defaultReviewWeek("2026-12-21", false)).toBe("2026-12-14");
    expect(defaultReviewWeek("2026-12-10", true)).toBe("2026-11-23");
    expect(defaultReviewWeek("2026-12-14", true)).toBe("2026-12-07");
    expect(weekFinished("2026-12-13", "2026-12-13")).toBe(false);
    expect(weekFinished("2026-12-13", "2026-12-14")).toBe(true);
    expect(payStatusText("Not paid", false, "unpaid")).toBe("Not paid · not finished yet");
    expect(payStatusText("Paid Dec 9", true, "paid")).toBe("Paid Dec 9");
    expect(payStatusText("Paid Dec 9", false, "paid")).toBe("Paid Dec 9");
    expect(weekOptionLabel({ start: "2026-11-23", end: "2026-11-29", sample: true }, "Not paid")).toBe("Nov 23–29 · Practice · Not paid");
    expect(weekOptionLabel({ start: "2026-11-30", end: "2026-12-06", sample: false }, "Paid")).toBe("Nov 30–Dec 6 · Paid");
  });

  it("puts a Toronto Sunday night charge in the Sunday week and leaves Monday out", () => {
    expect(chargeServiceDate("2026-12-14T04:59:00.000Z", null)).toBe("2026-12-13");
    expect(chargeServiceDate("2026-12-14T05:30:00.000Z", null)).toBe("2026-12-14");
    const sunday = review({
      charges: [{ id: "c1", personId: "peter", amount: 4.5, voided: false, tripId: null, createdAt: "2026-12-14T04:59:00.000Z" }],
      trips: [{ id: "m1", personId: "peter", date: "2026-12-13", kind: "milk_run", voided: false, rateAmount: 10, milkCost: null }],
    });
    expect(sunday.dayRows[0]).toMatchObject({ date: "2026-12-13", pickups: true, reimbursements: true });
    const monday = review({
      charges: [{ id: "c1", personId: "peter", amount: 4.5, voided: false, tripId: null, createdAt: "2026-12-14T05:30:00.000Z" }],
    });
    expect(monday.people).toEqual([]);
  });

  it("keeps the fall-back Sunday in its own week", () => {
    expect(chargeServiceDate("2026-11-02T04:59:00.000Z", null)).toBe("2026-11-01");
    expect(chargeServiceDate("2026-11-02T05:30:00.000Z", null)).toBe("2026-11-02");
  });

  it("keeps a Sunday visit that ends after midnight in the Sunday week", () => {
    const built = review({
      visits: [
        visit({
          id: "overnight",
          personId: "peter",
          serviceDate: "2026-12-13",
          startAt: "2026-12-14T03:00:00.000Z",
          endAt: "2026-12-14T05:30:00.000Z",
        }),
        visit({ id: "next", personId: "peter", serviceDate: "2026-12-14" }),
      ],
    });
    expect(built.dayRows).toEqual([expect.objectContaining({ date: "2026-12-13", hours: 2.5 })]);
    expect(review({ weekStart: "2026-12-14", visits: [visit({ id: "overnight", personId: "peter", serviceDate: "2026-12-13" })] }).people).toEqual([]);
  });

  it("counts the real elapsed minutes across daylight saving", () => {
    const spring = review({
      weekStart: "2026-03-02",
      rates: [{ personId: "peter", hourlyRate: 28, effectiveOn: "2026-01-01" }],
      visits: [visit({
        id: "spring",
        personId: "peter",
        serviceDate: "2026-03-08",
        startAt: "2026-03-08T06:30:00.000Z",
        endAt: "2026-03-08T07:30:00.000Z",
      })],
    });
    expect(spring.dayRows[0]?.hours).toBe(1);
    expect(visitMinutes("2026-11-01T05:30:00.000Z", "2026-11-01T06:30:00.000Z")).toBe(60);
  });

  it("does not turn a backwards clock into a 24 hour shift", () => {
    expect(visitMinutes("2026-12-07T21:00:00Z", "2026-12-07T20:00:00Z")).toBeNull();
    const built = review({
      visits: [visit({ id: "back", personId: "peter", serviceDate: "2026-12-07", startAt: "2026-12-07T21:00:00Z", endAt: "2026-12-07T20:00:00Z" })],
    });
    expect(built.people[0]?.labourSessionIds).toEqual([]);
    expect(built.people[0]?.blockers.map((blocker) => blocker.code)).toEqual(["missing_end"]);
  });
});

describe("week table", () => {
  it("keeps two visits at the same kiosk as one row and two pay sessions", () => {
    const built = review({
      visits: [
        visit({ id: "a", personId: "peter", serviceDate: "2026-12-07", startAt: "2026-12-07T15:00:00Z", endAt: "2026-12-07T15:40:00Z" }),
        visit({ id: "b", personId: "peter", serviceDate: "2026-12-07", startAt: "2026-12-07T18:00:00Z", endAt: "2026-12-07T18:40:00Z" }),
      ],
    });
    expect(built.people[0]?.labourSessionIds).toEqual(["a", "b"]);
    expect(built.dayRows).toEqual([
      expect.objectContaining({ date: "2026-12-07", tech: "Peter", sites: ["Mt. Sinai"], hours: 1.34, pickups: false, reimbursements: false }),
    ]);
  });

  it("lists the hours when there is no rate, and blocks marking paid", () => {
    const built = review({
      rates: [],
      visits: [visit({ id: "a", personId: "peter", serviceDate: "2026-12-07", startAt: "2026-12-07T15:00:00Z", endAt: "2026-12-07T15:40:00Z" })],
    });
    expect(built.dayRows[0]?.hours).toBe(0.67);
    expect(built.people[0]?.blockers.map((blocker) => blocker.code)).toEqual(["no_hourly_rate"]);
  });

  it("shows a practice kiosk by its live name", () => {
    const built = review({
      visits: [visit({ id: "a", personId: "peter", serviceDate: "2026-12-07", siteShort: "PRACTICE Sinai" })],
    });
    expect(built.dayRows[0]?.sites).toEqual(["Mt. Sinai"]);
    expect(built.people[0]?.labourSessionIds).toEqual(["a"]);
  });

  it("marks pickup and supplies on the day, including milk cost with no separate charge", () => {
    const trip: ReviewTrip = { id: "milk", personId: "peter", date: "2026-12-08", kind: "milk_run", voided: false, rateAmount: 10, milkCost: 9.98 };
    const synthesized = review({ trips: [trip] });
    expect(synthesized.dayRows[0]).toMatchObject({ pickups: true, reimbursements: true });
    const linked = review({
      trips: [trip],
      charges: [{ id: "c", personId: "peter", amount: 9.98, voided: false, tripId: "milk", createdAt: "2026-12-08T17:00:00Z" }],
    });
    expect(linked.dayRows[0]).toMatchObject({ pickups: true, reimbursements: true });
    expect(linked.people[0]?.hasOtherPay).toBe(true);
    const warehouse = review({
      trips: [{ id: "wh", personId: "imran", date: "2026-12-09", kind: "warehouse_pickup", voided: false, rateAmount: 15, milkCost: null }],
    });
    expect(warehouse.dayRows[0]).toMatchObject({ tech: "Imran", hours: null, pickups: true, reimbursements: false });
  });

  it("flags an open visit and a missing time, and still shows an unknown kiosk", () => {
    const built = review({
      visits: [
        visit({ id: "open", personId: "peter", serviceDate: "2026-12-07", status: "open", endAt: null }),
        visit({ id: "blank", personId: "peter", serviceDate: "2026-12-08", startAt: null, endAt: null }),
        visit({ id: "other", personId: "peter", serviceDate: "2026-12-09", siteShort: "Pop-up" }),
      ],
    });
    expect(built.people[0]?.blockers.map((blocker) => blocker.code)).toEqual(["open_visit", "missing_end"]);
    expect(built.people[0]?.labourSessionIds).toEqual([]);
    expect(built.dayRows.find((row) => row.date === "2026-12-07")?.hours).toBeNull();
    expect(built.dayRows.find((row) => row.date === "2026-12-09")?.sites).toEqual(["Pop-up"]);
  });

  it("sorts days and then technicians, and still shows a pickup-only day", () => {
    const built = review({
      visits: [visit({ id: "imran", personId: "imran", serviceDate: "2026-12-07", siteShort: "UofT" })],
      trips: [{ id: "peter-milk", personId: "peter", date: "2026-12-07", kind: "milk_run", voided: false, rateAmount: 10, milkCost: 3 }],
      rates: [
        { personId: "peter", hourlyRate: 28, effectiveOn: "2026-01-01" },
        { personId: "imran", hourlyRate: 27, effectiveOn: "2026-01-01" },
      ],
    });
    expect(built.dayRows.map((row) => row.tech)).toEqual(["Imran", "Peter"]);
    expect(built.people.map((person) => person.fullName)).toEqual(["Imran Example", "Peter Example"]);
  });
});

describe("who gets marked paid", () => {
  const visits = [
    visit({ id: "p", personId: "peter", serviceDate: "2026-12-07" }),
    visit({ id: "i", personId: "imran", serviceDate: "2026-12-08" }),
  ];
  const rates = [
    { personId: "peter", hourlyRate: 28, effectiveOn: "2026-01-01" },
    { personId: "imran", hourlyRate: 27, effectiveOn: "2026-01-01" },
  ];

  it("marks everyone with work when All is selected, and only the selected technician otherwise", () => {
    const built = review({ visits, rates });
    const everyone = markPaidPlan({ personIds: built.people.map((person) => person.personId), people: built.people, runs: [] });
    expect(everyone.map((row) => row.personId)).toEqual(["imran", "peter"]);
    expect(everyone.every((row) => row.action === "pay")).toBe(true);
    const one = markPaidPlan({
      personIds: filterReview(built, "peter").people.map((person) => person.personId),
      people: built.people,
      runs: [],
    });
    expect(one).toEqual([{ personId: "peter", sessionIds: ["p"], action: "pay" }]);
  });

  it("does not mark someone who is already paid, and does not save a submitted week again", () => {
    const built = review({ visits, rates });
    const plan = markPaidPlan({
      personIds: ["imran", "peter"],
      people: built.people,
      runs: [{ id: "pay-1", personId: "peter", status: "paid", paidOn: "2026-12-14", periodStart: "2026-12-07" }],
    });
    expect(plan.map((row) => row.personId)).toEqual(["imran"]);
    expect(payRunWrite("paid")).toBe("skip");
    expect(payRunWrite("submitted")).toBe("mark");
    expect(payRunWrite("draft")).toBe("save-and-mark");
    expect(payRunWrite(undefined)).toBe("save-and-mark");
  });

  it("says the week is paid only when every selected person is paid", () => {
    const ids = ["peter", "imran"];
    expect(weekPaidState(ids, []).kind).toBe("unpaid");
    expect(weekPaidState([], []).label).toBe("Nothing to pay");
    expect(weekPaidState(ids, [{ id: "a", personId: "peter", status: "paid", paidOn: "2026-12-09", periodStart: "2026-12-07" }]).label).toBe("Paid for 1 of 2");
    const both = weekPaidState(ids, [
      { id: "a", personId: "peter", status: "paid", paidOn: "2026-12-09", periodStart: "2026-12-07" },
      { id: "b", personId: "imran", status: "paid", paidOn: "2026-12-09", periodStart: "2026-12-07" },
    ]);
    expect(both).toMatchObject({ kind: "paid", label: "Paid Dec 9" });
    expect(weekPaidState(["peter"], [{ id: "a", personId: "peter", status: "paid", paidOn: "2026-12-09", periodStart: "2026-12-07", voided: true }]).kind).toBe("unpaid");
  });

  it("skips a technician with nothing to pay and refuses labour that has no rate", () => {
    const built = review({
      rates: [],
      visits: [visit({ id: "open", personId: "peter", serviceDate: "2026-12-07", status: "open", endAt: null })],
      trips: [{ id: "wh", personId: "imran", date: "2026-12-09", kind: "warehouse_pickup", voided: false, rateAmount: 12, milkCost: null }],
    });
    const plan = markPaidPlan({ personIds: ["peter", "imran", "kajsa"], people: built.people, runs: [] });
    expect(plan.find((row) => row.personId === "peter")?.action).toBe("incomplete");
    expect(plan.find((row) => row.personId === "imran")?.action).toBe("pay");
    expect(plan.find((row) => row.personId === "kajsa")?.action).toBe("skip");

    const noRate = review({ rates: [], visits: [visit({ id: "a", personId: "peter", serviceDate: "2026-12-07" })] });
    expect(markPaidPlan({ personIds: ["peter"], people: noRate.people, runs: [] })[0]?.action).toBe("no-rate");

    const mixed = review({
      visits: [
        visit({ id: "done", personId: "peter", serviceDate: "2026-12-07" }),
        visit({ id: "open", personId: "peter", serviceDate: "2026-12-08", status: "open", endAt: null }),
      ],
    });
    const held = markPaidPlan({ personIds: ["peter"], people: mixed.people, runs: [] });
    expect(held[0]?.action).toBe("incomplete");
    expect(held[0]?.sessionIds).toEqual(["done"]);
  });

  it("leaves an empty week empty", () => {
    const built = review({});
    expect(built.people).toEqual([]);
    expect(built.dayRows).toEqual([]);
    expect(filterReview(built, "peter").dayRows).toEqual([]);
  });

  it("lists only people who have pay lines in the selected week", () => {
    const built = review({
      people: [kajsa, peter, imran],
      visits: [visit({ id: "p", personId: "peter", serviceDate: "2026-12-07" })],
      trips: [{ id: "wh", personId: "imran", date: "2026-12-09", kind: "warehouse_pickup", voided: false, rateAmount: 12, milkCost: null }],
    });
    const options = payFilterOptions(
      [kajsa, peter, { ...imran, active: false }, { id: "trainee", goesBy: "Sam", fullName: "Sam", role: "trainee", active: true }],
      built.people.map((person) => person.personId),
    );
    expect(options.map((option) => option.name)).toEqual(["Imran", "Peter"]);
  });

  it("resets to All when the selected person has no lines in the new week", () => {
    expect(payFilterId("peter", ["imran", "peter"])).toBe("peter");
    expect(payFilterId("kajsa", ["imran", "peter"])).toBe("");
    expect(payFilterId("peter", [])).toBe("");
  });

  it("undoes only the paid runs in the current filter", () => {
    const runs = [
      { id: "pay-peter", personId: "peter", status: "paid", paidOn: "2026-12-14", periodStart: "2026-12-07" },
      { id: "pay-imran", personId: "imran", status: "paid", paidOn: "2026-12-14", periodStart: "2026-12-07" },
      { id: "pay-void", personId: "peter", status: "paid", paidOn: "2026-12-14", periodStart: "2026-12-07", voided: true },
      { id: "draft", personId: "kajsa", status: "draft", paidOn: null, periodStart: "2026-12-07" },
    ];
    expect(undoTargets(["peter", "imran"], runs).map((row) => row.paymentId)).toEqual(["pay-imran", "pay-peter"]);
    expect(undoTargets(["peter"], runs)).toEqual([{ personId: "peter", paymentId: "pay-peter" }]);
    expect(undoTargets(["kajsa"], runs)).toEqual([]);
    expect(undoPaidConfirm({ all: false, names: ["Peter"], weekStart: "2026-11-23", weekEnd: "2026-11-29" })).toBe(
      "Undo paid for Peter, Nov 23–29? The lines go back to unpaid.",
    );
    expect(undoPaidConfirm({ all: true, names: ["Imran", "Peter"], weekStart: "2026-11-30", weekEnd: "2026-12-06" })).toBe(
      "Undo paid for everyone, Nov 30–Dec 6? The lines go back to unpaid.",
    );
    expect(undoPaidConfirm({ all: true, names: ["Peter"], weekStart: "2026-12-07", weekEnd: "2026-12-13" })).toBe(
      "Undo paid for Peter, Dec 7–13? The lines go back to unpaid.",
    );
  });
});
