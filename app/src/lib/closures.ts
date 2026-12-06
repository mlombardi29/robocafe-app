/** A site is closed for every date from startsOn through endsOn, inclusive. */

export type ClosureSpan = {
  siteId: string;
  startsOn: string;
  endsOn: string;
  note?: string | null;
};

export const CLOSED_LABEL = "Building closed, no visit";

export function closedVisitLabel(note: string | null | undefined): string {
  const text = note?.trim();
  return text ? `${CLOSED_LABEL}. ${text}` : CLOSED_LABEL;
}

export function closureFor(closures: ClosureSpan[], siteId: string, date: string): ClosureSpan | null {
  return closures.find((row) => row.siteId === siteId && date >= row.startsOn && date <= row.endsOn) ?? null;
}

/** Walk backward to the last date that was still a visit. Closed dates are skipped. */
export function previousOpenDate(today: string, isOpenDay: (date: string) => boolean, limit = 60): string | null {
  const cursor = new Date(`${today}T00:00:00Z`);
  for (let i = 0; i < limit; i += 1) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    const date = cursor.toISOString().slice(0, 10);
    if (isOpenDay(date)) return date;
  }
  return null;
}
