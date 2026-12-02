import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { loadSites } from "../data";
import { inPractice } from "../lib/access";
import { NOT_TURNED_ON, missingRelation, turnedOff } from "../lib/rpcError";
import { isDupontStock, locationStockStatus, toWarehouseRow, type WarehouseRow } from "../lib/stockGlance";
import { supabase } from "../lib/supabase";
import { BackLink, ErrorText, Screen, Title } from "../ui";
import { FlagStockPanel } from "./VisitOps";
import { LowOutListView, StockGlanceView, WarehouseListView, type OpenOrder, type StockAction } from "./stockViews";

type SkuRow = {
  id: string;
  name: string;
  base_unit: string | null;
  source: string | null;
  reorder_threshold: number | null;
  target_level: number | null;
  phase_out: boolean | null;
  is_sandbox: boolean;
};
type PackRow = { sku_id: string; name: string; per_base: number; is_sandbox: boolean };
type TxRow = { sku_id: string; site_id: string | null; location: string; delta_base: number; is_sandbox: boolean };
type FlagRow = { id: string; site_id: string; sku_id: string | null; status: "low" | "out"; resolved_at: string | null; is_sandbox: boolean };
type OrderRow = { id: string; sku_id: string; qty_base: number; status: string; is_sandbox: boolean };

function useStockBundle() {
  const { profile } = useAuth();
  const practice = profile ? inPractice(profile.role, profile.mode) : false;
  const admin = profile?.role === "admin";
  const sites = useQuery({ queryKey: ["sites", profile?.id, profile?.mode], enabled: Boolean(profile), queryFn: loadSites });
  const skus = useQuery({
    queryKey: ["skus-glance"],
    queryFn: async () => {
      const full = await supabase
        .from("skus")
        .select("id, name, base_unit, source, reorder_threshold, target_level, phase_out, is_sandbox")
        .eq("active", true)
        .order("name");
      if (!full.error) return (full.data ?? []) as SkuRow[];
      const base = await supabase.from("skus").select("id, name, base_unit, source, reorder_threshold, is_sandbox").eq("active", true).order("name");
      if (base.error) throw new Error(base.error.message);
      return ((base.data ?? []) as SkuRow[]).map((row) => ({ ...row, target_level: null, phase_out: false }));
    },
  });
  const packs = useQuery({
    queryKey: ["sku-packs"],
    queryFn: async () => {
      const { data, error } = await supabase.from("sku_packs").select("sku_id, name, per_base, is_sandbox");
      if (error) return [] as PackRow[];
      return (data ?? []) as PackRow[];
    },
  });
  const txs = useQuery({
    queryKey: ["stock"],
    queryFn: async () => {
      const { data, error } = await supabase.from("inventory_tx").select("sku_id, site_id, location, delta_base, is_sandbox");
      if (error) throw new Error(error.message);
      return (data ?? []) as TxRow[];
    },
  });
  const flags = useQuery({
    queryKey: ["flags-all", practice],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("stock_flags")
        .select("id, site_id, sku_id, status, resolved_at, is_sandbox")
        .is("resolved_at", null)
        .eq("is_sandbox", practice);
      if (error) return [] as FlagRow[];
      return (data ?? []) as FlagRow[];
    },
  });
  const orders = useQuery({
    queryKey: ["warehouse-orders", practice],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("warehouse_orders")
        .select("id, sku_id, qty_base, status, is_sandbox")
        .eq("status", "en_route")
        .eq("is_sandbox", practice);
      if (error) {
        if (missingRelation(error, "warehouse_orders")) return { missing: true as const, rows: [] as OrderRow[] };
        throw new Error(error.message);
      }
      return { missing: false as const, rows: (data ?? []) as OrderRow[] };
    },
  });
  return { profile, practice, admin, sites, skus, packs, txs, flags, orders };
}

function warehouseRows(skus: SkuRow[], packs: PackRow[], txs: TxRow[], practice: boolean): WarehouseRow[] {
  return skus
    .filter((sku) => sku.is_sandbox === practice && isDupontStock(sku.source))
    .map((sku) => {
      const onHand = txs
        .filter((row) => row.is_sandbox === practice && row.sku_id === sku.id && row.location === "dupont")
        .reduce((sum, row) => sum + Number(row.delta_base), 0);
      return toWarehouseRow({
        skuId: sku.id,
        name: sku.name,
        baseUnit: sku.base_unit,
        onHand,
        reorderBelow: sku.reorder_threshold == null ? null : Number(sku.reorder_threshold),
        phaseOut: Boolean(sku.phase_out),
        packs: packs
          .filter((pack) => pack.sku_id === sku.id && pack.is_sandbox === practice)
          .map((pack) => ({ name: pack.name, perBase: Number(pack.per_base) })),
      });
    })
    .sort((a, b) => Number(b.reorder) - Number(a.reorder) || a.name.localeCompare(b.name));
}

function noteFor(action: StockAction): string {
  if (action === "take") return "Took from Dupont";
  if (action === "add") return "Added at Dupont";
  if (action === "order") return "On the way";
  return "Warehouse recount";
}

