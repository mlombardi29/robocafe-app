import { describe, expect, it } from "vitest";
import { bestOfCluster, findDuplicateClusters, startMinute, type SessionDupRow } from "./duplicateSessions";

function row(partial: Partial<SessionDupRow> & Pick<SessionDupRow, "id">): SessionDupRow {
  return {
    site_id: "site-a",
    person_id: "tech-a",
    service_date: "2026-11-01",
    start_at: "2026-11-01T14:00:00.000Z",
    end_at: "2026-11-01T15:00:00.000Z",
    status: "completed",
    created_at: "2026-11-01T14:00:00.000Z",
    ...partial,
  };
}

describe("duplicateSessions", () => {
  it("keeps the completed longer visit over a shorter open twin", () => {
    const keep = bestOfCluster([
      row({ id: "short", status: "open", end_at: "2026-11-01T14:20:00.000Z" }),
      row({ id: "long", status: "completed", end_at: "2026-11-01T16:00:00.000Z" }),
    ]);
    expect(keep.id).toBe("long");
  });

  it("clusters identical start minutes as same-start duplicates", () => {
    const clusters = findDuplicateClusters([
      row({ id: "a", created_at: "2026-11-01T14:00:00.000Z" }),
      row({ id: "b", created_at: "2026-11-01T14:10:00.000Z", end_at: "2026-11-01T14:30:00.000Z" }),
    ]);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].reason).toBe("same-start");
    expect(clusters[0].keepId).toBe("a");
    expect(clusters[0].voidIds).toEqual(["b"]);
  });

  it("clusters different starts saved within three minutes as a race window", () => {
    const clusters = findDuplicateClusters([
      row({
        id: "first",
        start_at: "2026-11-01T14:00:00.000Z",
        created_at: "2026-11-01T14:00:00.000Z",
        end_at: "2026-11-01T15:00:00.000Z",
      }),
      row({
        id: "second",
        start_at: "2026-11-01T14:01:00.000Z",
        created_at: "2026-11-01T14:00:45.000Z",
        end_at: "2026-11-01T14:20:00.000Z",
      }),
    ]);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].reason).toBe("race-window");
    expect(clusters[0].keepId).toBe("first");
    expect(clusters[0].voidIds).toEqual(["second"]);
  });

  it("treats the same instant as one minute across offsets and missing seconds", () => {
    const minute = startMinute("2026-11-01T14:00:00.000Z");
    expect(minute).not.toBeNull();
    expect(startMinute("2026-11-01T14:00Z")).toBe(minute);
    expect(startMinute("2026-11-01T14:00:59.999Z")).toBe(minute);
    expect(startMinute("2026-11-01T09:00:30-05:00")).toBe(minute);
    expect(startMinute("2026-11-01T10:00:00-04:00")).toBe(minute);
    expect(startMinute("2026-11-01 14:00:00+00")).toBe(minute);
    const clusters = findDuplicateClusters([
      row({ id: "z", start_at: "2026-11-01T14:00:00.000Z" }),
      row({ id: "short", start_at: "2026-11-01T14:00Z", created_at: "2026-11-01T15:00:00.000Z" }),
      row({ id: "frac", start_at: "2026-11-01T14:00:45.123Z", created_at: "2026-11-01T16:00:00.000Z" }),
      row({ id: "east", start_at: "2026-11-01T09:00:00-05:00", created_at: "2026-11-01T17:00:00.000Z" }),
      row({ id: "edt", start_at: "2026-11-01T10:00:30-04:00", created_at: "2026-11-01T18:00:00.000Z" }),
    ]);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].reason).toBe("same-start");
    expect(clusters[0].voidIds).toHaveLength(4);
  });

  it("keeps a later minute as its own visit", () => {
    const clusters = findDuplicateClusters([
      row({ id: "on-time", start_at: "2026-11-01T14:00:00Z", created_at: "2026-11-01T14:00:00.000Z" }),
      row({ id: "ad-hoc", start_at: "2026-11-01T14:01:00Z", created_at: "2026-11-01T18:00:00.000Z" }),
    ]);
    expect(clusters).toEqual([]);
  });

  it("does not treat the repeated DST hour as the same minute", () => {
    const beforeFallback = startMinute("2026-11-01T01:30:00-04:00");
    const afterFallback = startMinute("2026-11-01T01:30:00-05:00");
    expect(beforeFallback).not.toBe(afterFallback);
    expect(startMinute("2026-11-01T05:30:00Z")).toBe(beforeFallback);
    const clusters = findDuplicateClusters([
      row({ id: "edt", start_at: "2026-11-01T01:30:00-04:00", created_at: "2026-11-01T05:30:00.000Z" }),
      row({ id: "est", start_at: "2026-11-01T01:30:00-05:00", created_at: "2026-11-01T12:00:00.000Z" }),
    ]);
    expect(clusters).toEqual([]);
  });

  it("never clusters an empty or unreadable start", () => {
    expect(startMinute(null)).toBeNull();
    expect(startMinute("")).toBeNull();
    expect(startMinute("   ")).toBeNull();
    expect(startMinute("not a time")).toBeNull();
    expect(startMinute("2026-11-01")).toBeNull();
    expect(startMinute("2026-11-01T14:00:00")).toBeNull();
    expect(
      findDuplicateClusters([
        row({ id: "blank-a", start_at: null, created_at: "2026-11-01T14:00:00.000Z" }),
        row({ id: "blank-b", start_at: "", created_at: "2026-11-01T14:00:10.000Z" }),
        row({ id: "bad-a", start_at: "nope", created_at: "2026-11-01T14:00:20.000Z" }),
        row({ id: "bad-b", start_at: "2026-11-01T14:00:00", created_at: "2026-11-01T14:00:30.000Z" }),
      ]),
    ).toEqual([]);
  });

  it("ignores voided rows and singles", () => {
    expect(
      findDuplicateClusters([
        row({ id: "only" }),
        row({ id: "voided", status: "voided", created_at: "2026-11-01T14:00:10.000Z" }),
      ]),
    ).toEqual([]);
  });
});
