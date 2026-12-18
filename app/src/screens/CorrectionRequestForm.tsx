import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  correctionErrorMessage,
  correctionTimes,
  noteTrackedInput,
  readCorrectionDraft,
  timeCorrectionRow,
} from "../lib/correctionRequest";
import { createPendingGate, runPending } from "../lib/pendingAction";
import { spansOverSixHours } from "../lib/timeRange";
import { supabase } from "../lib/supabase";
import { Button, ErrorText, Field, inputClass } from "../ui";

/** Remember input events React does not surface for iOS time and date fields. */
function useTrackedInput() {
  const ref = useRef<HTMLInputElement>(null);
  const seen = useRef("");
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const note = (event: Event) => noteTrackedInput(seen, element.value, event.type);
    noteTrackedInput(seen, element.value, "mount");
    element.addEventListener("change", note);
    element.addEventListener("input", note);
    element.addEventListener("blur", note);
    return () => {
      element.removeEventListener("change", note);
      element.removeEventListener("input", note);
      element.removeEventListener("blur", note);
    };
  }, [ref]);
  return { ref, seen };
}

export function CorrectionRequestForm({
  sessionId,
  requestedBy,
  visitDate,
  warnIfLong = false,
  alreadySent = false,
  onSent,
}: {
  sessionId: string;
  requestedBy: string;
  visitDate: string;
  warnIfLong?: boolean;
  alreadySent?: boolean;
  onSent?: () => void;
}) {
  const queryClient = useQueryClient();
  const pendingGate = useRef(createPendingGate()).current;
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentLocal, setSentLocal] = useState(false);
  const date = useTrackedInput();
  const start = useTrackedInput();
  const end = useTrackedInput();
  const sent = alreadySent || sentLocal;

  function remember(element: HTMLInputElement | null, seen: { current: string }) {
    if (!element?.value.trim()) return;
    seen.current = element.value;
  }

  function rememberFocused() {
    const active = document.activeElement;
    if (!(active instanceof HTMLInputElement)) return;
    if (active === date.ref.current) remember(active, date.seen);
    if (active === start.ref.current) remember(active, start.seen);
    if (active === end.ref.current) remember(active, end.seen);
  }

  async function send() {
    if (sent) return;
    await runPending(pendingGate, (key) => setBusy(key !== ""), "send", async () => {
      rememberFocused();
      const trimmed = reason.trim();
      if (!requestedBy || trimmed.length < 3) {
        setError("Say what should change.");
        return;
      }
      const active = document.activeElement instanceof HTMLInputElement ? document.activeElement : null;
      const draft = readCorrectionDraft(
        { date: date.ref.current, start: start.ref.current, end: end.ref.current },
        { date: date.seen, start: start.seen, end: end.seen },
        active,
        visitDate,
      );
      const times = correctionTimes(draft);
      if (!times.ok) {
        setError(times.message);
        return;
      }
      if (warnIfLong && spansOverSixHours(times.requestedStart, times.requestedEnd)) {
        const ok = window.confirm("That corrected time is over 6 hours. Check AM/PM before sending.");
        if (!ok) return;
      }
      setError("");
      const { error: insertError } = await supabase.from("time_corrections").insert(timeCorrectionRow({
        sessionId,
        requestedBy,
        reason: trimmed,
        requestedStart: times.requestedStart,
        requestedEnd: times.requestedEnd,
        idempotencyKey: crypto.randomUUID(),
      }));
      if (insertError) {
        setError(correctionErrorMessage(insertError.message));
        return;
      }
      setSentLocal(true);
      onSent?.();
      await queryClient.invalidateQueries({ queryKey: ["my-time"] });
      await queryClient.invalidateQueries({ queryKey: ["my-corrections"] });
    });
  }

  return (
    <>
      {sent ? <p className="mt-2 text-sm font-medium text-emerald-800">Request sent.</p> : null}
      <Field label="What should change?">
        <textarea
          className={`${inputClass} min-h-24 py-3`}
          value={reason}
          disabled={sent}
          onChange={(event) => setReason(event.target.value)}
        />
      </Field>
      <Field label="Date">
        <input
          ref={date.ref}
          className={inputClass}
          type="date"
          defaultValue={visitDate}
          disabled={sent}
        />
      </Field>
      <Field label="Requested start">
        <input ref={start.ref} className={inputClass} type="time" defaultValue="" disabled={sent} />
      </Field>
      <Field label="Requested end">
        <input ref={end.ref} className={inputClass} type="time" defaultValue="" disabled={sent} />
      </Field>
      <Button
        disabled={busy || sent}
        onPointerDown={rememberFocused}
        onClick={() => void send()}
      >
        {busy ? "Sending" : "Send request"}
      </Button>
      <ErrorText>{error}</ErrorText>
    </>
  );
}
