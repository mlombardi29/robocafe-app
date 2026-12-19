/**
 * View filter for the admin weekly pay screen.
 *
 * It does not change a saved pay run, the mark-paid submit, or pay math.
 * Callers filter the lines they display, then total those lines with the
 * existing pay helpers. Amounts are never split across kiosks.
 *
 * - All shows every line, including a warehouse pickup.
 * - A shift matches its one kiosk.
 * - A milk run or reimbursement matches when any of its kiosks is checked.
 *   The whole amount is included once.
 * - A reimbursement saved for every kiosk matches any non-empty selection, once.
 * - A warehouse pickup has no kiosk, so it stays hidden until All is checked.
 * - An empty selection matches nothing.
 */

import type { SitePick } from "./charges";

export type PayLineSites = {
  siteIds: string[];
  /** Charge saved with all kiosks. The amount is still one charge. */
  allSites?: boolean;
  /** No kiosk on the line (a warehouse pickup, or a trip with none recorded). */
  unsited?: boolean;
};

export const PAY_SITE_FILTER_NOTE =
  "A line that names several kiosks, or every kiosk, is included in full and counted once. Warehouse pickups have no kiosk, so they show only when All is checked. Pay and Not yet paid stay locked until All is checked. Check All to mark this week paid.";

/** True when this line belongs on the pay screen for the checked kiosks. */
export function payLineVisible(line: PayLineSites, pick: SitePick): boolean {
  if (pick.all) return true;
  if (pick.siteIds.length === 0) return false;
  if (line.unsited) return false;
  if (line.allSites) return true;
  const selected = new Set(pick.siteIds);
  return line.siteIds.some((id) => selected.has(id));
}

/** Names for the line. Empty when the line has no kiosk. */
export function paySiteLabel(line: PayLineSites, nameFor: (id: string) => string): string {
  if (line.unsited) return "";
  if (line.allSites) return "All kiosks";
  return line.siteIds.map((id) => nameFor(id).trim()).filter(Boolean).join(", ");
}

/**
 * Kiosks for a trip on the pay screen.
 * No recorded kiosk means the trip is unsited (warehouse pickups are).
 */
export function tripPaySites(siteIds: string[]): PayLineSites {
  const ids = [...new Set(siteIds.filter(Boolean))];
  if (ids.length === 0) return { siteIds: [], unsited: true };
  return { siteIds: ids };
}

export type ChargeSiteSource = {
  site_id?: string | null;
  all_sites?: boolean;
  charge_sites?: { site_id: string }[] | null;
  trip_log_id?: string | null;
};

/**
 * Kiosks for a reimbursement.
 * A milk-run charge keeps the trip's kiosks. An older row with no kiosk was
 * "All kiosks". A named list matches any checked kiosk and still pays once.
 */
export function chargePaySites(charge: ChargeSiteSource, tripSiteIds: string[]): PayLineSites {
  if (charge.trip_log_id) return tripPaySites(tripSiteIds);
  if (charge.all_sites) return { siteIds: [], allSites: true };
  const linked = [...new Set((charge.charge_sites ?? []).map((row) => row.site_id).filter(Boolean))];
  if (linked.length > 0) return { siteIds: linked };
  if (charge.site_id) return { siteIds: [charge.site_id] };
  return { siteIds: [], allSites: true };
}
