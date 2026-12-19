import { del, get, set } from "idb-keyval";
import {
  assessFreshStart,
  freshStartErrorMessage,
  queuedVisitId,
  withoutQueuedPause,
  withoutRetiredVisit,
} from "./freshPractice";
import type { CompletionWrite } from "./queue";
import { outcomeFromEndUpdate, queueAfterFailure, retriesSyncError } from "./serviceFlow";
import { acceptStartResult, photoAuditArgMissing, startRequest, withoutPhotoArg } from "./startRequest";
import { supabase } from "./supabase";

export type FlushResult = {
  ok: boolean;
  error: string | null;
  retry: boolean;
  failedKind: SyncJob["kind"] | null;
};

export type SyncJob =
  | { kind: "completion"; write: CompletionWrite; stepKey: string }
  | { kind: "start"; id: string; siteId: string; start: string; estimated: boolean; photoAudit?: boolean; serviceDate?: string }
  | { kind: "end"; id: string; end: string }
  | { kind: "milk"; id: string; action: "start" | "done"; reason: string | null }
  | { kind: "complete"; id: string; end: string | null; estimate: string | null };

const QUEUE = "kioskops-queue";

export async function readQueue(): Promise<SyncJob[]> {
  return (await get<SyncJob[]>(QUEUE)) ?? [];
}

export function enqueue(job: SyncJob): Promise<void> {
  return exclusive(() => appendJob(job));
}

export async function rememberVisit(siteId: string, value: unknown): Promise<void> {
  await set(`kioskops-visit:${siteId}`, value);
}

export async function recallVisit<T>(siteId: string): Promise<T | undefined> {
  return get<T>(`kioskops-visit:${siteId}`);
}

export async function forgetVisit(siteId: string): Promise<void> {
  await del(`kioskops-visit:${siteId}`);
}

export async function stableKey(sessionId: string, itemId: string): Promise<string> {
  const storeKey = `kioskops-idem:${sessionId}:${itemId}`;
  const existing = await get<string>(storeKey);
  if (existing) return existing;
  const created = crypto.randomUUID();
  await set(storeKey, created);
  return created;
}

const emptyFlush: FlushResult = { ok: true, error: null, retry: false, failedKind: null };
let chain: Promise<void> = Promise.resolve();

/** One queue read-modify-write at a time, so two taps cannot erase each other. */
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const run = chain.then(work, work);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function appendJob(job: SyncJob): Promise<void> {
  const queue = await readQueue();
  queue.push(job);
  await set(QUEUE, queue);
}

export type FreshStartResult = {
  ok: boolean;
  message: string;
  sessionId: string | null;
};

/** Sync first. On success, set the old practice visit aside and drop only its queued saves. */
export function startFreshPractice(
  retiredId: string,
  newId: string,
  start: string,
  serviceDate?: string | null,
): Promise<FreshStartResult> {
  return exclusive(() => runFreshPractice(retiredId, newId, start, serviceDate));
}

async function runFreshPractice(
  retiredId: string,
  newId: string,
  start: string,
  serviceDate?: string | null,
): Promise<FreshStartResult> {
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  if (!online) {
    return { ok: false, message: assessFreshStart(false, false, 0).message, sessionId: null };
  }
  const first = await runFlush();
  let retiredLeft = (await readQueue()).filter((job) => queuedVisitId(job) === retiredId).length;
  if (first.ok && retiredLeft > 0) {
    const second = await runFlush();
    retiredLeft = (await readQueue()).filter((job) => queuedVisitId(job) === retiredId).length;
    const gate = assessFreshStart(true, second.ok, retiredLeft);
    if (!gate.proceed) return { ok: false, message: gate.message, sessionId: null };
  } else {
    const gate = assessFreshStart(true, first.ok, retiredLeft);
    if (!gate.proceed) return { ok: false, message: gate.message, sessionId: null };
  }

  const { data, error } = await supabase.rpc(
    "start_fresh_practice",
    serviceDate
      ? { p_session: retiredId, p_new_id: newId, p_start: start, p_service_date: serviceDate }
      : { p_session: retiredId, p_new_id: newId, p_start: start },
  );
  if (error) {
    return { ok: false, message: freshStartErrorMessage(error.message, error.code), sessionId: null };
  }
  const sessionId = data && typeof data === "object" && "id" in data && typeof data.id === "string" ? data.id : newId;
  const queued = await readQueue();
  await set(QUEUE, withoutRetiredVisit(queued, retiredId));
  return { ok: true, message: "", sessionId };
}

