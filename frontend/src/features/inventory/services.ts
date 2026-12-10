/**
 * The single entry point for stock. Every module reads and writes stock through here;
 * nothing edits a quantity directly. Mock of the Django `inventory/services.py`.
 */
import { createLedger, isQcHold, round3, StockError, type MovementInput } from "./lib/ledger";
import { buildHistory, items } from "./api/seed";
import { demoMaterialRequests } from "./api/mr-seed";
import type {
  ItemMaster, LineCheck, LocationCode, MaterialRequest, MaterialStatus, MrStatus, Shortage, SourceDoc, StockLock, StockMovement, StockSummary, Uom,
} from "./types";

export { StockError };

const ledger = createLedger((id) => items.find((i) => i.id === id));
for (const movement of buildHistory(Date.now())) ledger.post(movement);

/* ---------- material requests (stand-in source) ---------- */
let mrSource: () => MaterialRequest[] = () => demoMaterialRequests;
/** Production plugs its material requests in here. */
export const setMaterialRequestSource = (source: () => MaterialRequest[]) => void (mrSource = source);
export const getMaterialRequests = () => mrSource();
export function getMaterialRequest(mrId: string): MaterialRequest {
  const mr = mrSource().find((m) => m.id === mrId);
  if (!mr) throw new StockError("unknownMr", `No material request ${mrId}.`);
  return mr;
}

/* ---------- movements ---------- */
const locks: StockLock[] = [];
interface SalesReservation { orderId: string; lineId: string; itemId: string; location: LocationCode; batch: string; qty: number }
const salesReservations: SalesReservation[] = [];
const salesLocked = (itemId: string, location?: string, batch?: string, excludeOrderId?: string) =>
  round3(salesReservations.filter((r) => r.itemId === itemId && (!location || r.location === location) && (batch === undefined || r.batch === batch) && r.orderId !== excludeOrderId).reduce((sum, r) => sum + r.qty, 0));
const shortages: Shortage[] = [];
const remaining = (l: StockLock) => round3(l.qty - l.qtyIssued - l.qtyReleased);
const isOpen = (l: StockLock) => l.status === "Active" || l.status === "Partially issued";
const lockedOnLot = (itemId: string, location: string, batch: string) =>
  round3(salesLocked(itemId, location, batch) + locks.filter((l) => isOpen(l) && l.itemId === itemId && l.location === location && l.batch === batch).reduce((sum, l) => sum + remaining(l), 0));

/** Stock leaving a lot may not eat into what is locked there. */
function assertLocksCovered(inputs: MovementInput[]) {
  const after = new Map<string, { input: MovementInput; batch: string; qty: number }>();
  for (const input of inputs) {
    const batch = items.find((i) => i.id === input.itemId)?.batchTracked ? (input.batch ?? "").trim() : "";
    const key = `${input.itemId}|${input.locationId}|${batch}`;
    const entry = after.get(key) ?? { input, batch, qty: ledger.balance(input.itemId, input.locationId, batch) };
    entry.qty = round3(entry.qty + input.qty);
    after.set(key, entry);
  }
  for (const { input, batch, qty } of after.values()) {
    const locked = lockedOnLot(input.itemId, input.locationId, batch);
    // A negative balance is the ledger's own, clearer error.
    if (input.qty < 0 && qty >= 0 && qty < locked) {
      const item = items.find((i) => i.id === input.itemId)!;
      throw new StockError("locked", `${locked} ${item.uom} of ${item.sku} in ${input.locationId} is locked for production. Release the lock first.`);
    }
  }
}

/** Internal to Inventory (import, transfers, adjustments). Other modules use the functions below. */
export function postMovements(inputs: MovementInput[]): StockMovement[] {
  assertLocksCovered(inputs);
  return ledger.postMany(inputs);
}
export const postMovement = (input: MovementInput) => postMovements([input])[0];

export const getMovements = () => ledger.movements();
export const getBalances = (itemId: string) => ledger.balancesFor(itemId);
export const getBalance = (itemId: string, locationId: LocationCode, batch = "") => ledger.balance(itemId, locationId, batch);
export const getAverageCost = (itemId: string) => ledger.averageCost(itemId);

