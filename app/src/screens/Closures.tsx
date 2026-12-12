import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useAuth } from "../auth";
import { loadSiteClosures, loadSites } from "../data";
import { inPractice } from "../lib/access";
import { closedVisitLabel } from "../lib/closures";
import { CLOSURES_KEY, SITES_KEY } from "../lib/queryKeys";
import { NOT_TURNED_ON, turnedOff } from "../lib/rpcError";
import { supabase } from "../lib/supabase";
import { BackLink, Button, Card, ErrorText, Field, Screen, Title, inputClass } from "../ui";

export function ClosuresPage() {
  const { profile } = useAuth();
  const practice = profile ? inPractice(profile.role, profile.mode) : false;
  const queryClient = useQueryClient();
  const [siteId, setSiteId] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const sites = useQuery({ queryKey: SITES_KEY, queryFn: loadSites });
  const rows = useQuery({
    queryKey: [...CLOSURES_KEY, practice],
    queryFn: () => loadSiteClosures(practice),
  });
  const modeSites = (sites.data ?? []).filter((site) => site.is_sandbox === practice);

  function reset() {
    setEditing(null);
    setSiteId("");
    setStartsOn("");
    setEndsOn("");
    setNote("");
  }

  async function save() {
    if (!siteId || !startsOn || !endsOn) {
      setError("Pick a site and the dates.");
      return;
    }
    setBusy("save");
    setError("");
    const { error: rpcError } = await supabase.rpc("save_site_closure", {
      p_id: editing,
      p_site: siteId,
      p_start: startsOn,
      p_end: endsOn,
      p_note: note,
      p_key: crypto.randomUUID(),
    });
    setBusy("");
    if (rpcError) {
      setError(turnedOff(rpcError, "save_site_closure") ? NOT_TURNED_ON : rpcError.message);
      return;
    }
    reset();
    await queryClient.invalidateQueries({ queryKey: CLOSURES_KEY });
  }

  async function remove(id: string) {
    setBusy(id);
    setError("");
    const { error: rpcError } = await supabase.rpc("remove_site_closure", { p_id: id });
    setBusy("");
    if (rpcError) {
      setError(turnedOff(rpcError, "remove_site_closure") ? NOT_TURNED_ON : rpcError.message);
      return;
    }
    if (editing === id) reset();
    await queryClient.invalidateQueries({ queryKey: CLOSURES_KEY });
  }

  return (
    <Screen>
      <BackLink to="/admin">Admin</BackLink>
      <Title sub="A closed day is not a visit. Technicians see the note and are not marked as having missed it.">
        Building closures
      </Title>
      <Card>
        <h2 className="font-semibold">{editing ? "Edit closure" : "Add a closure"}</h2>
        <Field label="Site">
          <select className={inputClass} value={siteId} onChange={(event) => setSiteId(event.target.value)}>
            <option value="">Choose</option>
            {modeSites.map((site) => (
              <option key={site.id} value={site.id}>{site.short_name}</option>
            ))}
          </select>
        </Field>
        <Field label="First day">
          <input className={inputClass} type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
        </Field>
        <Field label="Last day">
          <input className={inputClass} type="date" value={endsOn} onChange={(event) => setEndsOn(event.target.value)} />
        </Field>
        <Field label="Note">
          <input className={inputClass} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Holiday, construction, …" />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          {editing ? <Button tone="quiet" disabled={Boolean(busy)} onClick={reset}>Cancel</Button> : <span />}
          <Button disabled={Boolean(busy)} onClick={() => void save()}>{busy === "save" ? "Saving…" : "Save closure"}</Button>
        </div>
      </Card>
      <div className="mt-4 grid gap-3">
        {(rows.data ?? []).map((row) => {
          const site = modeSites.find((item) => item.id === row.site_id);
          return (
            <Card key={row.id}>
              <p className="font-semibold">{site?.short_name ?? "Site"}</p>
              <p className="text-sm text-stone-600">{row.starts_on} – {row.ends_on}</p>
              <p className="mt-1 text-sm font-medium">{closedVisitLabel(row.note)}</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Button
                  tone="quiet"
                  disabled={Boolean(busy)}
                  onClick={() => {
                    setEditing(row.id);
                    setSiteId(row.site_id);
                    setStartsOn(row.starts_on);
                    setEndsOn(row.ends_on);
                    setNote(row.note ?? "");
                    setError("");
                  }}
                >
                  Edit
                </Button>
                <Button tone="quiet" disabled={Boolean(busy)} onClick={() => void remove(row.id)}>
                  {busy === row.id ? "Removing…" : "Remove"}
                </Button>
              </div>
            </Card>
          );
        })}
      </div>
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}
