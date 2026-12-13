import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PeopleCards, type ManagedPerson } from "../screens/PeopleCards";
import {
  clearSaved,
  openPinDraft,
  pinResetSavedMessage,
  resetPinRequest,
  typePin,
  type PinDraft,
} from "./pinReset";

const people: ManagedPerson[] = [
  { id: "kajsa", full_name: "Kajsa Example", goes_by: "Kajsa", role: "tech", active: true },
  { id: "peter", full_name: "Peter Example", goes_by: "Peter", role: "admin", active: true },
];

const idle = {
  people,
  draft: null as PinDraft | null,
  saved: {} as Record<string, string>,
  busy: false,
  onBegin: () => undefined,
  onPin: () => undefined,
  onSave: () => undefined,
  onCancel: () => undefined,
  onUnlock: () => undefined,
  onDeactivate: () => undefined,
};

function cardHtml(html: string, id: string): string {
  const marker = `data-person="${id}"`;
  const start = html.indexOf(marker);
  const next = html.indexOf('data-person="', start + marker.length);
  return html.slice(start, next === -1 ? undefined : next);
}

describe("reset PIN from one person's card", () => {
  it("rejects weak and short PINs and does not build a reset", () => {
    for (const pin of ["1234", "12345", "123456"]) {
      const result = resetPinRequest("kajsa", pin);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/easy/);
    }
    for (const pin of ["1111", "0000", "999999"]) {
      const result = resetPinRequest("kajsa", pin);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/same digit/);
    }
    const short = resetPinRequest("kajsa", "12a4");
    expect(short.ok).toBe(false);
    if (!short.ok) expect(short.error).toMatch(/4 to 6/);
  });

  it("sends the reset for that person only", () => {
    const kajsa = resetPinRequest("kajsa", "4821");
    const peter = resetPinRequest("peter", "48219");
    expect(kajsa).toEqual({ ok: true, body: { action: "reset_pin", person_id: "kajsa", temp_pin: "4821" } });
    expect(peter).toEqual({ ok: true, body: { action: "reset_pin", person_id: "peter", temp_pin: "48219" } });
  });

  it("keeps the typed PIN on one card and confirms only that person", () => {
    const draft = typePin(openPinDraft("kajsa"), "12a34567");
    expect(draft).toEqual({ personId: "kajsa", pin: "123456", error: "" });
    expect(resetPinRequest(draft.personId, draft.pin).ok).toBe(false);

    const saved = { kajsa: pinResetSavedMessage("Kajsa"), peter: pinResetSavedMessage("Peter") };
    expect(saved.kajsa).toBe("Saved. Text this PIN to Kajsa privately. They'll pick their own PIN at first sign-in.");
    expect(clearSaved(saved, "kajsa")).toEqual({ peter: pinResetSavedMessage("Peter") });
  });

  it("drops the shared PIN box and shows the field, the error, and the confirmation on that card", () => {
    const closed = renderToStaticMarkup(createElement(PeopleCards, idle));
    expect(closed).not.toContain("Temporary PIN for a reset");
    expect(closed).not.toContain("<input");
    expect(cardHtml(closed, "kajsa")).toContain("Reset PIN");
    expect(cardHtml(closed, "peter")).toContain("Reset PIN");

    const rejected = renderToStaticMarkup(
      createElement(PeopleCards, {
        ...idle,
        draft: { personId: "kajsa", pin: "1234", error: "That PIN is too easy to guess." },
      }),
    );
    const kajsa = cardHtml(rejected, "kajsa");
    const peter = cardHtml(rejected, "peter");
    expect(kajsa).toContain("Temporary PIN for Kajsa (4 to 6 digits)");
    expect(kajsa).toContain("value=\"1234\"");
    expect(kajsa).toContain("That PIN is too easy to guess.");
    expect(kajsa).toContain("Save PIN");
    expect(peter).not.toContain("<input");
    expect(peter).not.toContain("too easy");

    const confirmed = renderToStaticMarkup(
      createElement(PeopleCards, {
        ...idle,
        saved: { kajsa: pinResetSavedMessage("Kajsa") },
      }),
    );
    const kajsaSaved = cardHtml(confirmed, "kajsa");
    expect(kajsaSaved).toContain("Saved. Text this PIN to Kajsa privately.");
    expect(kajsaSaved).toContain("pick their own PIN at first sign-in.");
    expect(kajsaSaved).toContain("role=\"status\"");
    expect(cardHtml(confirmed, "peter")).not.toContain("Text this PIN");
    expect(confirmed).not.toContain("<input");
  });
});