export const getLocked = (itemId: string, locationId?: LocationCode) =>
  round3(salesLocked(itemId, locationId) + locks.filter((l) => isOpen(l) && l.itemId === itemId && (!locationId || l.location === locationId)).reduce((sum, l) => sum + remaining(l), 0));
export const getLockedOnLot = lockedOnLot;
// TODO(stage 6): sum open purchase order balances.
const getOnOrder = (itemId: string): number => (void itemId, 0);

export function getStockSummary(itemId: string, locationId?: LocationCode): StockSummary {
  const rows = ledger.balancesFor(itemId).filter((b) => !locationId || b.location === locationId);
  const onHand = round3(rows.reduce((sum, b) => sum + b.qty, 0));
  const inInspection = round3(rows.filter((b) => isQcHold(b.location)).reduce((sum, b) => sum + b.qty, 0));
  const locked = getLocked(itemId, locationId);
  return {
    onHand, locked, inInspection,
    available: round3(onHand - locked - inInspection),
    onOrder: locationId ? 0 : getOnOrder(itemId),
    value: Math.round(onHand * ledger.averageCost(itemId)),
  };
}

export const getAvailable = (itemId: string, locationId?: LocationCode) => getStockSummary(itemId, locationId).available;

/** Catalog references are joined by exact code, never by product name or a guessed conversion. */
export const findStockItem = (code: string) => items.find((item) => item.sku.toUpperCase() === code.toUpperCase());
export function registerStockItem(input: { ref: string; code: string; name: string; specification: string; baseUom: string }): ItemMaster {
  const existing = findStockItem(input.code);
  if (existing) return { ...existing };
  const item: ItemMaster = {
    id: input.ref, sku: input.code, name: input.name, spec: input.specification,
    uom: input.baseUom as Uom, type: "FG", altUom: null, batchTracked: false,
    reorderLevel: null, packs: {},
  };
  if (items.some((row) => row.id === item.id)) throw new StockError("unknownItem", "Catalog reference conflicts with another stock item.");
  items.push(item);
  // New catalog items start with no stock; registration never invents an opening balance.
  return { ...item };
}

export const getSalesReservations = (itemId?: string) => salesReservations.filter((r) => !itemId || r.itemId === itemId).map((r) => ({ ...r }));
export const getAvailableForSales = (itemId: string, excludeOrderId?: string) =>
  round3(getAvailable(itemId) + (excludeOrderId ? salesReservations.filter((r) => r.itemId === itemId && r.orderId === excludeOrderId).reduce((sum, r) => sum + r.qty, 0) : 0));

export function releaseSalesReservation(orderId: string, lineId?: string): number {
  let released = 0;
  for (let index = salesReservations.length - 1; index >= 0; index--) {
    const row = salesReservations[index];
    if (row.orderId === orderId && (lineId === undefined || row.lineId === lineId)) {
      released += row.qty;
      salesReservations.splice(index, 1);
    }
  }
  return round3(released);
}

/** Replace a line's reservation; all quantities are in the inventory base unit. */
export function reserveSalesStock(orderId: string, lineId: string, itemId: string, qty: number): number {
  itemOf(itemId);
  if (!Number.isFinite(qty) || qty < 0) throw new StockError("invalidQty", "Quantity must be nonnegative.");
  releaseSalesReservation(orderId, lineId);
  let left = round3(qty);
  for (const lot of freeLots(itemId)) {
    const take = round3(Math.min(left, lot.free));
    if (take > 0) salesReservations.push({ orderId, lineId, itemId, location: lot.location, batch: lot.batch, qty: take });
    left = round3(left - take);
    if (left <= 0) break;
  }
  return round3(qty - left);
}

