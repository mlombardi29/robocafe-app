import { describe, expect, it } from "vitest";
import {
  adjustStep,
  dupontGlanceStatus,
  locationStatusLabel,
  locationStockStatus,
  countUnits,
  naturalAmount,
  nextWarehouseCount,
  isDupontStock,
  showsUnitSwitch,
  toBaseCount,
  groupWarehouseRows,
  toWarehouseRow,
  warehouseReorderSignal,
  warehouseWarningVisible,
} from "./stockGlance";

const cupPacks = [
  { name: "sleeve", perBase: 50 },
  { name: "box", perBase: 1000 },
];

describe("stock glance", () => {
  it("shows a location as out, low, or OK and never a count", () => {
    expect(locationStockStatus([])).toBe("ok");
    expect(locationStockStatus([{ status: "low" }])).toBe("low");
    expect(locationStockStatus([{ status: "low" }, { status: "out" }])).toBe("out");
    expect(locationStatusLabel("ok")).toBe("OK");
    expect(locationStatusLabel("out")).toBe("Out");
  });

  it("signals a reorder at the threshold, below it, or at zero", () => {
    expect(warehouseReorderSignal({ onHand: 12, reorderBelow: 12 })).toBe(true);
    expect(warehouseReorderSignal({ onHand: 11, reorderBelow: 12 })).toBe(true);
    expect(warehouseReorderSignal({ onHand: 13, reorderBelow: 12 })).toBe(false);
    expect(warehouseReorderSignal({ onHand: 0, reorderBelow: null })).toBe(true);
    expect(warehouseReorderSignal({ onHand: 0, reorderBelow: 12, phaseOut: true })).toBe(false);
    expect(warehouseReorderSignal({ onHand: 4, reorderBelow: null })).toBe(false);
  });

  it("steps warehouse counts by one pack and saves a recount that cannot go below zero", () => {
    expect(adjustStep(cupPacks)).toEqual({ name: "box", perBase: 1000 });
    expect(adjustStep([{ name: "bag", perBase: 1 }])).toEqual({ name: "bag", perBase: 1 });
    expect(adjustStep([])).toEqual({ name: "unit", perBase: 1 });
    expect(nextWarehouseCount(2000, -1, 1000)).toBe(1000);
    expect(nextWarehouseCount(50, -1, 1000)).toBe(0);
    expect(nextWarehouseCount(1050, 1, 1000)).toBe(2050);
    expect(naturalAmount(1050, cupPacks, "cups")).toBe("1 box + 50 cups");
    expect(naturalAmount(300, cupPacks, "cups")).toBe("300 cups");
    expect(naturalAmount(0, cupPacks, "cups")).toBe("0 cups");
    expect(countUnits(cupPacks, "cups").map((unit) => unit.name)).toEqual(["cups", "sleeve", "box"]);
    expect(showsUnitSwitch(countUnits([{ name: "bag", perBase: 1 }], "bags"))).toBe(false);
    expect(toBaseCount(0.3, 1000)).toBe(300);
    const row = toWarehouseRow({
      skuId: "cups",
      name: "12 oz hot cups",
      baseUnit: "cups",
      onHand: 0,
      reorderBelow: 1000,
      packs: cupPacks,
    });
    expect(row.reorder).toBe(true);
    expect(row.step.perBase).toBe(1000);
    expect(dupontGlanceStatus([row])).toBe("reorder");
  });

  it("keeps Cleaning and decaf on the Dupont list and leaves grocery off it", () => {
    expect(isDupontStock("dupont")).toBe(true);
    expect(isDupontStock("grocery")).toBe(false);
    const rows = [
      { source: "dupont", category: "Cleaning", name: "Latex gloves" },
      { source: "dupont", category: "Coffee", name: "Decaf Espresso beans" },
      { source: "grocery", category: "Milk", name: "2% milk" },
    ].filter((row) => isDupontStock(row.source));
    expect(rows.map((row) => row.name)).toEqual(["Latex gloves", "Decaf Espresso beans"]);
  });

  it("groups Dupont items by category, with empty then low then the rest", () => {
    const rows = [
      { name: "Espresso beans", category: "Coffee", onHand: 1, reorder: true },
      { name: "16 oz cold cups", category: "Cups", onHand: 0, reorder: true },
      { name: "Lids", category: "Cups", onHand: 2000, reorder: false },
      { name: "12 oz hot cups", category: " Cups ", onHand: 400, reorder: true },
      { name: "Latex gloves", category: "Cleaning", onHand: 3, reorder: false },
      { name: "Mystery", category: "  ", onHand: 0, reorder: false },
    ];
    const all = groupWarehouseRows(rows, "");
    expect(all.map((section) => section.category)).toEqual(["Cleaning", "Coffee", "Cups", "Uncategorised"]);
    expect(all.find((section) => section.category === "Cups")?.rows.map((row) => row.name)).toEqual([
      "16 oz cold cups",
      "12 oz hot cups",
      "Lids",
    ]);
    expect(groupWarehouseRows(rows, "Coffee").map((section) => section.rows.map((row) => row.name))).toEqual([["Espresso beans"]]);
    expect(groupWarehouseRows(rows, "Uncategorised")[0]?.rows.map((row) => row.name)).toEqual(["Mystery"]);
  });

  it("hides the warehouse warning once something is on the way", () => {
    expect(warehouseWarningVisible(true, 0)).toBe(true);
    expect(warehouseWarningVisible(true, 6)).toBe(false);
    expect(warehouseWarningVisible(false, 0)).toBe(false);
  });
});
