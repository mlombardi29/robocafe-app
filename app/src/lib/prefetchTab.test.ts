import { describe, expect, it } from "vitest";
import { nextTab, tabForPath } from "./prefetchTab";

describe("tab prefetch", () => {
  it("names the next tab and keeps stock routes on the stock tab", () => {
    expect(tabForPath("/inventory/dupont")).toBe("/inventory");
    expect(nextTab("/")).toBe("/inventory");
    expect(nextTab("/inventory")).toBe("/schedule");
    expect(nextTab("/schedule")).toBe("/training");
    expect(nextTab("/training")).toBe("/pay");
    expect(nextTab("/pay")).toBe("/");
  });
});