/** Validate an entire dispatch before changing its ledger or reservations. */
export function dispatchSalesStock(orderId: string, lines: { lineId: string; itemId: string; qty: number }[], createdBy: string, dispatchRef = orderId): StockMovement[] {
  const inputs: MovementInput[] = [];
  const usedFree = new Map<string, number>();
  const consumed = new Map<SalesReservation, number>();
  const seen = new Set<string>();
  for (const line of lines) {
    itemOf(line.itemId);
    if (seen.has(line.lineId)) throw new StockError("invalidQty", "A dispatch cannot repeat an order line.");
    seen.add(line.lineId);
    let left = round3(positive(line.qty));
    for (const lot of ledger.balancesFor(line.itemId).filter((row) => !isQcHold(row.location))) {
      const key = `${line.itemId}|${lot.location}|${lot.batch}`;
      const own = salesReservations.filter((r) => r.orderId === orderId && r.lineId === line.lineId && r.itemId === line.itemId && r.location === lot.location && r.batch === lot.batch);
      const held = round3(own.reduce((sum, r) => sum + r.qty, 0));
      const free = Math.max(0, round3(lot.qty - lockedOnLot(line.itemId, lot.location, lot.batch) - (usedFree.get(key) ?? 0)));
      const take = round3(Math.min(left, held + free));
      if (take <= 0) continue;
      let usingHeld = Math.min(take, held);
      usedFree.set(key, round3((usedFree.get(key) ?? 0) + take - usingHeld));
      for (const reservation of own) {
        const amount = Math.min(usingHeld, reservation.qty);
        consumed.set(reservation, amount);
        usingHeld = round3(usingHeld - amount);
      }
      inputs.push({ itemId: line.itemId, locationId: lot.location, batch: lot.batch, qty: -take, type: "DISPATCH", sourceDoc: { type: "DS", id: dispatchRef, lineId: line.lineId }, createdBy });
      left = round3(left - take);
      if (left <= 0) break;
    }
    if (left > 0) throw new StockError("insufficient", `Not enough available stock for ${itemOf(line.itemId).sku}.`);
  }
  const movements = ledger.postMany(inputs);
  for (const [reservation, amount] of consumed) reservation.qty = round3(reservation.qty - amount);
  for (let index = salesReservations.length - 1; index >= 0; index--) if (!salesReservations[index].qty) salesReservations.splice(index, 1);
  return movements;
}

interface StockRequest {
  itemId: string;
  locationId: LocationCode;
  qty: number;
  batch?: string;
  sourceDoc: SourceDoc;
  createdBy: string;
}

const positive = (qty: number) => {
  if (!Number.isFinite(qty) || round3(qty) <= 0) throw new StockError("invalidQty", "Quantity must be greater than zero.");
  return qty;
};

/** Goods received (GRN). Post into the QC Hold location when inspection is pending. */
export function receiveStock(request: StockRequest & { unitCost: number }): StockMovement {
  // TODO(stage 6): reduce the PO balance and auto-lock for the waiting material request.
  return postMovement({ ...request, qty: positive(request.qty), type: "GRN" });
}

export function receiveFinishedGoods(request: StockRequest & { unitCost: number }): StockMovement {
  // TODO(stage 2): lock for the sales order being produced to.
  return postMovement({ ...request, qty: positive(request.qty), type: "FG_RECEIPT" });
}

/* ---------- locks ---------- */

const nowIso = () => new Date().toISOString();
const itemOf = (itemId: string) => {
  const item = items.find((i) => i.id === itemId);
  if (!item) throw new StockError("unknownItem", `Unknown item ${itemId}.`);
  return item;
};

/** Converts a requested quantity into the item's base UOM. */
export function toBaseQty(itemId: string, qty: number, uom: string): number {
  const item = itemOf(itemId);
  if (uom === item.uom) return qty;
  const factor = item.packs[uom];
  if (!factor) throw new StockError("unknownUom", `No conversion from ${uom} to ${item.uom} for ${item.sku}.`);
  return round3(qty * factor);
}

/** Lockable lots, oldest receipt first. QC Hold stock is never lockable. */
function freeLots(itemId: string) {
  const firstReceipt = new Map<string, string>();
  for (const m of ledger.movements()) {
    const key = `${m.locationId}|${m.batch}`;
    if (m.itemId === itemId && m.qty > 0 && !firstReceipt.has(key)) firstReceipt.set(key, m.createdAt);
  }
  return ledger.balancesFor(itemId)
    .filter((lot) => !isQcHold(lot.location))
    .map((lot) => ({ ...lot, free: round3(lot.qty - lockedOnLot(itemId, lot.location, lot.batch)), since: firstReceipt.get(`${lot.location}|${lot.batch}`) ?? "" }))
    .filter((lot) => lot.free > 0)
    .sort((a, b) => a.since.localeCompare(b.since));
}

const findLine = (mrLineId: string) => {
  for (const mr of mrSource()) {
    const line = mr.lines.find((l) => l.id === mrLineId);
    if (line) return { mr, line };
  }
  throw new StockError("unknownMr", `No material request line ${mrLineId}.`);
};

