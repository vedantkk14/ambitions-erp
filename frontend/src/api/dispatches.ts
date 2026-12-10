import {
  dispatchFormSchema,
  dispatchSchema,
  openDispatchStatuses,
  warehouses,
  type Dispatch,
  type DispatchForm,
  type DispatchListParams,
  type DispatchPlan,
  type DispatchPlanLine,
  type ProofOfDelivery,
} from "../types/dispatch";
import type { SalesOrder } from "../types/salesOrder";
import type { SessionUser } from "../lib/permissions";
import { addDays, dubaiToday, quantity } from "../lib/formatters";
import { dispatchBlockReason, statusAfterDispatch } from "../lib/salesOrderRules";
import { ApiError, orderStore } from "./salesOrders";
import { availableNow, isStocked, issueStocks } from "./inventoryMock";

// In-memory mock of /api/logistics/dispatches/. Replace with Django REST calls; keep the shapes.

const delay = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const round3 = (value: number) => Math.round(value * 1000) / 1000;
const dsNumber = (n: number) => `DS-2026-${String(n).padStart(4, "0")}`;
const dnNumber = (n: number) => `DN-2026-${String(n).padStart(4, "0")}`;
const at = (date: string, hours: number) => new Date(`${date}T00:00:00+04:00`).getTime() + hours * 3_600_000;
const iso = (date: string, hours: number) => new Date(at(date, hours)).toISOString();

const drivers = [
  ["Rashid Khan", "+971 55 410 2231", "DXB L 41872"],
  ["Imran Saeed", "+971 50 772 9013", "DXB K 22914"],
  ["Joseph Thomas", "+971 52 118 4470", "SHJ 3 77120"],
  ["Ahmed Nabil", "+971 56 903 6618", "DXB M 50331"],
] as const;

const db = { dispatches: [] as Dispatch[], nextDs: 1, nextDn: 1 };

function newDispatch(order: SalesOrder, plannedDate: string, index: number, lines: Dispatch["lines"]): Dispatch {
  const [driverName, driverPhone, vehicleNo] = drivers[index % drivers.length];
  return {
    id: `ds-${String(db.nextDs).padStart(4, "0")}`,
    dispatchNo: dsNumber(db.nextDs++),
    salesOrderId: order.id,
    salesOrderNumber: order.number,
    customerName: order.customerName,
    siteAddress: order.siteAddress,
    plannedDate,
    warehouse: warehouses[index % 3 === 2 ? 1 : 0],
    vehicleNo,
    driverName,
    driverPhone,
    transporter: index % 4 === 3 ? "Hired" : "Own fleet",
    lines,
    status: "planned",
    deliveryNoteNo: null,
    loadedAt: null,
    pod: null,
    createdByName: "Logistics",
    createdAt: iso(addDays(plannedDate, -2), 9),
    version: 1,
  };
}
const toLines = (order: SalesOrder, qtyOf: (line: SalesOrder["lines"][number]) => number) =>
  order.lines
    .map((line, index) => ({
      soLineId: line.id, itemId: line.itemId, description: line.description, uom: line.uom,
      qty: round3(qtyOf(line)), bundles: Math.max(0, Math.round(qtyOf(line) / 20)), batchNo: line.itemId ? `B26-${1400 + index * 7}` : "",
    }))
    .filter((line) => line.qty > 0);

// Seeds: every order that already has goods out gets a matching dispatch; ready orders get planned ones.
(() => {
  const today = dubaiToday();
  let index = 0;
  for (const order of orderStore.all()) {
    if (!order.lines.some((line) => line.dispatched > 0)) continue;
    const delivery = order.deliveries[0];
    const inTransit = order.status === "partially_dispatched" && index % 2 === 0;
    const date = inTransit ? addDays(today, -1) : delivery?.date ?? addDays(order.orderDate, 9);
    const ds = newDispatch(order, date, index++, toLines(order, (line) => line.dispatched));
    ds.status = inTransit ? "in_transit" : "delivered";
    ds.deliveryNoteNo = dnNumber(db.nextDn++);
    ds.loadedAt = iso(date, 7);
    if (!inTransit)
      ds.pod = { receiverName: "Site storekeeper", receivedAt: iso(date, 13), shortQty: 0, damagedQty: 0, notes: "", lines: [] };
    order.deliveries = [
      { id: ds.id, number: ds.deliveryNoteNo, date, status: inTransit ? "Dispatched" : "Delivered", vehicle: ds.vehicleNo, summary: summary(ds) },
    ];
    db.dispatches.push(ds);
  }
  const ready = orderStore.all().filter((o) => o.status === "ready_to_dispatch" || o.status === "partially_dispatched");
  ready.slice(0, 3).forEach((order, n) => {
    const lines = toLines(order, (line) => {
      const max = maxFor(order, line.id).max;
      return Math.floor(Math.min(max, (line.qty - line.dispatched) / 2));
    });
    if (!lines.length) return;
    db.dispatches.push(newDispatch(order, addDays(today, [0, 1, 4][n]), index++, lines));
  });
})();

