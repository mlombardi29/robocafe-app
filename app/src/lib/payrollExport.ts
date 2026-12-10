/** First Monday this feed will file. Earlier weeks are refused. */
export const FIRST_PAYROLL_WEEK = "2026-12-07";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDay(value: string): boolean {
  return ISO_DAY.test(value);
}

/** Monday in the ISO calendar. The date string is a calendar day, not a clock time. */
export function isMonday(iso: string): boolean {
  if (!isIsoDay(iso)) return false;
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 1;
}

export function addIsoDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

/**
 * Monday of the last week that has already ended.
 * On a Monday, that is the week that ended yesterday.
 */
export function lastFinishedMonday(today: string): string {
  const [year, month, day] = today.split("-").map(Number);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const sinceMonday = dow === 0 ? 6 : dow - 1;
  const thisMonday = addIsoDays(today, -sinceMonday);
  return addIsoDays(thisMonday, -7);
}

/** Latest finished week the feed will accept, or the first week when that is still ahead. */
export function defaultExportWeek(today: string): string {
  const finished = lastFinishedMonday(today);
  return finished >= FIRST_PAYROLL_WEEK ? finished : FIRST_PAYROLL_WEEK;
}