let lockSeq = 0;
/**
 * Locks stock for a request line: one lock per lot, oldest receipt first.
 * Throws rather than locking more than is available. Synchronous, so atomic here;
 * the Django version needs select_for_update.
 */
export function lockStock(itemId: string, qty: number, mrLineId: string, opts: { location?: LocationCode; batch?: string; by?: string } = {}): StockLock[] {
  const item = itemOf(itemId);
  const { mr } = findLine(mrLineId);
  if (mr.status !== "Open") throw new StockError("unknownMr", `${mr.number} is ${mr.status.toLowerCase()}; stock can’t be locked for it.`);
  let left = round3(positive(qty));
  const lots = freeLots(itemId).filter((l) => (!opts.location || l.location === opts.location) && (!opts.batch || l.batch === opts.batch));
  const free = Math.min(getAvailable(itemId, opts.location), round3(lots.reduce((sum, l) => sum + l.free, 0)));
  if (left > free) throw new StockError("insufficient", `Only ${free} ${item.uom} of ${item.sku} is available to lock.`);
  const created: StockLock[] = [];
  for (const lot of lots) {
    if (left <= 0) break;
    const take = Math.min(lot.free, left);
    const number = `LCK-26-${String(++lockSeq).padStart(4, "0")}`;
    const lock: StockLock = {
      id: number, number, itemId, location: lot.location, batch: lot.batch, qty: take, qtyIssued: 0, qtyReleased: 0,
      mrId: mr.id, mrLineId, productionRequestId: mr.productionRequestId, status: "Active", createdAt: nowIso(), createdBy: opts.by ?? "system",
    };
    locks.push(lock);
    created.push(lock);
    left = round3(left - take);
  }
  return created.map((l) => ({ ...l }));
}

const openLock = (lockId: string) => {
  const lock = locks.find((l) => l.id === lockId);
  if (!lock) throw new StockError("unknownLock", `No stock lock ${lockId}.`);
  if (!isOpen(lock)) throw new StockError("lockClosed", `${lock.number} is ${lock.status.toLowerCase()} and can’t be changed.`);
  return lock;
};
const refreshStatus = (lock: StockLock) => {
  lock.status = remaining(lock) > 0 ? (lock.qtyIssued > 0 ? "Partially issued" : "Active") : lock.qtyIssued > 0 ? "Issued" : "Released";
};

/** Releases the whole remaining quantity unless `qty` is given. */
export function releaseLock(lockId: string, qty: number | undefined, reason: string, by = "system"): StockLock {
  const lock = openLock(lockId);
  if (!reason.trim()) throw new StockError("reasonRequired", "A reason is required to release stock.");
  const amount = round3(positive(qty ?? remaining(lock)));
  if (amount > remaining(lock)) throw new StockError("invalidQty", `Only ${remaining(lock)} is left on ${lock.number}.`);
  lock.qtyReleased = round3(lock.qtyReleased + amount);
  Object.assign(lock, { reason: reason.trim(), releasedAt: nowIso(), releasedBy: by });
  refreshStatus(lock);
  return { ...lock };
}

/** ISSUE movement from the locked lot, then consumes the lock. */
export function issueMaterial(lockId: string, qty: number, by = "system"): StockMovement {
  const lock = openLock(lockId);
  const amount = round3(positive(qty));
  if (amount > remaining(lock)) throw new StockError("invalidQty", `Only ${remaining(lock)} is left on ${lock.number}.`);
  const { mr } = findLine(lock.mrLineId);
  // Posted straight to the ledger: this is the one movement allowed to use locked stock.
  const movement = ledger.post({
    itemId: lock.itemId, locationId: lock.location, batch: lock.batch, qty: -amount, type: "ISSUE",
    sourceDoc: { type: "MR", id: mr.number, lineId: lock.mrLineId }, createdBy: by,
  });
  lock.qtyIssued = round3(lock.qtyIssued + amount);
  refreshStatus(lock);
  return movement;
}

/* ---------- material requests: check, process, change ---------- */