orderStore.onClose((orderId) => {
  for (const ds of db.dispatches)
    if (ds.salesOrderId === orderId && ds.status === "planned") {
      ds.status = "cancelled";
      ds.version += 1;
    }
});

function summary(ds: Pick<Dispatch, "lines">) {
  const first = ds.lines[0];
  if (!first) return "No lines";
  const more = ds.lines.length - 1;
  return `${quantity(first.qty)} ${first.uom} ${first.description}${more ? ` + ${more} more` : ""}`;
}
function findDispatch(id: string) {
  const ds = db.dispatches.find((d) => d.id === id);
  if (!ds) throw new ApiError(404, "This dispatch doesn't exist.", "not_found");
  return ds;
}
const out = (ds: Dispatch) => dispatchSchema.parse(clone(ds));

/** Quantity held by this order's Planned dispatches (optionally ignoring one). */
function plannedQty(orderId: string, soLineId: string, exceptId?: string) {
  return round3(
    db.dispatches
      .filter((d) => d.salesOrderId === orderId && d.status === "planned" && d.id !== exceptId)
      .flatMap((d) => d.lines)
      .filter((l) => l.soLineId === soLineId)
      .reduce((sum, l) => sum + l.qty, 0),
  );
}
/** The most that can go on a new dispatch: the lower of the SO balance and QC-approved FG. */
function maxFor(order: SalesOrder, soLineId: string, exceptId?: string): DispatchPlanLine {
  const line = order.lines.find((l) => l.id === soLineId);
  if (!line) throw new ApiError(400, "An order line on this dispatch no longer exists.", "invalid");
  const planned = plannedQty(order.id, line.id, exceptId);
  const balance = Math.max(0, round3(line.qty - line.dispatched - planned));
  let stock: number | null = null;
  if (line.itemId && isStocked(line.itemId)) {
    if (line.fulfilment === "mto") stock = Math.max(0, round3(line.produced - line.dispatched - planned));
    else {
      // Free stock plus this order's own reservations, less what other planned dispatches of this order will take.
      const sameItemPlanned = order.lines
        .filter((l) => l.itemId === line.itemId && l.fulfilment === "stock")
        .reduce((sum, l) => sum + plannedQty(order.id, l.id, exceptId), 0);
      stock = Math.max(0, round3((availableNow(line.itemId, order.id) ?? 0) - sameItemPlanned));
    }
  }
  return {
    soLineId: line.id, itemId: line.itemId, description: line.description, uom: line.uom, ordered: line.qty,
    dispatched: line.dispatched, planned, balance, stock, max: stock === null ? balance : Math.min(balance, stock),
  };
}

// ---------- Queries ----------

export async function listDispatches(params: DispatchListParams) {
  await delay();
  const rows = db.dispatches
    .filter(
      (d) =>
        (params.status === "all" || (params.status === "open" ? openDispatchStatuses.includes(d.status) : d.status === params.status)) &&
        (!params.warehouse || d.warehouse === params.warehouse) &&
        (!params.from || d.plannedDate >= params.from) &&
        (!params.to || d.plannedDate <= params.to) &&
        (!params.orderId || d.salesOrderId === params.orderId),
    )
    .sort((a, b) => a.plannedDate.localeCompare(b.plannedDate) || a.dispatchNo.localeCompare(b.dispatchNo));
  return rows.map(out);
}
export async function getDispatch(id: string) {
  await delay(200);
  return out(findDispatch(id));
}
export async function getDispatchPlan(orderId: string): Promise<DispatchPlan> {
  await delay(250);
  const order = orderStore.find(orderId);
  return {
    orderId: order.id,
    orderNumber: order.number,
    orderVersion: order.version,
    customerName: order.customerName,
    siteAddress: order.siteAddress,
    blockedReason: dispatchBlockReason(order.status),
    lines: order.lines.map((line) => maxFor(order, line.id)),
  };
}

