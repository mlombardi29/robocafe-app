import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../auth";
import { loadShowDays, loadSiteClosures, loadSites, toClosureSpans } from "../data";
import { inPractice } from "../lib/access";
import { torontoNow } from "../lib/dates";
import { closedVisitLabel } from "../lib/closures";
import { formatPlanDay, upcomingServiceDays, type PlanSite, type ShowDay } from "../lib/homePlan";
import { CLOSURES_KEY } from "../lib/queryKeys";
import { turnedOff } from "../lib/rpcError";
import { SITES_KEY } from "../lib/queryKeys";
import { supabase } from "../lib/supabase";
import { BackLink, Button, Card, ErrorText, PageSkeleton, Screen, Title, inputClass } from "../ui";
import { CoveragePage } from "./Coverage";

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const DAY_LABEL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type RosterRow = { weekday: number; person_id: string | null; goes_by: string | null };

export function SchedulePage() {
  const { profile } = useAuth();
  const clock = torontoNow();
  const practice = profile ? inPractice(profile.role, profile.mode) : false;
  const sites = useQuery({ queryKey: SITES_KEY, enabled: Boolean(profile), queryFn: loadSites });
  const closuresQuery = useQuery({
    queryKey: [...CLOSURES_KEY, practice],
    enabled: Boolean(profile),
    queryFn: () => loadSiteClosures(practice),
  });
  const shows = useQuery({
    queryKey: ["shows", clock.today],
    enabled: Boolean(profile),
    queryFn: () => loadShowDays(clock.today),
  });
  const roster = useQuery({
    queryKey: ["weekly-roster", profile?.id],
    enabled: Boolean(profile),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("weekly_roster");
      if (error) throw error;
      return (data ?? []) as RosterRow[];
    },
  });
  const visible = (sites.data ?? []).filter((site) => site.is_sandbox === practice && site.active);
  const planSites: PlanSite[] = visible.map((site) => ({
    id: site.id,
    shortName: site.short_name,
    name: site.name,
    cadence: site.cadence,
    active: site.active,
  }));
  const showDays: ShowDay[] = (shows.data ?? []).map((row) => ({
    siteId: row.site_id,
    date: row.date,
    status: row.status ?? null,
  }));
  const closures = toClosureSpans(closuresQuery.data ?? []);
  const [whoOpen, setWhoOpen] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const location = useLocation();
  const upcoming = upcomingServiceDays(planSites, clock.today, showDays, showMore ? 14 : 7, closures);
  const hasMore = !showMore && upcomingServiceDays(planSites, clock.today, showDays, 14, closures).length > upcoming.length;
  const groups = new Map<string, typeof upcoming>();
  for (const stop of upcoming) groups.set(stop.date, [...(groups.get(stop.date) ?? []), stop]);
  const byDay = new Map((roster.data ?? []).map((row) => [row.weekday, row.goes_by]));
  const rosterOff = turnedOff(roster.error as { code?: string; message?: string } | null, "weekly_roster");

  useEffect(() => {
    if (location.hash !== "#coverage") return;
    document.getElementById("coverage")?.scrollIntoView({ block: "start" });
  }, [location.hash]);

  return (
    <Screen>
      <Title sub="Coverage, then the next week of service days.">Schedule</Title>
      <div id="coverage">
        <CoveragePage bare />
      </div>
      <div className="mt-4 grid gap-2">
        <Link to="/history" className="flex min-h-14 items-center justify-between rounded-2xl bg-white px-4 text-lg font-semibold shadow-sm ring-1 ring-black/5">
          <span>Past visits</span>
          <span aria-hidden="true">›</span>
        </Link>
        <Link to="/time" className="flex min-h-14 items-center justify-between rounded-2xl bg-white px-4 text-lg font-semibold shadow-sm ring-1 ring-black/5">
          <span>Hours and corrections</span>
          <span aria-hidden="true">›</span>
        </Link>
      </div>
      <section className="mt-8">
        <button
          type="button"
          className="flex min-h-12 w-full items-center justify-between rounded-2xl bg-white px-4 text-left text-lg font-semibold shadow-sm ring-1 ring-black/5"
          aria-expanded={whoOpen}
          onClick={() => setWhoOpen((open) => !open)}
        >
          <span>Who is on</span>
          <span className="text-sm font-semibold text-[var(--accent)]">{whoOpen ? "Hide" : "Show"}</span>
        </button>
        {whoOpen ? (
          <div className="mt-2">
            {profile?.role === "admin" ? (
              <Link to="/admin/schedule" className="mb-2 inline-flex min-h-12 items-center text-base font-semibold text-[var(--accent)]">Edit</Link>
            ) : null}
            {roster.isLoading ? <p className="text-stone-600">Loading…</p> : null}
            {rosterOff ? <p className="text-stone-600">Weekly schedule is not available yet.</p> : null}
            {!roster.isLoading && !rosterOff ? (
              <Card>
                <ul className="grid gap-2">
                  {DAY_ORDER.map((weekday, index) => (
                    <li key={weekday} className={`flex min-h-10 items-center justify-between gap-3 rounded-xl px-2 ${index % 2 === 0 ? "bg-stone-100/80" : ""}`}>
                      <span className="text-stone-600">{DAY_LABEL[weekday]}</span>
                      <span className="font-semibold">{byDay.get(weekday) || "No one yet"}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}
          </div>
        ) : null}
      </section>
      <section className="mt-8">
        <h2 className="mb-2 text-xl font-semibold">Coming up</h2>
        {sites.isLoading && !sites.data ? <PageSkeleton /> : null}
        {!sites.isLoading && groups.size === 0 ? (
          <p className="text-stone-600">{showMore ? "Nothing on the schedule in the next two weeks." : "Nothing on the schedule this week."}</p>
        ) : null}
        <div className="grid gap-3">
          {[...groups.entries()].map(([date, stops]) => (
            <div key={date} className="rounded-3xl border-l-4 border-l-[var(--accent)] bg-white p-4 shadow-sm ring-1 ring-black/5">
              <p className="text-sm font-semibold uppercase tracking-wide text-[var(--accent)]">{formatPlanDay(date)}</p>
              <ul className="mt-2 grid gap-2">
                {stops.map((stop) =>
                  stop.closed ? (
                    <li key={stop.siteId} className="min-h-12">
                      <p className="text-lg font-semibold">{stop.shortName}</p>
                      <p className="text-sm font-medium text-stone-700">{closedVisitLabel(stop.note)}</p>
                    </li>
                  ) : date === clock.today ? (
                    <li key={stop.siteId}>
                      <Link to={`/service/${stop.siteId}`} className="flex min-h-12 items-center justify-between text-lg font-semibold">
                        <span>{stop.shortName}</span>
                        <span className="text-sm font-semibold text-[var(--accent)]">Open</span>
                      </Link>
                    </li>
                  ) : (
                    <li key={stop.siteId} className="flex min-h-12 items-center text-lg font-semibold">
                      {stop.shortName}
                    </li>
                  ),
                )}
              </ul>
            </div>
          ))}
        </div>
        {hasMore ? (
          <button
            type="button"
            className="mt-3 flex min-h-12 w-full items-center justify-center rounded-2xl bg-white text-base font-semibold text-[var(--accent)] ring-1 ring-[var(--accent)]"
            onClick={() => setShowMore(true)}
          >
            Show more
          </button>
        ) : null}
      </section>
    </Screen>
  );
}

export function WeeklySchedulePage() {
  const queryClient = useQueryClient();
  const [picks, setPicks] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const people = useQuery({
    queryKey: ["weekly-people"],
    queryFn: async () => {
      const { data, error: queryError } = await supabase.from("people").select("id, goes_by").eq("active", true).order("goes_by");
      if (queryError) throw new Error(queryError.message);
      return (data ?? []) as { id: string; goes_by: string }[];
    },
  });
  const days = useQuery({
    queryKey: ["weekly-assignments"],
    queryFn: async () => {
      const { data, error: queryError } = await supabase.from("weekly_assignments").select("weekday, person_id").order("weekday");
      if (queryError) throw new Error(queryError.message);
      return (data ?? []) as { weekday: number; person_id: string | null }[];
    },
  });

  useEffect(() => {
    if (!days.data) return;
    const next: Record<number, string> = {};
    for (const row of days.data) next[row.weekday] = row.person_id ?? "";
    setPicks(next);
  }, [days.data]);

  async function save() {
    setBusy(true);
    setError("");
    for (const weekday of DAY_ORDER) {
      const { error: saveError } = await supabase.from("weekly_assignments").upsert(
        { weekday, person_id: picks[weekday] || null },
        { onConflict: "weekday" },
      );
      if (saveError) {
        setBusy(false);
        setError(saveError.message);
        return;
      }
    }
    setBusy(false);
    await queryClient.invalidateQueries({ queryKey: ["weekly-roster"] });
    await queryClient.invalidateQueries({ queryKey: ["weekly-assignments"] });
  }

  return (
    <Screen>
      <BackLink to="/admin">Admin</BackLink>
      <Title sub="The same person each week. Coverage is a one-day change and stays on its own page.">Weekly schedule</Title>
      {days.isLoading ? <p className="text-stone-600">Loading…</p> : null}
      <Card>
        <div className="grid gap-3">
          {DAY_ORDER.map((weekday) => (
            <label key={weekday} className="block">
              <span className="mb-1 block text-sm font-medium text-stone-600">{DAY_LABEL[weekday]}</span>
              <select
                className={inputClass}
                value={picks[weekday] ?? ""}
                onChange={(event) => setPicks((current) => ({ ...current, [weekday]: event.target.value }))}
              >
                <option value="">No one yet</option>
                {(people.data ?? []).map((person) => (
                  <option key={person.id} value={person.id}>{person.goes_by}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <Button className="mt-4 w-full" disabled={busy || days.isLoading} onClick={() => void save()}>
          {busy ? "Saving…" : "Save schedule"}
        </Button>
      </Card>
      <ErrorText>{error || (days.error instanceof Error ? days.error.message : "")}</ErrorText>
    </Screen>
  );
}
