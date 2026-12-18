import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { torontoNow } from "./dates";
import { CorrectionRequestForm } from "../screens/CorrectionRequestForm";
import {
  PICK_A_TIME,
  correctionDate,
  correctionErrorMessage,
  correctionTimes,
  noteTrackedInput,
  readCorrectionDraft,
  timeCorrectionRow,
} from "./correctionRequest";

function expectClock(iso: string | null, day: string, hhmm: string) {
  expect(iso).toBeTruthy();
  const parts = torontoNow(new Date(iso!));
  expect(parts.today).toBe(day);
  expect(parts.timeLabel).toBe(hhmm);
}

function field(value: string, onBlur?: () => void) {
  return { value, blur: onBlur ?? (() => undefined) };
}

describe("correction request times", () => {
  it("sends 7:10 PM and 8:00 PM on Dec 16 when the date was only prefilled", () => {
    const draft = readCorrectionDraft(
      {
        date: field("2026-12-16"),
        start: field("19:10"),
        end: field("20:00"),
      },
      { date: { current: "" }, start: { current: "" }, end: { current: "" } },
      null,
      "2026-12-16",
    );
    const times = correctionTimes(draft);
    expect(times.ok).toBe(true);
    if (!times.ok) return;
    expectClock(times.requestedStart, "2026-12-16", "19:10");
    expectClock(times.requestedEnd, "2026-12-16", "20:00");
  });

  it("keeps the visit day when the date field is blank", () => {
    expect(correctionDate("", "2026-12-16")).toBe("2026-12-16");
    expect(correctionDate("not-a-date", "2026-12-16")).toBe("2026-12-16");
    const times = correctionTimes({
      date: correctionDate("", "2026-12-16"),
      start: "19:10",
      end: "20:00",
    });
    expect(times.ok).toBe(true);
    if (!times.ok) return;
    expect(times.requestedStart).not.toBeNull();
    expect(times.requestedEnd).not.toBeNull();
  });

  it("uses a date the technician changed", () => {
    expect(correctionDate("2026-12-17", "2026-12-16")).toBe("2026-12-17");
    const times = correctionTimes({ date: "2026-12-17", start: "19:10", end: "20:00" });
    expect(times.ok).toBe(true);
    if (!times.ok) return;
    expectClock(times.requestedStart, "2026-12-17", "19:10");
  });

  it("treats an iOS time with seconds as the same clock time", () => {
    const withSeconds = correctionTimes({ date: "2026-12-16", start: "19:10:00", end: "20:00:00" });
    const plain = correctionTimes({ date: "2026-12-16", start: "19:10", end: "20:00" });
    expect(withSeconds).toEqual(plain);
  });

  it("reads a time iOS commits on blur", () => {
    const start = { value: "", blur() { this.value = "19:10"; } };
    const draft = readCorrectionDraft(
      { date: field("2026-12-16"), start, end: field("20:00") },
      { date: { current: "" }, start: { current: "" }, end: { current: "" } },
      start,
      "2026-12-16",
    );
    expect(draft.start).toBe("19:10");
    const times = correctionTimes(draft);
    expect(times.ok).toBe(true);
    if (!times.ok) return;
    expectClock(times.requestedStart, "2026-12-16", "19:10");
  });

  it("keeps a reported time when blur clears the field", () => {
    const seen = { current: "19:10" };
    noteTrackedInput(seen, "", "blur");
    expect(seen.current).toBe("19:10");
    noteTrackedInput(seen, "", "change");
    expect(seen.current).toBe("");
    noteTrackedInput(seen, "20:00", "change");
    expect(seen.current).toBe("20:00");
  });

  it("keeps a picked time when blur clears the input", () => {
    const start = { value: "19:10", blur() { this.value = ""; } };
    const draft = readCorrectionDraft(
      { date: field("2026-12-16"), start, end: field("20:00") },
      { date: { current: "" }, start: { current: "19:10" }, end: { current: "" } },
      start,
      "2026-12-16",
    );
    expect(draft.start).toBe("19:10");
  });

  it("uses a time an earlier event reported when the input is blank", () => {
    const draft = readCorrectionDraft(
      { date: field("2026-12-16"), start: field(""), end: field("") },
      { date: { current: "" }, start: { current: "19:10" }, end: { current: "20:00" } },
      null,
      "2026-12-16",
    );
    expect(draft).toMatchObject({ date: "2026-12-16", start: "19:10", end: "20:00" });
  });

  it("refuses a request with no new time", () => {
    expect(correctionTimes({ date: "2026-12-16", start: "", end: "" })).toEqual({
      ok: false,
      message: PICK_A_TIME,
    });
    expect(correctionTimes({ date: "2026-12-16", start: "   ", end: "" }).ok).toBe(false);
  });

  it("sends one side when the other is left blank", () => {
    const startOnly = correctionTimes({ date: "2026-12-16", start: "19:10", end: "" });
    const endOnly = correctionTimes({ date: "2026-12-16", start: "", end: "20:00" });
    expect(startOnly.ok).toBe(true);
    expect(endOnly.ok).toBe(true);
    if (!startOnly.ok || !endOnly.ok) return;
    expect(startOnly.requestedStart).not.toBeNull();
    expect(startOnly.requestedEnd).toBeNull();
    expect(endOnly.requestedStart).toBeNull();
    expect(endOnly.requestedEnd).not.toBeNull();
  });

  it("asks for a date when a time was picked and no day is known", () => {
    expect(correctionTimes({ date: "", start: "19:10", end: "" })).toEqual({
      ok: false,
      message: "Pick a date.",
    });
  });

  it("shows the database message as written", () => {
    expect(correctionErrorMessage("There is already a correction waiting for this visit.")).toBe(
      "There is already a correction waiting for this visit.",
    );
    expect(correctionErrorMessage("  That does not change the visit.  ")).toBe("That does not change the visit.");
    expect(correctionErrorMessage("")).toBe("Could not send that request.");
    expect(correctionErrorMessage(null)).toBe("Could not send that request.");
  });

  it("keeps the time_corrections insert columns", () => {
    const times = correctionTimes({ date: "2026-12-16", start: "19:10", end: "20:00" });
    if (!times.ok) throw new Error("expected times");
    const row = timeCorrectionRow({
      sessionId: "session-1",
      requestedBy: "person-1",
      reason: "Time never imputed",
      requestedStart: times.requestedStart,
      requestedEnd: times.requestedEnd,
      idempotencyKey: "key-1",
    });
    expect(Object.keys(row)).toEqual([
      "session_id",
      "requested_by",
      "reason",
      "requested_start",
      "requested_end",
      "idempotency_key",
    ]);
    expect(row.requested_start).not.toBeNull();
    expect(row.requested_end).not.toBeNull();
  });
});

describe("correction request form", () => {
  function html(alreadySent: boolean) {
    const client = new QueryClient();
    return renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client },
        createElement(CorrectionRequestForm, {
          sessionId: "session-1",
          requestedBy: "person-1",
          visitDate: "2026-12-16",
          alreadySent,
        }),
      ),
    );
  }

  it("shows the visit date before the technician edits it", () => {
    const markup = html(false);
    expect(markup).toContain('value="2026-12-16"');
    expect(markup).toContain("Send request");
    expect(markup).not.toContain('disabled=""');
  });

  it("leaves Send disabled after a request was sent", () => {
    const markup = html(true);
    expect(markup).toContain("Request sent.");
    expect(markup).toContain('disabled=""');
  });
});