// ---------- Commands ----------

export interface MaxChange {
  soLineId: string;
  description: string;
  uom: string;
  qty: number;
  before: number;
  now: number;
}

export async function createDispatch(input: { orderId: string; form: DispatchForm; maxSnapshot: Record<string, number>; user: SessionUser }) {
  await delay(450);
  const parsed = dispatchFormSchema.safeParse(input.form);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Check the dispatch.", "invalid");
  const form = parsed.data;
  const order = orderStore.find(input.orderId);
  const blocked = dispatchBlockReason(order.status);
  if (blocked) throw new ApiError(409, blocked, "not_dispatchable");
  const lines = form.lines.filter((line) => line.qty > 0);
  if (!lines.length) throw new ApiError(400, "Enter a quantity on at least one line.", "invalid");
  // Re-check balance and stock: someone may have dispatched or moved stock since the sheet opened.
  const changes: MaxChange[] = [];
  for (const line of lines) {
    const plan = maxFor(order, line.soLineId);
    if (line.qty > plan.max + 1e-9)
      changes.push({ soLineId: line.soLineId, description: plan.description, uom: plan.uom, qty: line.qty, before: input.maxSnapshot[line.soLineId] ?? plan.max, now: plan.max });
  }
  if (changes.length) throw new ApiError(409, "Balance or stock changed since you opened this dispatch.", "availability_changed", changes);
  const index = db.dispatches.length;
  const ds = newDispatch(order, form.plannedDate, index, []);
  Object.assign(ds, {
    warehouse: form.warehouse, vehicleNo: form.vehicleNo, driverName: form.driverName, driverPhone: form.driverPhone,
    transporter: form.transporter, createdByName: input.user.name, createdAt: new Date().toISOString(),
    lines: lines.map((line) => {
      const soLine = order.lines.find((l) => l.id === line.soLineId)!;
      return { soLineId: line.soLineId, itemId: soLine.itemId, description: soLine.description, uom: soLine.uom, qty: line.qty, bundles: line.bundles, batchNo: line.batchNo };
    }),
  });
  db.dispatches.push(ds);
  orderStore.log(order, input.user.name, `Planned dispatch ${ds.dispatchNo}`, summary(ds));
  orderStore.touch(order);
  return out(ds);
}

export type DispatchAction =
  | { action: "load"; vehicleNo: string; driverName: string; driverPhone: string; transporter: Dispatch["transporter"] }
  | { action: "in_transit" }
  | { action: "deliver"; pod: Omit<ProofOfDelivery, "shortQty" | "damagedQty"> }
  | { action: "cancel" };

