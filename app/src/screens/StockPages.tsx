import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { loadActiveSkus, loadSites, loadSkuPacks } from "../data";
import { inPractice } from "../lib/access";
import { NOT_TURNED_ON, missingRelation, turnedOff } from "../lib/rpcError";
import { settleStockWrite } from "../lib/stockWrite";
import { PACKS_KEY, SKUS_KEY, SITES_KEY } from "../lib/queryKeys";
import { dupontOnHand, isDupontStock, locationStockStatus, toWarehouseRow, type WarehouseRow } from "../lib/stockGlance";
import {
  DUPONT_WAREHOUSE_TITLE,
  KIOSK_STOCK_TITLE,
  canManageWarehouseOrders,
  dupontWarehouseSubtitle,
  kioskStockSubtitle,
} from "../lib/stockNav";
import { supabase } from "../lib/supabase";
import { BackLink, ErrorText, PageSkeleton, Screen, Title } from "../ui";
import { FlagStockPanel } from "./VisitOps";
import { LowOutListView, StockGlanceView, StockTabs, WarehouseListView, type OpenOrder, type StockAction } from "./stockViews";

type SkuRow = {
  id: string;
  name: string;
  base_unit: string | null;
  category: string | null;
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
  const sites = useQuery({ queryKey: SITES_KEY, enabled: Boolean(profile), queryFn: loadSites });
  const skus = useQuery({ queryKey: SKUS_KEY, queryFn: loadActiveSkus });
  const packs = useQuery({ queryKey: PACKS_KEY, queryFn: loadSkuPacks });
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
      const onHand = dupontOnHand(txs, sku.id, practice);
      return toWarehouseRow({
        skuId: sku.id,
        name: sku.name,
        baseUnit: sku.base_unit,
        category: sku.category,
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
    const stock = await queryClient.invalidateQueries({ queryKey: ["stock"] });
    const orders = await queryClient.invalidateQueries({ queryKey: ["warehouse-orders"] });
    return stock ?? orders;
  }

  async function finish(name: string, write: () => PromiseLike<{ error: { message?: string } | null }>) {
    try {
      const result = await settleStockWrite({
        write,
        reload: refresh,
        turnedOff,
        name,
        notTurnedOn: NOT_TURNED_ON,
      });
      setError(result.error);
      if (result.error) throw new Error(result.error);
    } finally {
      setBusy("");
    }
  }

  async function onAction(action: StockAction, skuId: string, qty: number) {
    setBusy(`${action}:${skuId}`);
    setError("");
    const name = action === "order" ? "record_warehouse_order" : "record_stock";
    await finish(name, () => action === "order"
      ? supabase.rpc("record_warehouse_order", {
        p_sku: skuId,
        p_qty: qty,
        p_note: noteFor(action),
        p_key: crypto.randomUUID(),
      })
      : supabase.rpc("record_stock", {
        p_sku: skuId,
        p_site: null,
        p_action: action,
        p_qty: qty,
        p_note: noteFor(action),
        p_key: crypto.randomUUID(),
      }));
  }

  async function onReceive(orderId: string) {
    setBusy(`receive:${orderId}`);
    setError("");
    await finish("receive_warehouse_order", () => supabase.rpc("receive_warehouse_order", {
      p_id: orderId,
      p_key: crypto.randomUUID(),
    }));
  }

  async function onCancel(orderId: string) {
    setBusy(`cancel:${orderId}`);
    setError("");
    await finish("cancel_warehouse_order", () => supabase.rpc("cancel_warehouse_order", { p_id: orderId }));
  }

  return (
    <>
      {bundle.txs.error ? <ErrorText>{bundle.txs.error instanceof Error ? bundle.txs.error.message : "Could not load stock."}</ErrorText> : null}
      {bundle.orders.data?.missing ? (
        <p className="mb-3 text-sm text-stone-600">Incoming orders are not turned on yet. Counts can still be corrected.</p>
      ) : null}
      <WarehouseListView
        rows={rows}
        orders={openOrders}
        ordersOff={bundle.orders.data?.missing === true}
        busyId={busy}
        canManageOrders={canManageWarehouseOrders(bundle.profile?.role)}
        onAction={onAction}
        onReceive={onReceive}
        onCancel={onCancel}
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
      <StockTabs current="kiosk" />
      <Title sub={kioskStockSubtitle(bundle.practice)}>{KIOSK_STOCK_TITLE}</Title>
      {bundle.sites.isLoading && !bundle.sites.data ? <PageSkeleton /> : <StockGlanceView locations={locations} lowCount={flags.length} />}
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
      <StockTabs current="dupont" />
      <Title sub={dupontWarehouseSubtitle(bundle.practice)}>{DUPONT_WAREHOUSE_TITLE}</Title>
      {bundle.skus.isLoading && !bundle.skus.data ? <PageSkeleton /> : <DupontBoard />}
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
      <StockTabs current="kiosk" />
      <BackLink to="/inventory">Kiosk stock</BackLink>
      <Title sub="Every kiosk item flagged low or out. Status only.">Low or out</Title>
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
