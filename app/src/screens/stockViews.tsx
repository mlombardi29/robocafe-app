import { useState } from "react";
import { Link } from "react-router-dom";
import { formatQty } from "../lib/packEntry";
import { locationStatusLabel, naturalAmount, warehouseWarningVisible, type WarehouseRow } from "../lib/stockGlance";
import { Button, inputClass } from "../ui";

export type LocationGlance = { id: string; name: string; status: "ok" | "low" | "out" };
export type OpenOrder = { id: string; skuId: string; qtyBase: number };
export type StockAction = "recount" | "take" | "add" | "order";

export function ReorderBanner({ items }: { items: { id: string; name: string; amount: string }[] }) {
  if (items.length === 0) return null;
  return (
    <Link to="/inventory" className="mb-4 block rounded-3xl bg-red-700 p-4 text-white shadow-sm">
      <p className="text-sm font-bold uppercase tracking-wide">Reorder</p>
      <ul className="mt-2 grid gap-1">
        {items.map((item) => (
          <li key={item.id} className="text-lg font-semibold leading-snug">
            {item.name}
            <span className="block text-base font-medium text-red-100">{item.amount}</span>
          </li>
        ))}
      </ul>
    </Link>
  );
}

export function StockGlanceView({
  locations,
  lowCount,
}: {
  locations: LocationGlance[];
  lowCount: number;
}) {
  return (
    <section className="mt-8">
      <h2 className="mb-2 text-xl font-semibold">At the kiosks</h2>
      <div className="grid gap-2">
        {locations.map((location) => (
          <div key={location.id} className="flex min-h-14 items-center justify-between rounded-2xl bg-white px-4 shadow-sm ring-1 ring-black/5">
            <span className="text-lg font-semibold">{location.name}</span>
            <span className={`text-base font-bold ${location.status === "out" ? "text-red-700" : location.status === "low" ? "text-amber-800" : "text-emerald-800"}`}>
              {locationStatusLabel(location.status)}
            </span>
          </div>
        ))}
      </div>
      <Link to="/inventory/low" className="mt-3 flex min-h-14 items-center justify-between rounded-2xl bg-white px-4 text-lg font-semibold shadow-sm ring-1 ring-black/5">
        <span>Low or out</span>
        <span className="text-base text-stone-600">{lowCount === 0 ? "None" : `${lowCount}`}</span>
      </Link>
    </section>
  );
}

function actionTitle(action: StockAction): string {
  if (action === "recount") return "On hand now";
  if (action === "take") return "How many you took";
  if (action === "add") return "How many you added";
  return "How many are on the way";
}

function saveLabel(action: StockAction): string {
  if (action === "recount") return "Save count";
  if (action === "take") return "Save what you took";
  if (action === "add") return "Save what you added";
  return "Save order";
}

export function WarehouseListView({
  rows,
  orders,
  ordersOff,
  busyId,
  onAction,
  onReceive,
}: {
  rows: WarehouseRow[];
  orders: OpenOrder[];
  ordersOff: boolean;
  busyId: string;
  onAction: (action: StockAction, skuId: string, qty: number) => Promise<void>;
  onReceive: (orderId: string) => Promise<void>;
}) {
  return (
    <div className="grid gap-3">
      <h2 className="text-xl font-semibold">Dupont</h2>
      {rows.map((row) => (
        <WarehouseItem
          key={row.skuId}
          row={row}
          orders={orders.filter((order) => order.skuId === row.skuId)}
          ordersOff={ordersOff}
          busyId={busyId}
          onAction={onAction}
          onReceive={onReceive}
        />
      ))}
      {rows.length === 0 ? <p className="text-stone-600">No warehouse items.</p> : null}
    </div>
  );
}

