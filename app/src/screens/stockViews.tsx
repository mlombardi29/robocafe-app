import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { formatQty } from "../lib/packEntry";
import { listCategories } from "../lib/skuPicker";
import { UNCATEGORISED, countUnits, groupWarehouseRows, locationStatusLabel, naturalAmount, showsUnitSwitch, toBaseCount, warehouseCategoryName, warehouseWarningVisible, type WarehouseRow } from "../lib/stockGlance";
import {
  AT_THE_KIOSKS_HEADING,
  AT_THE_KIOSKS_SUB,
  DUPONT_COUNTS_HEADING,
  DUPONT_COUNTS_SUB,
  DUPONT_WAREHOUSE_PATH,
  STOCK_TABS,
  type StockTabId,
} from "../lib/stockNav";
import { Button, inputClass } from "../ui";

export type LocationGlance = { id: string; name: string; status: "ok" | "low" | "out" };
export type OpenOrder = { id: string; skuId: string; qtyBase: number };
export type StockAction = "recount" | "take" | "add" | "order";

export function ReorderBanner({ items }: { items: { id: string; name: string; amount: string }[] }) {
  if (items.length === 0) return null;
  return (
    <Link to={DUPONT_WAREHOUSE_PATH} className="mb-4 block rounded-3xl bg-red-700 p-4 text-white shadow-sm">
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

export function StockTabs({ current }: { current: StockTabId }) {
  return (
    <nav aria-label="Stock" className="mb-4 grid grid-cols-2 gap-2">
      {STOCK_TABS.map((tab) => {
        const selected = tab.id === current;
        return (
          <Link
            key={tab.id}
            to={tab.to}
            aria-current={selected ? "page" : undefined}
            className={`flex min-h-14 items-center justify-center rounded-2xl px-3 text-center text-base font-semibold shadow-sm ${
              selected ? "bg-[var(--accent)] text-white" : "bg-white text-stone-800 ring-1 ring-black/5"
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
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
    <section>
      <h2 className="text-xl font-semibold">{AT_THE_KIOSKS_HEADING}</h2>
      <p className="mb-2 mt-1 text-sm text-stone-600">{AT_THE_KIOSKS_SUB}</p>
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

function actionTitle(action: StockAction, unit: string): string {
  const inUnit = `in ${unit}`;
  if (action === "recount") return `On hand now, ${inUnit}`;
  if (action === "take") return `How many you took, ${inUnit}`;
  if (action === "add") return `How many you added, ${inUnit}`;
  return `How many are on the way, ${inUnit}`;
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
  canManageOrders,
  onAction,
  onReceive,
  onCancel,
}: {
  rows: WarehouseRow[];
  orders: OpenOrder[];
  ordersOff: boolean;
  busyId: string;
  canManageOrders: boolean;
  onAction: (action: StockAction, skuId: string, qty: number) => Promise<void>;
  onReceive: (orderId: string) => Promise<void>;
  onCancel: (orderId: string) => Promise<void>;
}) {
  const [category, setCategory] = useState("");
  const categories = useMemo(
    () => listCategories(rows.map((row) => ({ id: row.skuId, name: row.name, category: row.category }))),
    [rows],
  );
  const hasUncategorised = rows.some((row) => warehouseCategoryName(row.category) === UNCATEGORISED);
  const sections = useMemo(() => groupWarehouseRows(rows, category), [rows, category]);
  const chips = hasUncategorised ? [...categories, UNCATEGORISED] : categories;

  return (
    <div className="grid gap-3">
      <h2 className="text-xl font-semibold">{DUPONT_COUNTS_HEADING}</h2>
      <p className="text-sm text-stone-600">{DUPONT_COUNTS_SUB}</p>
      {chips.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={`min-h-10 rounded-xl px-3 text-sm font-semibold ${category === "" ? "bg-[var(--accent)] text-white" : "bg-stone-100 text-stone-700"}`}
            onClick={() => setCategory("")}
          >
            All
          </button>
          {chips.map((name) => (
            <button
              key={name}
              type="button"
              className={`min-h-10 rounded-xl px-3 text-sm font-semibold ${category === name ? "bg-[var(--accent)] text-white" : "bg-stone-100 text-stone-700"}`}
              onClick={() => setCategory(name)}
            >
              {name}
            </button>
          ))}
        </div>
      ) : null}
      {sections.map((section) => (
        <div key={section.category} className="grid gap-3">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-stone-500">{section.category}</h3>
          {section.rows.map((row) => (
            <WarehouseItem
              key={row.skuId}
              row={row}
              orders={orders.filter((order) => order.skuId === row.skuId)}
              ordersOff={ordersOff}
              busyId={busyId}
              canManageOrders={canManageOrders}
              onAction={onAction}
              onReceive={onReceive}
              onCancel={onCancel}
            />
          ))}
        </div>
      ))}
      {rows.length === 0 ? <p className="text-stone-600">No warehouse items.</p> : null}
      {rows.length > 0 && sections.length === 0 ? <p className="text-stone-600">No items in {category}.</p> : null}
    </div>
  );
}

function WarehouseItem({
  row,
  orders,
  ordersOff,
  busyId,
  canManageOrders,
  onAction,
  onReceive,
  onCancel,
}: {
  row: WarehouseRow;
  orders: OpenOrder[];
  ordersOff: boolean;
  busyId: string;
  canManageOrders: boolean;
  onAction: (action: StockAction, skuId: string, qty: number) => Promise<void>;
  onReceive: (orderId: string) => Promise<void>;
  onCancel: (orderId: string) => Promise<void>;
}) {
  const units = countUnits(row.packs, row.baseUnit);
  const [panel, setPanel] = useState<StockAction | null>(null);
  const [unitIndex, setUnitIndex] = useState(0);
  const [qty, setQty] = useState("");
  const [localError, setLocalError] = useState("");
  const [cancelId, setCancelId] = useState<string | null>(null);
  const onTheWay = orders.reduce((sum, order) => sum + Number(order.qtyBase), 0);
  const warning = warehouseWarningVisible(row.reorder, onTheWay);
  const unit = units[unitIndex] ?? units[0]!;
  const baseName = units[0]?.name ?? "units";
  const busy = Boolean(busyId);
  const canSwitch = showsUnitSwitch(units);

  function open(next: StockAction) {
    setPanel(next);
    setUnitIndex(0);
    setLocalError("");
    const base = units[0] ?? { name: baseName, perBase: 1 };
    setQty(next === "recount" ? formatQty(row.onHand / base.perBase) : formatQty(1));
  }

  function chooseUnit(nextIndex: number) {
    const next = units[nextIndex];
    if (!next) return;
    const amount = Number(qty);
    if (Number.isFinite(amount)) {
      const base = amount * unit.perBase;
      setQty(formatQty(base / next.perBase));
    }
    setUnitIndex(nextIndex);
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
      await onAction(panel, row.skuId, toBaseCount(amount, unit.perBase));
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
        <div className={`mt-3 grid gap-2 ${canManageOrders && !ordersOff ? "grid-cols-2" : "grid-cols-1"}`}>
          <Button tone="quiet" disabled={busy} onClick={() => open("recount")}>Count is wrong</Button>
          {canManageOrders && !ordersOff ? <Button disabled={busy} onClick={() => open("order")}>Reordered</Button> : null}
        </div>
      ) : null}
      <div className="mt-3 grid grid-cols-2 gap-2">
        {warning ? null : <Button tone="quiet" disabled={busy} onClick={() => open("recount")}>Correct count</Button>}
        <Button tone="quiet" disabled={busy} onClick={() => open("take")}>Took some</Button>
        <Button tone="quiet" disabled={busy} onClick={() => open("add")}>Added some</Button>
        {canManageOrders && !ordersOff && !warning ? (
          <Button tone="quiet" disabled={busy} onClick={() => open("order")}>Reordered, on the way</Button>
        ) : null}
      </div>
      {panel ? (
        <div className="mt-3">
          {canSwitch ? (
            <div className="mb-2 flex flex-wrap gap-2">
              {units.map((choice, index) => (
                <button
                  key={`${choice.name}-${choice.perBase}`}
                  type="button"
                  className={`min-h-10 rounded-xl px-3 text-sm font-semibold ${index === unitIndex ? "bg-[var(--accent)] text-white" : "bg-stone-100 text-stone-800"}`}
                  onClick={() => chooseUnit(index)}
                >
                  {choice.name}
                </button>
              ))}
            </div>
          ) : null}
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-stone-600">{panel ? actionTitle(panel, unit.name) : ""}</span>
            <input
              className={inputClass}
              inputMode="decimal"
              value={qty}
              onChange={(event) => setQty(event.target.value)}
            />
          </label>
          {unit.perBase > 1 ? (
            <p className="mt-1 text-sm text-stone-600">1 {unit.name} = {formatQty(unit.perBase)} {baseName}</p>
          ) : null}
          {panel === "order" ? <p className="mt-1 text-sm text-stone-600">On hand stays the same.</p> : null}
          {localError ? <p className="mt-1 text-sm text-red-700">{localError}</p> : null}
          <Button className="mt-2 w-full" disabled={busy} onClick={() => void save()}>
            {busyId === `${panel}:${row.skuId}` ? "Saving…" : saveLabel(panel)}
          </Button>
        </div>
      ) : null}
      {orders.map((order) => (
        <div key={order.id} className="mt-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-stone-700">On the way · {naturalAmount(order.qtyBase, row.packs, row.baseUnit)}</p>
            {canManageOrders ? (
              <Button tone="quiet" disabled={busy} onClick={() => void onReceive(order.id)}>
                {busyId === `receive:${order.id}` ? "Saving…" : "Received"}
              </Button>
            ) : null}
          </div>
          {canManageOrders ? (
            cancelId === order.id ? (
              <div className="mt-2 rounded-2xl bg-stone-50 p-3">
                <p className="text-sm text-stone-700">Cancel this order? On hand stays the same.</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Button tone="quiet" disabled={busy} onClick={() => setCancelId(null)}>Keep it</Button>
                  <Button disabled={busy} onClick={() => void onCancel(order.id)}>
                    {busyId === `cancel:${order.id}` ? "Saving…" : "Cancel order"}
                  </Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="mt-2 min-h-10 text-sm font-semibold text-[var(--accent)]"
                disabled={busy}
                onClick={() => setCancelId(order.id)}
              >
                Cancel
              </button>
            )
          ) : null}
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
