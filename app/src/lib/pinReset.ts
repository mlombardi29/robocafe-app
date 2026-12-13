import { pinError } from "../../../supabase/functions/_shared/pinPolicy";

export type PinDraft = {
  personId: string;
  pin: string;
  error: string;
};

export type ResetPinBody = {
  action: "reset_pin";
  person_id: string;
  temp_pin: string;
};

export function openPinDraft(personId: string): PinDraft {
  return { personId, pin: "", error: "" };
}

/** Keep digits only, and drop a previous error while the PIN is being edited. */
export function typePin(draft: PinDraft, raw: string): PinDraft {
  return { personId: draft.personId, pin: raw.replace(/\D/g, "").slice(0, 6), error: "" };
}

export function clearSaved(saved: Record<string, string>, personId: string): Record<string, string> {
  if (!saved[personId]) return saved;
  const next = { ...saved };
  delete next[personId];
  return next;
}

export function pinResetSavedMessage(name: string): string {
  return `Saved. Text this PIN to ${name} privately. They'll pick their own PIN at first sign-in.`;
}

/** Same payload the reset screen already sends. Weak PINs never leave the card. */
export function resetPinRequest(personId: string, rawPin: string): { ok: true; body: ResetPinBody } | { ok: false; error: string } {
  const pin = rawPin.replace(/\D/g, "").slice(0, 6);
  const problem = pinError(pin);
  if (problem) return { ok: false, error: problem };
  return { ok: true, body: { action: "reset_pin", person_id: personId, temp_pin: pin } };
}
