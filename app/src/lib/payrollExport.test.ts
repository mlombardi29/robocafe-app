import { describe, expect, it } from "vitest";
import { defaultExportWeek, isMonday, lastFinishedMonday } from "./payrollExport";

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
