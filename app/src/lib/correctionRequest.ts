import { instantOnTorontoDay } from "./dates";

export const PICK_A_TIME = "Pick a new start or end time.";
export const PICK_A_DATE = "Pick a date.";

type ClockField = { value: string; blur: () => void };
type Remembered = { current: string };

/** HH:MM from a time input. iOS sometimes appends seconds. */
export function clockValue(value: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return "";
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return "";
  if (hour > 23 || minute > 59) return "";
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** The day the date field is showing. A blank field keeps the visit day. */
export function correctionDate(shown: string, visitDate: string): string {
  const picked = shown.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(picked)) return picked;
  return visitDate.trim();
}

/**
 * Read a time or date after iOS has committed the picker.
 * A blur that clears the field keeps the value that was already showing.
 */
export function committedInputValue(element: ClockField | null, active: boolean): string {
  if (!element) return "";
  const before = element.value.trim();
  if (active) element.blur();
  const after = element.value.trim();
  return after || before;
}

/** Prefer the live input. Fall back to a value an earlier event already reported. */
export function pickedValue(committed: string, remembered: string): string {
  return committed.trim() || remembered.trim();
}

/** Store an input event. An empty blur keeps the last reported time. */
export function noteTrackedInput(seen: { current: string }, value: string, eventType: string) {
  if (eventType === "blur" && !value.trim()) return;
  seen.current = value;
}

export function readCorrectionDraft(
  fields: { date: ClockField | null; start: ClockField | null; end: ClockField | null },
  remembered: { date: Remembered; start: Remembered; end: Remembered },
  active: ClockField | null,
  visitDate: string,
): { date: string; start: string; end: string } {
  const read = (element: ClockField | null, seen: Remembered) =>
    pickedValue(committedInputValue(element, element != null && active === element), seen.current);
  return {
    date: correctionDate(read(fields.date, remembered.date), visitDate),
    start: read(fields.start, remembered.start),
    end: read(fields.end, remembered.end),
  };
}

export type CorrectionTimes =
  | { ok: true; requestedStart: string | null; requestedEnd: string | null }
  | { ok: false; message: string };

/** Start and end instants for a time_corrections row. At least one clock time is required. */
export function correctionTimes(input: { date: string; start: string; end: string }): CorrectionTimes {
  const start = clockValue(input.start);
  const end = clockValue(input.end);
  if (!start && !end) return { ok: false, message: PICK_A_TIME };
  const day = input.date.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, message: PICK_A_DATE };
  return {
    ok: true,
    requestedStart: start ? instantOnTorontoDay(day, start) : null,
    requestedEnd: end ? instantOnTorontoDay(day, end) : null,
  };
}

/** Show a database refusal as written. Blank errors get a short fallback. */
export function correctionErrorMessage(message: string | null | undefined): string {
  const text = (message ?? "").trim();
  return text || "Could not send that request.";
}

export type TimeCorrectionInsert = {
  session_id: string;
  requested_by: string;
  reason: string;
  requested_start: string | null;
  requested_end: string | null;
  idempotency_key: string;
};

export function timeCorrectionRow(input: {
  sessionId: string;
  requestedBy: string;
  reason: string;
  requestedStart: string | null;
  requestedEnd: string | null;
  idempotencyKey: string;
}): TimeCorrectionInsert {
  return {
    session_id: input.sessionId,
    requested_by: input.requestedBy,
    reason: input.reason,
    requested_start: input.requestedStart,
    requested_end: input.requestedEnd,
    idempotency_key: input.idempotencyKey,
  };
}