const lineLocks = (mrLineId: string) => locks.filter((l) => l.mrLineId === mrLineId);
const lineLocked = (mrLineId: string) => round3(lineLocks(mrLineId).filter(isOpen).reduce((sum, l) => sum + remaining(l), 0));
const lineIssued = (mrLineId: string) => round3(lineLocks(mrLineId).reduce((sum, l) => sum + l.qtyIssued, 0));
const openShortage = (mrLineId: string) => shortages.find((s) => s.mrLineId === mrLineId && s.status !== "Cancelled" && s.status !== "Received");

/** Read-only preview. Two lines for one item share what's available, in order. */
export function checkAvailability(mr: MaterialRequest): LineCheck[] {
  const taken = new Map<string, number>();
  return mr.lines.map((line) => {
    const required = toBaseQty(line.itemId, line.qty, line.uom);
    const alreadyLocked = lineLocked(line.id);
    const need = Math.max(0, round3(required - alreadyLocked - lineIssued(line.id)));
    const available = Math.max(0, round3(getAvailable(line.itemId) - (taken.get(line.itemId) ?? 0)));
    const toLock = mr.status === "Open" ? Math.min(need, available) : 0;
    taken.set(line.itemId, round3((taken.get(line.itemId) ?? 0) + toLock));
    return { mrLineId: line.id, itemId: line.itemId, required, alreadyLocked, available, toLock, shortage: round3(need - toLock) };
  });
}

let shortageSeq = 0;
function setShortage(mr: MaterialRequest, mrLineId: string, itemId: string, qty: number, warnings: string[]) {
  const existing = openShortage(mrLineId);
  if (existing && existing.status !== "Pending purchase") {
    if (existing.qty !== qty) warnings.push(`${itemOf(itemId).sku}: the shortage is already ${existing.status.toLowerCase()} — check the purchase.`);
    return;
  }
  if (qty <= 0) {
    if (existing) existing.status = "Cancelled";
    return;
  }
  const details = { qty, requiredBy: mr.requiredBy, priority: mr.priority, source: mr.source };
  if (existing) Object.assign(existing, details);
  else shortages.push({ id: `SHT-${String(++shortageSeq).padStart(4, "0")}`, itemId, uom: itemOf(itemId).uom, mrId: mr.id, mrLineId, status: "Pending purchase", ...details });
}

/** Locks what it can and records the rest as shortages. Safe to run again. */
export function processMaterialRequest(mrId: string, by = "system") {
  const mr = getMaterialRequest(mrId);
  if (mr.status !== "Open") throw new StockError("unknownMr", `${mr.number} is ${mr.status.toLowerCase()}.`);
  // Convert every line first, so a bad unit fails before anything is locked.
  const required = new Map(mr.lines.map((l) => [l.id, toBaseQty(l.itemId, l.qty, l.uom)]));
  const created: StockLock[] = [];
  const warnings: string[] = [];
  for (const line of mr.lines) {
    const need = Math.max(0, round3(required.get(line.id)! - lineLocked(line.id) - lineIssued(line.id)));
    const toLock = Math.max(0, Math.min(need, getAvailable(line.itemId)));
    if (toLock > 0) created.push(...lockStock(line.itemId, toLock, line.id, { by }));
    setShortage(mr, line.id, line.itemId, round3(need - toLock), warnings);
  }
  return { locks: created, shortages: shortages.filter((s) => s.mrId === mr.id && s.status !== "Cancelled").map((s) => ({ ...s })), status: getMrMaterialStatus(mrId).status, warnings };
}

export function getMrMaterialStatus(mrId: string): MrStatus {
  const lines = getMaterialRequest(mrId).lines.map((line) => ({
    mrLineId: line.id, itemId: line.itemId, required: toBaseQty(line.itemId, line.qty, line.uom),
    locked: lineLocked(line.id), issued: lineIssued(line.id), shortage: openShortage(line.id)?.qty ?? 0,
  }));
  const covered = (l: (typeof lines)[number]) => round3(l.locked + l.issued);
  const status: MaterialStatus = lines.length && lines.every((l) => covered(l) >= l.required) ? "Material ready"
    : lines.some((l) => covered(l) > 0) ? "Partially ready" : "Pending";
  return { status, lines };
}

/** Newest locks first, so FIFO stock stays locked. */
function releaseFromLine(mrLineId: string, qty: number, reason: string, by: string) {
  let left = qty;
  for (const lock of lineLocks(mrLineId).filter(isOpen).reverse()) {
    if (left <= 0) break;
    const take = Math.min(remaining(lock), left);
    releaseLock(lock.id, take, reason, by);
    left = round3(left - take);
  }
}

