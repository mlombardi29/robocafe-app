import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { loadSites } from "../data";
import { SITES_KEY } from "../lib/queryKeys";
import { inPractice } from "../lib/access";
import {
  chargeEditAccess,
  chargeEditLockedLabel,
  chargeSiteSummary,
  money,
  normalizeReceiptUrl,
  parseChargeAmount,
  sitePickAll,
  sitePickFromCharge,
  toggleSitePick,
  unpaidCharges,
  type ChargeRow,
  type SitePick,
} from "../lib/charges";
import { formatWhen } from "../lib/dates";
import { createPendingGate, runPending } from "../lib/pendingAction";
import { NOT_TURNED_ON, turnedOff } from "../lib/rpcError";
import { supabase } from "../lib/supabase";
import { BackLink, Button, Card, ErrorText, Field, Screen, Title, inputClass } from "../ui";

type EditDraft = {
  id: string;
  amount: string;
  sites: SitePick;
  note: string;
  receipt: string;
  paid: boolean;
};

export function SiteChecks({
  sites,
  pick,
  onChange,
  legend = "Kiosks",
}: {
  sites: { id: string; short_name: string }[];
  pick: SitePick;
  onChange: (pick: SitePick) => void;
  legend?: string;
}) {
  const ids = sites.map((site) => site.id);
  return (
    <fieldset className="mb-4">
      <legend className="mb-1 text-sm font-medium text-stone-600">{legend}</legend>
      <div className="grid gap-2">
        <label className="flex min-h-12 items-center gap-3 rounded-2xl bg-stone-50 px-3">
          <input type="checkbox" checked={pick.all} onChange={() => onChange(pick.all ? { all: false, siteIds: [] } : sitePickAll(ids))} />
          <span className="font-medium">All</span>
        </label>
        {sites.map((site) => (
          <label key={site.id} className="flex min-h-12 items-center gap-3 rounded-2xl bg-stone-50 px-3">
            <input
              type="checkbox"
              checked={pick.all || pick.siteIds.includes(site.id)}
              onChange={() => onChange(toggleSitePick(pick, site.id, ids))}
            />
            <span className="font-medium">{site.short_name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ChargesPage({ embedded = false }: { embedded?: boolean }) {
  const { profile } = useAuth();
  const practice = profile ? inPractice(profile.role, profile.mode) : false;
  const admin = profile?.role === "admin";
  const queryClient = useQueryClient();
  const pendingGate = useRef(createPendingGate()).current;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [amount, setAmount] = useState("");
  const [sitesPick, setSitesPick] = useState<SitePick>({ all: true, siteIds: [] });
  const [note, setNote] = useState("");
  const [edit, setEdit] = useState<EditDraft | null>(null);

  const sites = useQuery({ queryKey: SITES_KEY, queryFn: loadSites });
  const people = useQuery({
    queryKey: ["people-charges"],
    enabled: admin,
    queryFn: async () => {
      const { data, error: queryError } = await supabase.from("people").select("id, goes_by").eq("active", true);
      if (queryError) throw new Error(queryError.message);
      return (data ?? []) as { id: string; goes_by: string }[];
    },
  });
  const charges = useQuery({
    queryKey: ["charges", practice, admin, profile?.id],
    enabled: Boolean(profile),
    queryFn: async () => {
      const full = await supabase
        .from("charges")
        .select("id, person_id, site_id, all_sites, amount, note, receipt_url, paid, voided, created_at, edited_at, edited_by, is_sandbox, trip_log_id, trip_logs(receipt_received_at), charge_sites(site_id)")
        .eq("is_sandbox", practice)
        .order("created_at", { ascending: false });
      if (!full.error) {
        let rows = ((full.data ?? []) as (ChargeRow & { is_sandbox: boolean; trip_logs?: { receipt_received_at: string | null } | { receipt_received_at: string | null }[] | null })[]).map((row) => {
          const linked = Array.isArray(row.trip_logs) ? row.trip_logs[0] : row.trip_logs;
          return { ...row, receipt_received_at: linked?.receipt_received_at ?? null };
        });
        if (!admin && profile?.id) rows = rows.filter((row) => row.person_id === profile.id);
        return rows;
      }
      if (!/voided|edited_at|all_sites|charge_sites|schema cache|does not exist/i.test(full.error.message)) {
        throw new Error(full.error.message);
      }
      let query = supabase
        .from("charges")
        .select("id, person_id, site_id, amount, note, receipt_url, paid, created_at, is_sandbox")
        .eq("is_sandbox", practice)
        .order("created_at", { ascending: false });
      if (!admin && profile?.id) query = query.eq("person_id", profile.id);
      const { data, error: queryError } = await query;
      if (queryError) throw new Error(queryError.message);
      return ((data ?? []) as (ChargeRow & { is_sandbox: boolean })[]).map((row) => ({
        ...row,
        voided: false,
        edited_at: null,
        edited_by: null,
      }));
    },
  });

  const modeSites = (sites.data ?? []).filter((site) => site.is_sandbox === practice);
  const modeSiteIds = modeSites.map((site) => site.id);
  const unpaid = unpaidCharges(charges.data ?? []);

  function personName(id: string): string {
    if (id === profile?.id) return "You";
    return people.data?.find((person) => person.id === id)?.goes_by ?? "Someone";
  }

  function openEdit(row: ChargeRow) {
    setError("");
    setEdit({
      id: row.id,
      amount: row.amount == null ? "" : String(row.amount),
      sites: sitePickFromCharge(row, modeSiteIds),
      note: row.note ?? "",
      receipt: row.receipt_url ?? "",
      paid: row.paid,
    });
  }

  async function add() {
    await runPending(pendingGate, setBusy, "add", async () => {
      const parsed = parseChargeAmount(amount);
      if (parsed == null) {
        setError("Enter a positive amount.");
        return;
      }
      if (!sitesPick.all && sitesPick.siteIds.length === 0) {
        setError("Pick at least one kiosk.");
        return;
      }
      setError("");
      const { error: rpcError } = await supabase.rpc("add_charge", {
        p_amount: parsed,
        p_sites: sitesPick.all ? [] : sitesPick.siteIds,
        p_all: sitesPick.all,
        p_note: note,
        p_receipt_url: null,
        p_key: crypto.randomUUID(),
      });
      if (rpcError) setError(turnedOff(rpcError, "add_charge") ? NOT_TURNED_ON : rpcError.message);
      else {
        setAmount("");
        setNote("");
        setSitesPick(sitePickAll(modeSiteIds));
        await queryClient.invalidateQueries({ queryKey: ["charges"] });
      }
    });
  }

  async function markPaid(row: ChargeRow, paid: boolean) {
    await runPending(pendingGate, setBusy, `paid-${row.id}`, async () => {
      setError("");
      const { error: rpcError } = await supabase.rpc("set_charge_paid", {
        p_id: row.id,
        p_paid: paid,
        p_key: crypto.randomUUID(),
      });
      if (rpcError) setError(turnedOff(rpcError, "set_charge_paid") ? NOT_TURNED_ON : rpcError.message);
      else await queryClient.invalidateQueries({ queryKey: ["charges"] });
    });
  }

  async function saveEdit() {
    if (!edit) return;
    await runPending(pendingGate, setBusy, `edit-${edit.id}`, async () => {
      const parsed = parseChargeAmount(edit.amount);
      if (parsed == null) {
        setError("Enter a positive amount.");
        return;
      }
      if (!edit.sites.all && edit.sites.siteIds.length === 0) {
        setError("Pick at least one kiosk.");
        return;
      }
      if (admin && edit.paid) {
        const ok = window.confirm("This charge is already marked paid. Save the change anyway?");
        if (!ok) return;
      }
      setError("");
      const { error: rpcError } = await supabase.rpc("edit_charge", {
        p_id: edit.id,
        p_amount: parsed,
        p_sites: edit.sites.all ? [] : edit.sites.siteIds,
        p_all: edit.sites.all,
        p_note: edit.note,
        p_receipt_url: normalizeReceiptUrl(edit.receipt),
        p_key: crypto.randomUUID(),
      });
      if (rpcError) {
        setError(turnedOff(rpcError, "edit_charge") ? NOT_TURNED_ON : rpcError.message);
        return;
      }
      setEdit(null);
      await queryClient.invalidateQueries({ queryKey: ["charges"] });
    });
  }

  function renderRow(row: ChargeRow, showPaidActions: boolean) {
    const linkedIds = (row.charge_sites ?? []).map((link) => link.site_id);
    const names = (linkedIds.length > 0 ? linkedIds : row.site_id ? [row.site_id] : [])
      .map((id) => modeSites.find((site) => site.id === id)?.short_name ?? "")
      .filter(Boolean);
    const siteName = chargeSiteSummary(Boolean(row.all_sites) || (linkedIds.length === 0 && !row.site_id), names);
    const access = chargeEditAccess({
      charge: row,
      viewerPersonId: profile?.id,
      isAdmin: admin,
    });
    const locked = chargeEditLockedLabel(access.reason);
    return (
      <div key={row.id} className="rounded-2xl border-l-4 border-l-[var(--accent)] bg-stone-50 px-3 py-3">
        <p className="font-semibold">{money(row.amount)} · {personName(row.person_id)}</p>
        <p className="text-sm text-stone-600">
          {row.note || "No note"}
          {row.trip_log_id ? "" : ` · ${siteName}`}
        </p>
        <p className="text-xs text-stone-500">
          Logged {formatWhen(row.created_at ?? null)}
          {row.edited_at ? ` · edited ${formatWhen(row.edited_at)}` : ""}
        </p>
        {row.receipt_url ? (
          <a className="text-sm font-semibold text-[var(--accent)]" href={row.receipt_url} target="_blank" rel="noreferrer">
            Receipt
          </a>
        ) : null}
        <div className="mt-2 flex flex-wrap gap-2">
          {row.trip_log_id ? (
            <p className="text-sm font-medium text-stone-600">Change this on the trip</p>
          ) : access.canEdit ? (
            <Button tone="quiet" disabled={Boolean(busy)} onClick={() => openEdit(row)}>
              Edit
            </Button>
          ) : locked ? (
            <p className="text-sm font-medium text-stone-600">{locked}</p>
          ) : null}
          {admin && showPaidActions && !row.paid && row.trip_log_id && !row.receipt_received_at ? (
            <p className="text-sm font-medium text-stone-600">Waiting for the receipt</p>
          ) : null}
          {admin && showPaidActions && !row.paid && !(row.trip_log_id && !row.receipt_received_at) ? (
            <Button tone="quiet" disabled={Boolean(busy)} onClick={() => void markPaid(row, true)}>
              {busy === `paid-${row.id}` ? "Saving…" : "Mark paid"}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  const body = (
    <>
      {embedded || !admin ? null : <BackLink to="/admin">Admin</BackLink>}
      <Title sub="Log a purchase for reimbursement. No email is sent.">Labour & reimbursements</Title>
      <p className="mb-3 text-sm text-stone-600">
        Hours from completed visits stay on <Link className="font-semibold text-[var(--accent)]" to={admin ? "/admin/payroll" : "/pay"}>{admin ? "Payroll" : "Your pay"}</Link>.
        You can fix your own charge until midnight Toronto time on the day you logged it. After that, ask an admin.
      </p>
      {edit ? (
        <Card className="mb-4">
          <h2 className="font-semibold">Edit charge</h2>
          {edit.paid && admin ? (
            <p className="mt-2 rounded-2xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
              This charge is already marked paid. Saving will change a paid record.
            </p>
          ) : null}
          <Field label="Amount">
            <input
              className={inputClass}
              inputMode="decimal"
              value={edit.amount}
              onChange={(event) => setEdit({ ...edit, amount: event.target.value })}
            />
          </Field>
          <SiteChecks sites={modeSites} pick={edit.sites} onChange={(pick) => setEdit({ ...edit, sites: pick })} />
          <Field label="What for">
            <input className={inputClass} value={edit.note} onChange={(event) => setEdit({ ...edit, note: event.target.value })} />
          </Field>
          {edit.receipt ? (
            <p className="mb-3 text-sm">
              <a className="font-semibold text-[var(--accent)]" href={edit.receipt} target="_blank" rel="noreferrer">Receipt</a>
            </p>
          ) : null}
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Button tone="quiet" disabled={Boolean(busy)} onClick={() => setEdit(null)}>Cancel</Button>
            <Button disabled={Boolean(busy)} onClick={() => void saveEdit()}>
              {busy === `edit-${edit.id}` ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </Card>
      ) : null}
      <Card>
        <h2 className="font-semibold">Add a charge</h2>
        <Field label="Amount">
          <input className={inputClass} inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <SiteChecks sites={modeSites} pick={sitesPick.all ? sitePickAll(modeSiteIds) : sitesPick} onChange={setSitesPick} />
        <Field label="What for">
          <input className={inputClass} value={note} onChange={(event) => setNote(event.target.value)} placeholder="e.g. milk" />
        </Field>
        <Button disabled={Boolean(busy)} onClick={() => void add()}>{busy === "add" ? "Saving…" : "Save charge"}</Button>
      </Card>
      <Card className="mt-4">
        <h2 className="font-semibold">Unpaid</h2>
        <div className="mt-3 grid gap-3">
          {unpaid.length === 0 ? <p className="text-sm text-stone-500">Nothing unpaid.</p> : null}
          {unpaid.map((row) => renderRow(row, true))}
        </div>
      </Card>
      {admin ? (
        <Card className="mt-4">
          <h2 className="font-semibold">Recently paid</h2>
          <div className="mt-3 grid gap-3">
            {(charges.data ?? [])
              .filter((row) => row.paid && !row.voided)
              .slice(0, 8)
              .map((row) => (
                <div key={row.id}>
                  {renderRow(row, false)}
                  <Button
                    tone="quiet"
                    className="mt-2 min-h-10 px-3 text-sm"
                    disabled={Boolean(busy)}
                    onClick={() => void markPaid(row, false)}
                  >
                    Undo paid
                  </Button>
                </div>
              ))}
          </div>
        </Card>
      ) : (
        <Card className="mt-4">
          <h2 className="font-semibold">Your recent charges</h2>
          <div className="mt-3 grid gap-3">
            {(charges.data ?? [])
              .filter((row) => row.paid || row.voided)
              .slice(0, 8)
              .map((row) => renderRow(row, false))}
            {(charges.data ?? []).filter((row) => row.paid || row.voided).length === 0 ? (
              <p className="text-sm text-stone-500">No paid charges yet.</p>
            ) : null}
          </div>
        </Card>
      )}
      <ErrorText>{error}</ErrorText>
    </>
  );
  if (embedded) return body;
  return <Screen>{body}</Screen>;
}
