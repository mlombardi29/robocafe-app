import { describe, expect, it } from "vitest";
import {
  AT_THE_KIOSKS_HEADING,
  AT_THE_KIOSKS_SUB,
  DUPONT_COUNTS_HEADING,
  DUPONT_COUNTS_SUB,
  DUPONT_WAREHOUSE_PATH,
  DUPONT_WAREHOUSE_TITLE,
  FLAG_KIOSK_HEADING,
  FLAG_KIOSK_SUB,
  KIOSK_STOCK_PATH,
  KIOSK_STOCK_TITLE,
  STOCK_TABS,
  WAREHOUSE_COUNT_BUTTONS,
  WAREHOUSE_ORDER_BUTTONS,
  canManageWarehouseOrders,
  dupontWarehouseSubtitle,
  kioskStockSubtitle,
  stockTabForPath,
} from "./stockNav";

describe("stock tabs", () => {
  it("names the two Stock tabs and keeps Kiosk stock as the default path", () => {
    expect(STOCK_TABS.map((tab) => tab.label)).toEqual(["Kiosk stock", "Dupont warehouse"]);
    expect(STOCK_TABS.map((tab) => tab.to)).toEqual(["/inventory", "/inventory/dupont"]);
    expect(KIOSK_STOCK_PATH).toBe("/inventory");
    expect(DUPONT_WAREHOUSE_PATH).toBe("/inventory/dupont");
    expect(stockTabForPath("/inventory")).toBe("kiosk");
    expect(stockTabForPath("/inventory/low")).toBe("kiosk");
    expect(stockTabForPath("/inventory/dupont")).toBe("dupont");
    expect(stockTabForPath("/flags")).toBe("kiosk");
  });

  it("uses unmistakable kiosk and Dupont headings", () => {
    expect(KIOSK_STOCK_TITLE).toBe("Kiosk stock");
    expect(kioskStockSubtitle(false)).toBe("See and flag kiosk inventory. This is not Dupont warehouse.");
    expect(kioskStockSubtitle(true)).toContain("kiosk inventory");
    expect(AT_THE_KIOSKS_HEADING).toBe("At the kiosks");
    expect(AT_THE_KIOSKS_SUB).toBe("Low, out, or OK at each kiosk.");
    expect(FLAG_KIOSK_HEADING).toBe("Flag a kiosk item");
    expect(FLAG_KIOSK_SUB).toContain("Low, Out, or Restocked");
    expect(DUPONT_WAREHOUSE_TITLE).toBe("Dupont warehouse");
    expect(dupontWarehouseSubtitle(false)).toBe("Update Dupont warehouse counts. This is warehouse inventory, not a kiosk.");
    expect(dupontWarehouseSubtitle(true)).toContain("Dupont warehouse counts");
    expect(DUPONT_COUNTS_HEADING).toBe("Dupont warehouse");
    expect(DUPONT_COUNTS_SUB).toContain("Dupont warehouse count");
  });

  it("keeps count buttons for everyone and order buttons for admins only", () => {
    expect(WAREHOUSE_COUNT_BUTTONS).toEqual(["Correct count", "Took some", "Added some"]);
    expect(WAREHOUSE_ORDER_BUTTONS).toEqual(["Reordered, on the way", "Reordered", "Received", "Cancel"]);
    expect(canManageWarehouseOrders("admin")).toBe(true);
    expect(canManageWarehouseOrders("tech")).toBe(false);
    expect(canManageWarehouseOrders("trainee")).toBe(false);
    expect(canManageWarehouseOrders("visitor")).toBe(false);
    expect(canManageWarehouseOrders(null)).toBe(false);
  });
});
