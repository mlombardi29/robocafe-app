/** Stock tab paths, headings, and who can use Dupont warehouse order buttons. */

export const KIOSK_STOCK_PATH = "/inventory";
export const DUPONT_WAREHOUSE_PATH = "/inventory/dupont";

export const STOCK_TABS = [
  { id: "kiosk", label: "Kiosk stock", to: KIOSK_STOCK_PATH },
  { id: "dupont", label: "Dupont warehouse", to: DUPONT_WAREHOUSE_PATH },
] as const;

export type StockTabId = (typeof STOCK_TABS)[number]["id"];

export const KIOSK_STOCK_TITLE = "Kiosk stock";
export const DUPONT_WAREHOUSE_TITLE = "Dupont warehouse";
export const AT_THE_KIOSKS_HEADING = "At the kiosks";
export const AT_THE_KIOSKS_SUB = "Low, out, or OK at each kiosk.";
export const FLAG_KIOSK_HEADING = "Flag a kiosk item";
export const FLAG_KIOSK_SUB = "Pick a kiosk, pick an item, then mark Low, Out, or Restocked.";
export const DUPONT_COUNTS_HEADING = "Dupont warehouse";
export const DUPONT_COUNTS_SUB = "On hand is the Dupont warehouse count. An order on the way does not change it.";

export const WAREHOUSE_COUNT_BUTTONS = ["Correct count", "Took some", "Added some"] as const;
export const WAREHOUSE_ORDER_BUTTONS = ["Reordered, on the way", "Reordered", "Received", "Cancel"] as const;

export function stockTabForPath(path: string): StockTabId {
  return path.startsWith(DUPONT_WAREHOUSE_PATH) ? "dupont" : "kiosk";
}

export function kioskStockSubtitle(practice: boolean): string {
  return practice
    ? "Practice stock. Live counts stay untouched. See and flag kiosk inventory, not Dupont warehouse."
    : "See and flag kiosk inventory. This is not Dupont warehouse.";
}

export function dupontWarehouseSubtitle(practice: boolean): string {
  return practice
    ? "Practice stock. Live counts stay untouched. Update Dupont warehouse counts, not a kiosk."
    : "Update Dupont warehouse counts. This is warehouse inventory, not a kiosk.";
}

/** Warehouse order buttons stay admin-only. Techs still see the on-the-way line. */
export function canManageWarehouseOrders(role: string | null | undefined): boolean {
  return role === "admin";
}
