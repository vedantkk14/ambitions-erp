/** Mock endpoints for locks, shortages and the stand-in material requests. */
import { ApiError, devFlags, matches, order, paginate, respond, type ListParams } from "../../procurement/api/http";
import { serverCan, serverUserName } from "../../procurement/api";
import { items } from "./seed";
import * as stock from "../services";
import type { Paginated } from "../../procurement/types";
import type { LineCheck, MaterialRequest, MrStatus, Shortage, StockLock } from "../types";

export type LockRow = StockLock & { remaining: number; orphan: boolean; sku: string; name: string; uom: string; mrNumber: string };
export type MrView = MaterialRequest & { material: MrStatus; lineItems: Record<string, { sku: string; name: string; uom: string }> };
export type PreviewLine = LineCheck & { sku: string; name: string; uom: string };
export interface ShortageGroup {
  itemId: string; sku: string; name: string; uom: string; qty: number; requiredBy: string; mrCount: number;
  lines: (Shortage & { mrNumber: string })[];
}

const item = (id: string) => items.find((i) => i.id === id)!;
const mrNumber = (id: string) => stock.getMaterialRequests().find((m) => m.id === id)?.number ?? id;
const guard = () => { if (devFlags.failLists) throw new ApiError(500, "errors.server"); };
/** Stock errors carry a readable message; surface it as a 409. */
const readable = <T,>(fn: () => T): T => {
  try { return fn(); } catch (e) { throw e instanceof stock.StockError ? new ApiError(409, e.message) : e; }
};
const act = <T,>(fn: () => T) => respond(() => {
  if (!serverCan("inventory.lock")) throw new ApiError(403, "errors.forbidden");
  return readable(fn);
});

const lockRows = (): LockRow[] =>
  stock.getLocks().map((l) => ({ ...l, sku: item(l.itemId).sku, name: item(l.itemId).name, uom: item(l.itemId).uom, mrNumber: mrNumber(l.mrId) }));

const filtered = (params: ListParams) => lockRows().filter((l) =>
  (!params.status || l.status === params.status) &&
  (!params.orphan || l.orphan) &&
  matches(params.search, l.number, l.sku, l.name, l.mrNumber, l.productionRequestId, l.batch));

const view = (mr: MaterialRequest): MrView => ({
  ...mr,
  material: stock.getMrMaterialStatus(mr.id),
  lineItems: Object.fromEntries(mr.lines.map((l) => [l.id, { sku: item(l.itemId).sku, name: item(l.itemId).name, uom: item(l.itemId).uom }])),
});

export const locksApi = {
  sales: (itemId?: string) => respond(() => {
    guard();
    return stock.getSalesReservations(itemId).map((row) => ({ ...row, sku: item(row.itemId).sku, name: item(row.itemId).name, uom: item(row.itemId).uom }));
  }),
  list: (params: ListParams = {}): Promise<Paginated<LockRow>> =>
    respond(() => { guard(); return paginate(order(filtered(params), params.ordering ?? "-number"), params, "inventory/locks"); }),
  counts: (params: ListParams = {}) => respond(() => {
    const rows = filtered({ ...params, status: undefined });
    const out: Record<string, number> = { all: rows.length };
    for (const l of rows) out[l.status] = (out[l.status] ?? 0) + 1;
    return out;
  }),
  summary: () => respond(() => {
    guard();
    const open = stock.getLocks().filter((l) => l.status === "Active" || l.status === "Partially issued");
    return {
      active: open.length,
      valueFils: serverCan("inventory.value") ? Math.round(open.reduce((sum, l) => sum + l.remaining * stock.getAverageCost(l.itemId), 0)) : null,
      partial: stock.getMaterialRequests().filter((m) => m.status === "Open" && stock.getMrMaterialStatus(m.id).status === "Partially ready").length,
      orphans: open.filter((l) => l.orphan).length,
    };
  }),
  forItem: (itemId: string) => respond(() => { guard(); return lockRows().filter((l) => l.itemId === itemId).reverse(); }),
  release: (ids: string[], qty: number | undefined, reason: string) =>
    act(() => ids.map((id) => stock.releaseLock(id, qty, reason, serverUserName()))),
};

export const mrApi = {
  list: () => respond(() => { guard(); return stock.getMaterialRequests().map(view); }),
  preview: (mrId: string) => respond(() => {
    guard();
    return readable(() => stock.checkAvailability(stock.getMaterialRequest(mrId))
      .map<PreviewLine>((l) => ({ ...l, sku: item(l.itemId).sku, name: item(l.itemId).name, uom: item(l.itemId).uom })));
  }),
  process: (mrId: string) => act(() => stock.processMaterialRequest(mrId, serverUserName())),
  /** Stand-in for Production's own cancel action. */
  cancel: (mrId: string) => act(() => {
    stock.getMaterialRequest(mrId).status = "Cancelled";
    return stock.handleMrChange(mrId, serverUserName());
  }),
};

export const shortagesApi = {
  grouped: () => respond(() => {
    guard();
    const groups = new Map<string, ShortageGroup>();
    for (const s of stock.getShortages().filter((x) => x.status !== "Cancelled" && x.status !== "Received")) {
      const g = groups.get(s.itemId) ?? { itemId: s.itemId, sku: item(s.itemId).sku, name: item(s.itemId).name, uom: s.uom, qty: 0, requiredBy: s.requiredBy, mrCount: 0, lines: [] };
      g.qty = Math.round((g.qty + s.qty) * 1000) / 1000;
      if (s.requiredBy < g.requiredBy) g.requiredBy = s.requiredBy;
      g.lines.push({ ...s, mrNumber: mrNumber(s.mrId) });
      g.mrCount = new Set(g.lines.map((l) => l.mrId)).size;
      groups.set(s.itemId, g);
    }
    return [...groups.values()].sort((a, b) => a.requiredBy.localeCompare(b.requiredBy));
  }),
};
