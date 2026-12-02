import { formatQty } from "./packEntry";

export type PackSize = { name: string; perBase: number };

export type LocationFlag = { status: "low" | "out" };

/** A kiosk shows one status. Out wins over low. No quantities. */
export function locationStockStatus(flags: LocationFlag[]): "ok" | "low" | "out" {
  if (flags.some((flag) => flag.status === "out")) return "out";
  if (flags.some((flag) => flag.status === "low")) return "low";
  return "ok";
}

export function locationStatusLabel(status: "ok" | "low" | "out"): string {
  if (status === "out") return "Out";
  if (status === "low") return "Low";
  return "OK";
}

/**
 * Admin reorder signal: at or below the reorder threshold, or already at zero.
 * Phase-out items are sell-through and are not a reorder.
 */
export function warehouseReorderSignal(input: {
  onHand: number;
  reorderBelow: number | null;
  phaseOut?: boolean;
}): boolean {
  if (input.phaseOut) return false;
  if (!Number.isFinite(input.onHand)) return false;
  if (input.onHand <= 0) return true;
  if (input.reorderBelow == null || !Number.isFinite(input.reorderBelow)) return false;
  return input.onHand <= input.reorderBelow;
}

/** One tap moves one box, bag, or pack. The largest pack is that step. No pack means one base unit. */
export function adjustStep(packs: PackSize[]): PackSize {
  const usable = packs.filter((pack) => Number.isFinite(pack.perBase) && pack.perBase > 0);
  if (usable.length === 0) return { name: "unit", perBase: 1 };
  return usable.reduce((best, pack) => (pack.perBase > best.perBase ? pack : best));
}

/** Next on-hand after `steps` taps. Never goes below zero. */
export function nextWarehouseCount(onHand: number, steps: number, stepBase: number): number {
  const step = stepBase > 0 ? stepBase : 1;
  const next = onHand + steps * step;
  return next < 0 ? 0 : next;
}

export function pluralPack(name: string, count: number): string {
  if (count === 1) return name;
  if (name === "box") return "boxes";
  if (name.endsWith("s")) return name;
  return `${name}s`;
}

export type CountUnit = { name: string; perBase: number };

/** Base unit first, then larger packs from smallest to largest. A 1:1 pack is not a second choice. */
export function countUnits(packs: PackSize[], baseUnit: string | null | undefined): CountUnit[] {
  const baseName = (baseUnit ?? "").trim() || "units";
  const larger = packs
    .filter((pack) => Number.isFinite(pack.perBase) && pack.perBase > 1)
    .sort((a, b) => a.perBase - b.perBase);
  const unique: CountUnit[] = [];
  for (const pack of larger) {
    if (unique.some((unit) => unit.perBase === pack.perBase)) continue;
    unique.push({ name: pack.name, perBase: pack.perBase });
  }
  return [{ name: baseName, perBase: 1 }, ...unique];
}

export function showsUnitSwitch(units: CountUnit[]): boolean {
  return units.some((unit) => unit.perBase > 1);
}

export function toBaseCount(qty: number, perBase: number): number {
  const factor = perBase > 0 ? perBase : 1;
  return qty * factor;
}

/** Amount in the natural pack. Leftover cups stay in cups, and a zero count is not "0 boxes". */
export function naturalAmount(onHand: number, packs: PackSize[], baseUnit: string | null | undefined): string {
  const step = adjustStep(packs);
  const unit = (baseUnit ?? "").trim() || "units";
  if (step.perBase <= 1) {
    const name = step.name === "unit" ? unit : pluralPack(step.name, onHand);
    return `${formatQty(onHand)} ${name}`;
  }
  if (!Number.isFinite(onHand) || onHand === 0) return `0 ${unit}`;
  const whole = Math.trunc(onHand / step.perBase);
  const remainder = onHand - whole * step.perBase;
  if (whole <= 0) return `${formatQty(remainder)} ${unit}`;
  const wholeLabel = `${formatQty(whole)} ${pluralPack(step.name, whole)}`;
  if (Math.abs(remainder) < 1e-9) return wholeLabel;
  return `${wholeLabel} + ${formatQty(remainder)} ${unit}`;
}

export const UNCATEGORISED = "Uncategorised";

export function warehouseCategoryName(category: string | null | undefined): string {
  const name = category?.trim();
  return name ? name : UNCATEGORISED;
}

/** Empty on-hand first, then a reorder, then everything else. */
export function warehouseBand(row: { onHand: number; reorder: boolean }): number {
  if (row.onHand <= 0) return 0;
  if (row.reorder) return 1;
  return 2;
}

export function groupWarehouseRows<T extends { name: string; category?: string | null; onHand: number; reorder: boolean }>(
  rows: T[],
  category: string,
): { category: string; rows: T[] }[] {
  const chosen = category.trim();
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const name = warehouseCategoryName(row.category);
    if (chosen && name !== chosen) continue;
    const list = groups.get(name) ?? [];
    list.push(row);
    groups.set(name, list);
  }
  return [...groups.entries()]
    .map(([name, items]) => ({
      category: name,
      rows: items.slice().sort((a, b) => warehouseBand(a) - warehouseBand(b) || a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => {
      if (a.category === UNCATEGORISED) return 1;
      if (b.category === UNCATEGORISED) return -1;
      return a.category.localeCompare(b.category);
    });
}

export type WarehouseRowInput = {
  skuId: string;
  name: string;
  baseUnit: string | null;
  category?: string | null;
  onHand: number;
  reorderBelow: number | null;
  phaseOut?: boolean;
  packs: PackSize[];
};

export type WarehouseRow = WarehouseRowInput & {
  reorder: boolean;
  step: PackSize;
  amount: string;
};

export function toWarehouseRow(input: WarehouseRowInput): WarehouseRow {
  const step = adjustStep(input.packs);
  return {
    ...input,
    reorder: warehouseReorderSignal(input),
    step,
    amount: naturalAmount(input.onHand, input.packs, input.baseUnit),
  };
}

export function dupontGlanceStatus(rows: { reorder: boolean }[]): "ok" | "reorder" {
  return rows.some((row) => row.reorder) ? "reorder" : "ok";
}

/** Dupont on-hand is the ledger sum for this item in this mode. */
export function dupontOnHand(
  rows: { sku_id: string; location: string; delta_base: number; is_sandbox: boolean }[],
  skuId: string,
  practice: boolean,
): number {
  return rows
    .filter((row) => row.is_sandbox === practice && row.sku_id === skuId && row.location === "dupont")
    .reduce((sum, row) => sum + Number(row.delta_base), 0);
}
export function isDupontStock(source: string | null | undefined): boolean {
  return source !== "grocery";
}

/** The low-stock warning stays up until the count is fixed or something is on the way. */
export function warehouseWarningVisible(reorder: boolean, onTheWay: number): boolean {
  return reorder && onTheWay <= 0;
}