function WarehouseItem({
  row,
  orders,
  ordersOff,
  busyId,
  onAction,
  onReceive,
}: {
  row: WarehouseRow;
  orders: OpenOrder[];
  ordersOff: boolean;
  busyId: string;
  onAction: (action: StockAction, skuId: string, qty: number) => Promise<void>;
  onReceive: (orderId: string) => Promise<void>;
}) {
  const [panel, setPanel] = useState<StockAction | null>(null);
  const [qty, setQty] = useState("");
  const [localError, setLocalError] = useState("");
  const onTheWay = orders.reduce((sum, order) => sum + Number(order.qtyBase), 0);
  const warning = warehouseWarningVisible(row.reorder, onTheWay);
  const unit = (row.baseUnit ?? "").trim() || "units";
  const busy = Boolean(busyId);

  function open(next: StockAction) {
    setPanel(next);
    setLocalError("");
    setQty(next === "recount" ? formatQty(row.onHand) : formatQty(row.step.perBase));
  }

  async function save() {
    const amount = Number(qty);
    if (!Number.isFinite(amount) || (panel === "recount" ? amount < 0 : amount <= 0)) {
      setLocalError(panel === "recount" ? "Enter the count on hand." : "Enter how many.");
      return;
    }
    if (!panel) return;
    setLocalError("");
    try {
      await onAction(panel, row.skuId, amount);
      setPanel(null);
    } catch {
      /* The page shows the database message. */
    }
  }

  return (
    <section className={`rounded-3xl p-4 shadow-sm ring-1 ${warning ? "bg-red-50 ring-red-700" : "bg-white ring-black/5"}`}>
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-lg font-semibold leading-snug">{row.name}</h3>
        {warning ? <span className="shrink-0 rounded-full bg-red-700 px-2 py-0.5 text-xs font-bold text-white">Reorder</span> : null}
      </div>
      <p className="mt-2 text-sm text-stone-600">On hand</p>
      <p className="text-2xl font-semibold tracking-tight">{row.amount}</p>
      {onTheWay > 0 ? (
        <p className="mt-1 text-base font-semibold text-amber-900">On the way · {naturalAmount(onTheWay, row.packs, row.baseUnit)}</p>
      ) : null}
      {warning ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button tone="quiet" disabled={busy} onClick={() => open("recount")}>Count is wrong</Button>
          {ordersOff ? null : <Button disabled={busy} onClick={() => open("order")}>Reordered</Button>}
        </div>
      ) : null}
      <div className="mt-3 grid grid-cols-2 gap-2">
        {warning ? null : <Button tone="quiet" disabled={busy} onClick={() => open("recount")}>Correct count</Button>}
        <Button tone="quiet" disabled={busy} onClick={() => open("take")}>Took some</Button>
        <Button tone="quiet" disabled={busy} onClick={() => open("add")}>Added some</Button>
        {ordersOff || warning ? null : (
          <Button tone="quiet" disabled={busy} onClick={() => open("order")}>Reordered, on the way</Button>
        )}
      </div>
      {panel ? (
        <div className="mt-3">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-stone-600">{actionTitle(panel)}</span>
            <input
              className={inputClass}
              inputMode="decimal"
              value={qty}
              onChange={(event) => setQty(event.target.value)}
            />
          </label>
          {row.step.perBase > 1 ? (
            <p className="mt-1 text-sm text-stone-600">1 {row.step.name} = {formatQty(row.step.perBase)} {unit}</p>
          ) : null}
          {panel === "order" ? <p className="mt-1 text-sm text-stone-600">On hand stays the same.</p> : null}
          {localError ? <p className="mt-1 text-sm text-red-700">{localError}</p> : null}
          <Button className="mt-2 w-full" disabled={busy} onClick={() => void save()}>
            {busyId === `${panel}:${row.skuId}` ? "Saving…" : saveLabel(panel)}
          </Button>
        </div>
      ) : null}
      {orders.map((order) => (
        <div key={order.id} className="mt-3 flex items-center justify-between gap-2">
          <p className="text-sm font-medium text-stone-700">On the way · {naturalAmount(order.qtyBase, row.packs, row.baseUnit)}</p>
          <Button tone="quiet" disabled={busy} onClick={() => void onReceive(order.id)}>
            {busyId === `receive:${order.id}` ? "Saving…" : "Received"}
          </Button>
        </div>
      ))}
    </section>
  );
}

export function LowOutListView({ rows }: { rows: { id: string; place: string; item: string; status: "low" | "out" }[] }) {
  if (rows.length === 0) return <p className="text-stone-600">Nothing is low or out.</p>;
  return (
    <div className="grid gap-2">
      {rows.map((row) => (
        <div key={row.id} className="flex min-h-14 items-center justify-between rounded-2xl bg-white px-4 shadow-sm ring-1 ring-black/5">
          <span>
            <span className="block text-lg font-semibold">{row.item}</span>
            <span className="text-sm text-stone-600">{row.place}</span>
          </span>
          <span className={`text-base font-bold ${row.status === "out" ? "text-red-700" : "text-amber-800"}`}>
            {locationStatusLabel(row.status)}
          </span>
        </div>
      ))}
    </div>
  );
}