/** Call after a material request is edited, cancelled or closed. */
export function handleMrChange(mrId: string, by = "system"): { warnings: string[] } {
  const mr = getMaterialRequest(mrId);
  const warnings: string[] = [];
  const lineIds = new Set(mr.lines.map((l) => l.id));
  const processed = locks.some((l) => l.mrId === mrId) || shortages.some((s) => s.mrId === mrId);
  const dropped = (mrLineId: string) => mr.status !== "Open" || !lineIds.has(mrLineId);

  for (const lock of locks.filter((l) => l.mrId === mrId && isOpen(l) && dropped(l.mrLineId))) {
    releaseLock(lock.id, undefined, mr.status === "Open" ? "Line removed from the request" : `Request ${mr.status.toLowerCase()}`, by);
  }
  for (const shortage of shortages.filter((s) => s.mrId === mrId && dropped(s.mrLineId))) {
    if (shortage.status === "Pending purchase" || shortage.status === "In PR") shortage.status = "Cancelled";
    else if (shortage.status === "Ordered") warnings.push(`${itemOf(shortage.itemId).sku}: already ordered — cancel it with the supplier or keep it as stock.`);
  }
  if (mr.status !== "Open" || !processed) return { warnings };

  for (const line of mr.lines) {
    const excess = round3(lineLocked(line.id) + lineIssued(line.id) - toBaseQty(line.itemId, line.qty, line.uom));
    if (excess > 0) releaseFromLine(line.id, Math.min(excess, lineLocked(line.id)), "Requested quantity reduced", by);
  }
  warnings.push(...processMaterialRequest(mrId, by).warnings);
  return { warnings };
}

export const getLocks = (): (StockLock & { remaining: number; orphan: boolean })[] =>
  locks.map((l) => {
    const mr = mrSource().find((m) => m.id === l.mrId);
    return { ...l, remaining: remaining(l), orphan: isOpen(l) && mr?.status !== "Open" };
  });
export const getShortages = (): Shortage[] => shortages.map((s) => ({ ...s }));

/** Without a batch, takes the oldest batches first. All-or-nothing. */
export function dispatchGoods(request: StockRequest): StockMovement[] {
  if (isQcHold(request.locationId)) throw new StockError("qcHold", "Stock in QC Hold can’t be dispatched.");
  let left = positive(request.qty);
  const parts: MovementInput[] = [];
  const lots = request.batch ? [] : ledger.balancesFor(request.itemId)
    .filter((b) => b.location === request.locationId && b.batch)
    .map((b) => ({ batch: b.batch, qty: round3(b.qty - lockedOnLot(request.itemId, b.location, b.batch)) }))
    .filter((b) => b.qty > 0);
  for (const lot of lots) {
    if (left <= 0) break;
    const take = Math.min(lot.qty, left);
    parts.push({ ...request, batch: lot.batch, qty: -take, type: "DISPATCH" });
    left = round3(left - take);
  }
  // Untracked items, an explicit batch, or a shortfall (which the ledger rejects).
  if (left > 0) {
    if (parts.length) parts[parts.length - 1].qty -= left;
    else parts.push({ ...request, qty: -left, type: "DISPATCH" });
  }
  // TODO(stage 2): consume the sales order lock.
  return postMovements(parts);
}

/* ---------- demo state ---------- */
// Two requests already processed (one partly issued), one cancelled without releasing its lock.
processMaterialRequest("mr_1004", "Arun Menon");
processMaterialRequest("mr_1007", "Arun Menon");
{
  const [zinc, flux] = ["mr_1007_l1", "mr_1007_l2"].map((line) => lineLocks(line)[0]);
  if (zinc) issueMaterial(zinc.id, Math.round(remaining(zinc) / 2), "Arun Menon");
  if (flux) issueMaterial(flux.id, remaining(flux), "Arun Menon");
  const cancelled = demoMaterialRequests.find((m) => m.id === "mr_1006")!;
  cancelled.status = "Open";
  const [hcl] = lockStock(cancelled.lines[0].itemId, 400, "mr_1006_l1", { by: "Arun Menon" });
  releaseLock(hcl.id, 50, "Smaller batch planned", "Priya Nair");
  cancelled.status = "Cancelled";
}
