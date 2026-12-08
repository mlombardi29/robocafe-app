import { describe, expect, it } from "vitest";
import { defaultExportWeek, isMonday, lastFinishedMonday, readyLinesTsv } from "./payrollExport";

describe("payroll export week", () => {
  it("accepts only Mondays", () => {
    expect(isMonday("2026-12-07")).toBe(true);
    expect(isMonday("2026-12-08")).toBe(false);
    expect(isMonday("2026-12-13")).toBe(false);
    expect(isMonday("07-12-2026")).toBe(false);
  });

  it("uses the week that has already ended", () => {
    expect(lastFinishedMonday("2026-12-14")).toBe("2026-12-07");
    expect(lastFinishedMonday("2026-12-08")).toBe("2026-11-30");
    expect(lastFinishedMonday("2026-12-13")).toBe("2026-11-30");
  });

  it("does not offer a week before 7 Dec 2026", () => {
    expect(defaultExportWeek("2026-12-08")).toBe("2026-12-07");
    expect(defaultExportWeek("2026-12-14")).toBe("2026-12-07");
    expect(defaultExportWeek("2026-12-15")).toBe("2026-12-07");
    expect(defaultExportWeek("2026-12-21")).toBe("2026-12-14");
  });
});

describe("payroll export paste", () => {
  it("puts hours, a count of 1, or an amount in the third column", () => {
    const text = readyLinesTsv([
      { section: "labour", item_label: "Mt.Sinai Servicing", service_date: "2026-12-07", qty_hours: 1.75, amount: null, qty: null },
      { section: "pickup", item_label: "Milk Run", service_date: "2026-12-08", qty_hours: null, amount: null, qty: 1 },
      { section: "reimbursement", item_label: "Supplies", service_date: "2026-12-08", qty_hours: null, amount: 20.97, qty: null },
    ]);
    expect(text).toBe(
      ["Mt.Sinai Servicing\t2026-12-07\t1.75", "Milk Run\t2026-12-08\t1", "Supplies\t2026-12-08\t20.97"].join("\n"),
    );
  });
});
