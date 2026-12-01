import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useAuth } from "./auth";
import { inPractice } from "./lib/access";
import { supabase } from "./lib/supabase";

type ModeName = "live" | "practice";

export function ModeSwitchView({
  mode,
  locked = false,
  busy = false,
  error = "",
  onChoose,
}: {
  mode: ModeName;
  locked?: boolean;
  busy?: boolean;
  error?: string;
  onChoose?: (next: ModeName) => void;
}) {
  function choose(next: ModeName) {
    if (busy || next === mode) return;
    if (locked) return;
    onChoose?.(next);
  }
  return (
    <div className="mb-3">
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-white p-1 ring-1 ring-[var(--line)]" role="group" aria-label="Practice or live">
        <button
          type="button"
          className={`min-h-11 rounded-xl text-base font-semibold ${mode === "live" ? "bg-[var(--accent)] text-white" : "text-[var(--ink)]"} disabled:opacity-50`}
          aria-pressed={mode === "live"}
          disabled={locked || busy}
          onClick={() => choose("live")}
        >
          Live
        </button>
        <button
          type="button"
          className={`min-h-11 rounded-xl text-base font-semibold ${mode === "practice" ? "bg-[var(--accent)] text-white" : "text-[var(--ink)]"} disabled:opacity-50`}
          aria-pressed={mode === "practice"}
          disabled={busy}
          onClick={() => choose("practice")}
        >
          Practice
        </button>
      </div>
      {locked ? <p className="mt-1 text-sm text-stone-600">Trainees stay in practice.</p> : null}
      {error ? <p className="mt-1 text-sm font-medium text-red-700">{error}</p> : null}
    </div>
  );
}

/** Writes people.mode through set_mode. The database, not this screen, decides what is practice. */
export function ModeSwitch() {
  const { profile } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!profile) return null;
  const locked = profile.role === "trainee";
  const mode: ModeName = inPractice(profile.role, profile.mode) ? "practice" : "live";

  async function choose(next: ModeName) {
    if (locked) {
      setError("Trainees stay in practice.");
      return;
    }
    setBusy(true);
    setError("");
    const { error: rpcError } = await supabase.rpc("set_mode", { p_mode: next });
    setBusy(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    await queryClient.invalidateQueries();
  }

  return <ModeSwitchView mode={mode} locked={locked} busy={busy} error={error} onChoose={(next) => void choose(next)} />;
}