export async function dispatchAction(id: string, input: DispatchAction & { version: number; user: SessionUser }) {
  await delay(400);
  const ds = findDispatch(id);
  if (ds.version !== input.version)
    throw new ApiError(409, "This dispatch was changed by someone else. Reload to get the latest version.", "version_conflict");
  const order = orderStore.find(ds.salesOrderId);
  const user = input.user.name;
  switch (input.action) {
    case "load": {
      if (ds.status !== "planned") throw new ApiError(409, "Only planned dispatches can be loaded.", "invalid");
      const vehicleNo = input.vehicleNo.trim();
      const driverName = input.driverName.trim();
      if (!vehicleNo || !driverName) throw new ApiError(400, "Add the vehicle and driver before loading.", "invalid");
      const blocked = dispatchBlockReason(order.status);
      if (blocked) throw new ApiError(409, blocked, "not_dispatchable");
      const changes: MaxChange[] = [];
      for (const line of ds.lines) {
        const plan = maxFor(order, line.soLineId, ds.id);
        if (line.qty > plan.max + 1e-9)
          changes.push({ soLineId: line.soLineId, description: line.description, uom: line.uom, qty: line.qty, before: line.qty, now: plan.max });
      }
      if (changes.length) throw new ApiError(409, "Not enough balance or stock left to load this dispatch.", "availability_changed", changes);
      const stockLines = ds.lines.filter((line) => line.itemId && order.lines.find((soLine) => soLine.id === line.soLineId)?.fulfilment === "stock")
        .map((line) => ({ lineId: line.soLineId, itemId: line.itemId!, qty: line.qty }));
      if (!issueStocks(order.id, stockLines, user, ds.dispatchNo))
        throw new ApiError(409, "Stock changed before loading. Refresh the dispatch plan.", "availability_changed");
      for (const line of ds.lines) {
        const soLine = order.lines.find((l) => l.id === line.soLineId)!;
        soLine.dispatched = round3(soLine.dispatched + line.qty);
        soLine.reserved = Math.max(soLine.reserved, soLine.dispatched);
      }
      Object.assign(ds, { vehicleNo, driverName, driverPhone: input.driverPhone.trim(), transporter: input.transporter });
      ds.status = "loaded";
      ds.loadedAt = new Date().toISOString();
      ds.deliveryNoteNo = dnNumber(db.nextDn++);
      order.deliveries.push({ id: ds.id, number: ds.deliveryNoteNo, date: dubaiToday(), status: "Dispatched", vehicle: vehicleNo, summary: summary(ds) });
      const before = order.status;
      order.status = statusAfterDispatch(order.status, order.lines);
      orderStore.log(order, user, `Loaded ${ds.dispatchNo} · ${ds.deliveryNoteNo}`, summary(ds));
      if (order.status !== before) orderStore.log(order, "System", order.status === "dispatched" ? "Fully dispatched" : "Partially dispatched");
      orderStore.touch(order);
      break;
    }
    case "in_transit":
      if (ds.status !== "loaded") throw new ApiError(409, "Only loaded dispatches can leave.", "invalid");
      ds.status = "in_transit";
      orderStore.log(order, user, `${ds.dispatchNo} left the yard`);
      orderStore.touch(order);
      break;
    case "deliver": {
      if (ds.status !== "in_transit" && ds.status !== "loaded") throw new ApiError(409, "Only dispatches on the road can be delivered.", "invalid");
      const pod = input.pod;
      if (!pod.receiverName.trim()) throw new ApiError(400, "Add who received the goods.", "invalid");
      for (const podLine of pod.lines) {
        const line = ds.lines.find((l) => l.soLineId === podLine.soLineId);
        if (!line) continue;
        if (podLine.shortQty + podLine.damagedQty > line.qty + 1e-9)
          throw new ApiError(400, `${line.description}: short plus damaged can't be more than the ${quantity(line.qty)} ${line.uom} sent.`, "invalid");
      }
      const shortQty = round3(pod.lines.reduce((s, l) => s + l.shortQty, 0));
      const damagedQty = round3(pod.lines.reduce((s, l) => s + l.damagedQty, 0));
      // Short or damaged goods go back on the order balance so they can be re-sent.
      for (const podLine of pod.lines) {
        const back = round3(podLine.shortQty + podLine.damagedQty);
        if (back <= 0) continue;
        const soLine = order.lines.find((l) => l.id === podLine.soLineId);
        if (soLine) soLine.dispatched = Math.max(0, round3(soLine.dispatched - back));
      }
      ds.pod = { ...pod, receiverName: pod.receiverName.trim(), notes: pod.notes.trim(), shortQty, damagedQty };
      ds.status = "delivered";
      const delivery = order.deliveries.find((d) => d.id === ds.id);
      if (delivery) delivery.status = "Delivered";
      const before = order.status;
      order.status = statusAfterDispatch(order.status, order.lines);
      orderStore.log(
        order,
        user,
        `Delivered ${ds.dispatchNo}`,
        shortQty || damagedQty ? `Received by ${ds.pod.receiverName}. Short ${quantity(shortQty)}, damaged ${quantity(damagedQty)} returned to the order balance.` : `Received by ${ds.pod.receiverName}.`,
      );
      if (order.status !== before) orderStore.log(order, "System", order.status === "dispatched" ? "Fully dispatched" : "Partially dispatched");
      orderStore.touch(order);
      break;
    }
    case "cancel":
      if (ds.status !== "planned") throw new ApiError(409, "Only planned dispatches can be cancelled.", "invalid");
      ds.status = "cancelled";
      orderStore.log(order, user, `Cancelled dispatch ${ds.dispatchNo}`, "Quantities released back to the order.");
      orderStore.touch(order);
      break;
  }
  ds.version += 1;
  return out(ds);
}

/** Dev only: bumps the version as if another user edited the dispatch. */
export async function simulateDispatchEdit(id: string) {
  await delay(100);
  findDispatch(id).version += 1;
}
export { ApiError };
