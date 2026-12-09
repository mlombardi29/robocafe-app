import { describe, expect, it } from "vitest";
import { sitePickAll, toggleSitePick } from "./charges";
import { buildPayPeriod } from "./payPeriod";
import { chargePaySites, payLineVisible, paySiteLabel, tripPaySites } from "./paySiteView";

const ids = ["sinai", "uoft", "rbc"];

describe("pay site view", () => {
  it("keeps every line when All is checked, including a warehouse pickup", () => {
    const all = sitePickAll(ids);
    expect(payLineVisible({ siteIds: ["sinai"] }, all)).toBe(true);
    expect(payLineVisible(tripPaySites([]), all)).toBe(true);
    expect(payLineVisible(chargePaySites({ all_sites: true, site_id: null }, []), all)).toBe(true);
  });

  it("includes a multi-site line once when any of its kiosks is checked", () => {
    const sinai = toggleSitePick(sitePickAll(ids), "uoft", ids);
    expect(sinai).toEqual({ all: false, siteIds: ["sinai", "rbc"] });
    const onlySinai = toggleSitePick(sinai, "rbc", ids);
    expect(onlySinai).toEqual({ all: false, siteIds: ["sinai"] });

    const milk = tripPaySites(["sinai", "uoft"]);
    const milkCharge = chargePaySites({ trip_log_id: "trip-1", site_id: null, all_sites: false }, ["sinai", "uoft"]);
    const cups = chargePaySites({ all_sites: true, site_id: null }, []);
    const lids = chargePaySites({ site_id: null, charge_sites: [{ site_id: "uoft" }, { site_id: "rbc" }] }, []);
    const rbcOnly = chargePaySites({ site_id: "rbc" }, []);

    expect(payLineVisible({ siteIds: ["sinai"] }, onlySinai)).toBe(true);
    expect(payLineVisible({ siteIds: ["uoft"] }, onlySinai)).toBe(false);
    expect(payLineVisible(milk, onlySinai)).toBe(true);
    expect(payLineVisible(milkCharge, onlySinai)).toBe(true);
    expect(payLineVisible(cups, onlySinai)).toBe(true);
    expect(payLineVisible(lids, onlySinai)).toBe(false);
    expect(payLineVisible(rbcOnly, onlySinai)).toBe(false);
    expect(payLineVisible(tripPaySites([]), onlySinai)).toBe(false);

    const names = new Map([["sinai", "Sinai"], ["uoft", "UofT"]]);
    expect(paySiteLabel(milk, (id) => names.get(id) ?? "")).toBe("Sinai, UofT");
    expect(paySiteLabel(cups, () => "")).toBe("All kiosks");
    expect(paySiteLabel(tripPaySites([]), () => "")).toBe("");

    const detail = buildPayPeriod({
      from: "2026-11-16",
      to: "2026-11-22",
      shifts: [
        { date: "2026-11-18", site: "Sinai", minutes: 60, amount: 22 },
        { date: "2026-11-18", site: "UofT", minutes: 60, amount: 22 },
      ].filter((row) => payLineVisible({ siteIds: [row.site === "Sinai" ? "sinai" : "uoft"] }, onlySinai)),
      trips: [
        { date: "2026-11-18", kind: "milk_run" as const, sites: ["Sinai", "UofT"], note: "", amount: 10 },
        { date: "2026-11-18", kind: "warehouse_pickup" as const, sites: [], note: "", amount: 12 },
      ].filter((row) => payLineVisible(row.kind === "milk_run" ? milk : tripPaySites([]), onlySinai)),
      reimbursements: [
        { date: "2026-11-18", note: "Milk", amount: 6.4 },
        { date: "2026-11-18", note: "Cups", amount: 12.5 },
        { date: "2026-11-18", note: "Lids", amount: 3 },
      ].filter((row) => payLineVisible(row.note === "Milk" ? milkCharge : row.note === "Cups" ? cups : lids, onlySinai)),
    });

    expect(detail.shifts.map((row) => row.site)).toEqual(["Sinai"]);
    expect(detail.trips.map((row) => row.kind)).toEqual(["milk_run"]);
    expect(detail.tripsTotal).toBe(10);
    expect(detail.reimbursements.map((row) => row.note)).toEqual(["Cups", "Milk"]);
    expect(detail.reimbursementsTotal).toBe(18.9);
    expect(detail.shiftsTotal).toBe(22);
    expect(detail.total).toBe(50.9);
  });

  it("shows nothing when every kiosk is unchecked", () => {
    const none = { all: false, siteIds: [] as string[] };
    expect(payLineVisible({ siteIds: ["sinai"] }, none)).toBe(false);
    expect(payLineVisible(chargePaySites({ all_sites: true }, []), none)).toBe(false);
    expect(payLineVisible(tripPaySites(["sinai", "rbc"]), none)).toBe(false);
  });

  it("treats an older reimbursement with no kiosk as every kiosk, and a trip charge as the trip", () => {
    const legacy = chargePaySites({ site_id: null }, []);
    expect(legacy.allSites).toBe(true);
    expect(payLineVisible(legacy, { all: false, siteIds: ["rbc"] })).toBe(true);

    const fromTrip = chargePaySites({ trip_log_id: "trip-9", site_id: null, all_sites: false }, []);
    expect(fromTrip.unsited).toBe(true);
    expect(payLineVisible(fromTrip, { all: false, siteIds: ["sinai"] })).toBe(false);
    expect(payLineVisible(fromTrip, sitePickAll(ids))).toBe(true);
  });
});