export function DupontBoard() {
  const bundle = useStockBundle();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const rows = useMemo(
    () => warehouseRows(bundle.skus.data ?? [], bundle.packs.data ?? [], bundle.txs.data ?? [], bundle.practice),
    [bundle.skus.data, bundle.packs.data, bundle.txs.data, bundle.practice],
  );
  const openOrders: OpenOrder[] = (bundle.orders.data?.rows ?? []).map((order) => ({
    id: order.id,
    skuId: order.sku_id,
    qtyBase: Number(order.qty_base),
  }));

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["stock"] });
    await queryClient.invalidateQueries({ queryKey: ["warehouse-orders"] });
  }

  async function onAction(action: StockAction, skuId: string, qty: number) {
    setBusy(`${action}:${skuId}`);
    setError("");
    const name = action === "order" ? "record_warehouse_order" : "record_stock";
    const { error: rpcError } = action === "order"
      ? await supabase.rpc("record_warehouse_order", {
        p_sku: skuId,
        p_qty: qty,
        p_note: noteFor(action),
        p_key: crypto.randomUUID(),
      })
      : await supabase.rpc("record_stock", {
        p_sku: skuId,
        p_site: null,
        p_action: action,
        p_qty: qty,
        p_note: noteFor(action),
        p_key: crypto.randomUUID(),
      });
    setBusy("");
    if (rpcError) {
      setError(turnedOff(rpcError, name) ? NOT_TURNED_ON : rpcError.message);
      throw new Error(rpcError.message);
    }
    await refresh();
  }

  async function onReceive(orderId: string) {
    setBusy(`receive:${orderId}`);
    setError("");
    const { error: rpcError } = await supabase.rpc("receive_warehouse_order", {
      p_id: orderId,
      p_key: crypto.randomUUID(),
    });
    setBusy("");
    if (rpcError) {
      setError(turnedOff(rpcError, "receive_warehouse_order") ? NOT_TURNED_ON : rpcError.message);
      throw new Error(rpcError.message);
    }
    await refresh();
  }

  return (
    <>
      {bundle.orders.data?.missing ? (
        <p className="mb-3 text-sm text-stone-600">Incoming orders are not turned on yet. Counts can still be corrected.</p>
      ) : null}
      <WarehouseListView
        rows={rows}
        orders={openOrders}
        ordersOff={bundle.orders.data?.missing === true}
        busyId={busy}
        onAction={onAction}
        onReceive={onReceive}
      />
      <ErrorText>{error}</ErrorText>
    </>
  );
}

export function StockHomePage() {
  const bundle = useStockBundle();
  const visibleSites = (bundle.sites.data ?? []).filter((site) => site.is_sandbox === bundle.practice && site.active);
  const flags = bundle.flags.data ?? [];
  const locations = visibleSites.map((site) => ({
    id: site.id,
    name: site.short_name,
    status: locationStockStatus(flags.filter((flag) => flag.site_id === site.id)),
  }));
  return (
    <Screen>
      <Title sub={bundle.practice ? "Practice stock. Live counts stay untouched." : "Dupont counts first. A kiosk line is low, out, or OK."}>Stock</Title>
      {bundle.sites.isLoading ? <p className="mb-3 text-stone-600">Loading…</p> : null}
      <DupontBoard />
      <StockGlanceView locations={locations} lowCount={flags.length} />
      <div className="mt-5">
        <FlagStockPanel />
      </div>
      {bundle.admin ? (
        <Link to="/inventory/setup" className="mt-4 inline-block text-base font-semibold text-[var(--accent)]">Item setup</Link>
      ) : null}
      <Link to={bundle.admin ? "/admin/stock-history" : "/stock-history"} className="mt-3 block text-base font-semibold text-[var(--accent)]">
        Stock history
      </Link>
    </Screen>
  );
}

export function WarehousePage() {
  const bundle = useStockBundle();
  return (
    <Screen>
      <BackLink to="/inventory">Stock</BackLink>
      <Title sub={bundle.practice ? "Practice stock. Live counts stay untouched." : "On hand is the count at Dupont. An order on the way does not change it."}>Dupont</Title>
      <DupontBoard />
    </Screen>
  );
}

export function LowOutPage() {
  const bundle = useStockBundle();
  const sites = new Map((bundle.sites.data ?? []).map((site) => [site.id, site.short_name]));
  const names = new Map((bundle.skus.data ?? []).map((sku) => [sku.id, sku.name]));
  const rows = (bundle.flags.data ?? []).map((flag) => ({
    id: flag.id,
    place: sites.get(flag.site_id) ?? "Location",
    item: flag.sku_id ? names.get(flag.sku_id) ?? "Item" : "Item",
    status: flag.status,
  }));
  return (
    <Screen>
      <BackLink to="/inventory">Stock</BackLink>
      <Title sub="Every item flagged low or out. Status only.">Low or out</Title>
      <LowOutListView rows={rows} />
    </Screen>
  );
}

export function useReorderBanner(): { id: string; name: string; amount: string }[] {
  const bundle = useStockBundle();
  return useMemo(() => {
    if (!bundle.admin) return [];
    return warehouseRows(bundle.skus.data ?? [], bundle.packs.data ?? [], bundle.txs.data ?? [], bundle.practice)
      .filter((row) => row.reorder)
      .map((row) => ({ id: row.skuId, name: row.name, amount: row.amount }));
  }, [bundle.admin, bundle.skus.data, bundle.packs.data, bundle.txs.data, bundle.practice]);
}