/** Clear the clock-out with the same update pause uses. A failed update keeps any queued pause. */
export function resumeVisit(sessionId: string): Promise<{ ok: boolean; error: string | null }> {
  return exclusive(() => runResume(sessionId));
}

async function runResume(sessionId: string): Promise<{ ok: boolean; error: string | null }> {
  const queued = await readQueue();
  await set(QUEUE, withoutQueuedPause(queued, sessionId));
  try {
    const { data, error } = await supabase
      .from("service_sessions")
      .update({ end_at: null })
      .eq("id", sessionId)
      .select("id");
    const outcome = outcomeFromEndUpdate(data ?? null, error?.message ?? null);
    if (!outcome.ok) {
      await set(QUEUE, queued);
      return { ok: false, error: outcome.message };
    }
    return { ok: true, error: null };
  } catch (err) {
    await set(QUEUE, queued);
    return { ok: false, error: err instanceof Error ? err.message : "Could not resume." };
  }
}

export function flushQueue(): Promise<FlushResult> {
  return exclusive(() => runFlush());
}

/** Queue one save and flush after it, so the result belongs to this save. */
export function enqueueAndFlush(job: SyncJob): Promise<FlushResult> {
  return exclusive(async () => {
    await appendJob(job);
    return runFlush();
  });
}

async function runFlush(): Promise<FlushResult> {
  const queue = await readQueue();
  for (let index = 0; index < queue.length; index += 1) {
    const job = queue[index];
    if (!job) continue;
    try {
      await runJob(job);
    } catch (err) {
      const retry = !(err instanceof SyncRejected);
      const message = err instanceof Error ? err.message : "Could not sync.";
      await set(QUEUE, queueAfterFailure(queue, index, retry));
      return { ok: false, error: message, retry, failedKind: job.kind };
    }
  }
  await set(QUEUE, []);
  return emptyFlush;
}

class SyncRejected extends Error {}

async function runJob(job: SyncJob): Promise<void> {
  if (job.kind === "start") {
    const asked = startRequest(job);
    let { data, error } = await supabase.rpc("start_session", asked);
    let grandfathered = false;
    if (error && job.photoAudit && photoAuditArgMissing(error)) {
      const fallback = await supabase.rpc("start_session", withoutPhotoArg(asked));
      data = fallback.data;
      error = fallback.error;
      grandfathered = !fallback.error;
    }
    if (error) throw new Error(error.message);
    if (!acceptStartResult(Boolean(job.photoAudit) && !grandfathered, data as { checklist_snapshot?: { photo_audit?: { required?: boolean } } | null } | null)) {
      throw new Error("Could not record photo-audit eligibility.");
    }
    return;
  }
  if (job.kind === "completion") {
    const { error } = await supabase.rpc("save_completion", {
      p_session: job.write.sessionId,
      p_item: job.write.itemId,
      p_state: job.write.state,
      p_value: job.write.value,
      p_note: job.write.note,
      p_override_reason: job.write.overrideReason,
      p_rev: job.write.clientRev,
      p_key: job.write.idempotencyKey,
      p_step: job.stepKey,
    });
    if (error) throw new Error(error.message);
    return;
  }
  if (job.kind === "end") {
    const { data, error } = await supabase
      .from("service_sessions")
      .update({ end_at: job.end })
      .eq("id", job.id)
      .select("id");
    const outcome = outcomeFromEndUpdate(data ?? null, error?.message ?? null);
    if (!outcome.ok) {
      if (outcome.retry) throw new Error(outcome.message);
      throw new SyncRejected(outcome.message);
    }
    return;
  }
  if (job.kind === "milk") {
    const { error } = await supabase.rpc("set_milk_clean", {
      p_id: job.id,
      p_action: job.action,
      p_override_reason: job.reason,
    });
    if (error) {
      if (!retriesSyncError(error.code, error.message)) throw new SyncRejected(error.message);
      throw new Error(error.message);
    }
    return;
  }
  const { error } = await supabase.rpc("complete_session", {
    p_id: job.id,
    p_end: job.end,
    p_start_estimate: job.estimate,
  });
  if (error) throw new Error(error.message);
}

export function watchSync(): () => void {
  const kick = () => {
    void flushQueue();
  };
  window.addEventListener("online", kick);
  document.addEventListener("visibilitychange", kick);
  const timer = window.setInterval(kick, 5000);
  kick();
  return () => {
    window.removeEventListener("online", kick);
    document.removeEventListener("visibilitychange", kick);
    window.clearInterval(timer);
  };
}
