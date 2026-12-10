/**
 * Mock inventory API (DRF shapes, 300 ms latency). Replace bodies with real
 * requests to e.g. /api/inventory/items/ — hooks and pages stay unchanged.
 */
import { ApiError, devFlags, matches, nowIso, order, paginate, respond, uid, type ListParams } from "../../procurement/api/http";
import { serverCan, serverUserName } from "../../procurement/api";
import { importHistory, items } from "./seed";
import { stockStatus } from "../lib/inventory";
import type { ExistingItem } from "../lib/inventory";
import { balanceKey } from "../lib/inventory";
import { round3 } from "../lib/ledger";
import * as stock from "../services";
import type { Paginated } from "../../procurement/types";
import type { ImportCommitRow, ImportRecord, InventoryItem, InventorySummary, ItemMaster, LedgerRow, LocationCode, StockMovement } from "../types";
import { LOCATIONS } from "../types";

export type { ListParams };

/** `location` scopes the quantities; status always reflects the item as a whole. */
function present(item: ItemMaster, movements: StockMovement[], location?: LocationCode): InventoryItem {
  const balances = stock.getBalances(item.id);
  const summary = stock.getStockSummary(item.id, location);
  const showValue = serverCan("inventory.value");
  const byLocation = new Map<LocationCode, number>();
  for (const b of balances) byLocation.set(b.location, (byLocation.get(b.location) ?? 0) + b.qty);
  return {
    ...item,
    // With no stock anywhere, show where the item last moved.
    location: location ?? [...byLocation].sort((a, b) => b[1] - a[1])[0]?.[0] ?? movements.filter((m) => m.itemId === item.id).at(-1)?.locationId ?? "WH-A",
    stock: balances,
    onHand: summary.onHand, locked: summary.locked, inInspection: summary.inInspection,
    available: summary.available, onOrder: summary.onOrder,
    status: stockStatus(location ? stock.getAvailable(item.id) : summary.available, item.reorderLevel),
    unitCostFils: showValue ? Math.round(stock.getAverageCost(item.id)) : null,
    valueFils: showValue ? summary.value : null,
    updatedAt: movements.reduce((latest, m) => (m.itemId === item.id && m.createdAt > latest ? m.createdAt : latest), ""),
  };
}

const presentAll = (location?: LocationCode) => {
  const movements = stock.getMovements();
  return items.map((i) => present(i, movements, location));
};

function filtered(params: ListParams) {
  // `import=<id>` limits the list to the SKUs touched by that import ("View in Inventory").
  const fromImport = params.import ? importHistory.find((h) => h.id === params.import)?.skus ?? [] : null;
  const skus = fromImport ? new Set(fromImport.map((x) => x.toLowerCase())) : null;
  const location = (params.location || undefined) as LocationCode | undefined;
  return presentAll(location).filter((i) =>
    matches(params.search, i.sku, i.name, i.spec) &&
    (!params.type || i.type === params.type) &&
    (!location || i.stock.some((s) => s.location === location)) &&
    (!params.status || i.status === params.status) &&
    (!params.inspection || i.inInspection > 0) &&
    (!skus || skus.has(i.sku.toLowerCase())),
  );
}

/** Ledger rows, newest first. A running balance needs one item (and, on the ledger page, one location). */
function ledgerRows(params: ListParams, itemCard = false): LedgerRow[] {
  const showValue = serverCan("inventory.value");
  const byId = new Map(items.map((i) => [i.id, i]));
  const withBalance = !!params.item && (itemCard || !!params.location);
  let running = 0;
  const rows = stock.getMovements()
    .filter((m) => (!params.item || m.itemId === params.item) && (!params.location || m.locationId === params.location))
    .map<LedgerRow>((m) => {
      const item = byId.get(m.itemId)!;
      running = round3(running + m.qty);
      return { ...m, sku: item.sku, name: item.name, uom: item.uom, unitCost: showValue ? m.unitCost : null, balance: withBalance ? running : null };
    });
  const dubaiDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Dubai" });
  // Type, date and search filters hide rows but never change the balance.
  return rows.filter((r) =>
    (!params.type || r.type === params.type) &&
    (!params.from || dubaiDay(r.createdAt) >= String(params.from)) &&
    (!params.to || dubaiDay(r.createdAt) <= String(params.to)) &&
    matches(params.search, r.sourceDoc.id, r.sourceDoc.type, r.sku, r.name, r.batch),
  ).reverse();
}

const guard = () => { if (devFlags.failLists) throw new ApiError(500, "errors.server"); };

export const inventoryApi = {
  list: (params: ListParams = {}): Promise<Paginated<InventoryItem>> =>
    respond(() => {
      guard();
      return paginate(order(filtered(params), params.ordering ?? "sku"), params, "inventory/items");
    }),
  /** Counts per type for the current non-type filters (tab badges). */
  counts: (params: ListParams = {}) =>
    respond(() => {
      const rows = filtered({ ...params, type: undefined });
      const out: Record<string, number> = { all: rows.length };
      for (const r of rows) out[r.type] = (out[r.type] ?? 0) + 1;
      return out;
    }),
  summary: (): Promise<InventorySummary> =>
    respond(() => {
      guard();
      const all = presentAll();
      return {
        valueFils: serverCan("inventory.value") ? all.reduce((sum, i) => sum + (i.valueFils ?? 0), 0) : null,
        locations: new Set(all.flatMap((i) => i.stock.map((s) => s.location))).size,
        low: all.filter((i) => i.status === "low").length,
        out: all.filter((i) => i.status === "out").length,
        inInspection: all.filter((i) => i.inInspection > 0).length,
        total: all.length,
        lastUpdated: all.map((i) => i.updatedAt).sort().at(-1) ?? null,
      };
    }),
  get: (id: string) =>
    respond(() => {
      const item = items.find((i) => i.id === id);
      if (!item) throw new ApiError(404, "errors.notFound");
      return present(item, stock.getMovements());
    }),
  itemOptions: () => respond(() => items.map((i) => ({ value: i.id, label: `${i.sku} · ${i.name}` }))),
  /** Current balances for import review (SKU lower-cased). Requires import permission. */
  lookup: () =>
    respond(() => {
      if (!serverCan("inventory.import")) throw new ApiError(403, "errors.forbidden");
      return items.map<ExistingItem>((i) => ({
        sku: i.sku, name: i.name, uom: i.uom, batchTracked: i.batchTracked, unitCostFils: Math.round(stock.getAverageCost(i.id)),
        balances: Object.fromEntries(stock.getBalances(i.id).map((b) => [balanceKey(b.location, b.batch), b.qty])),
        locked: Object.fromEntries(stock.getBalances(i.id).map((b) => [balanceKey(b.location, b.batch), stock.getLockedOnLot(i.id, b.location, b.batch)])),
      }));
    }),
};

export const ledgerApi = {
  list: (params: ListParams = {}): Promise<Paginated<LedgerRow>> =>
    respond(() => {
      guard();
      return paginate(ledgerRows(params), params, "inventory/movements");
    }),
  stockCard: (itemId: string) => respond(() => { guard(); return ledgerRows({ item: itemId }, true); }),
};

export const importsApi = {
  list: () => respond(() => importHistory),
  findDuplicate: (fileName: string, size: number) =>
    respond(() => importHistory.find((h) => h.fileName === fileName && h.size === size) ?? null),
  /** Each row is a counted quantity; the difference is posted as an OPENING movement. All or nothing. */
  commit: (input: { fileName: string; size: number; rows: ImportCommitRow[]; failed: number; originalUrl?: string; errorCsv?: string }) =>
    respond(() => {
      if (!serverCan("inventory.import")) throw new ApiError(403, "errors.forbidden");
      const id = uid("imp");
      const user = serverUserName();
      const movements = input.rows.flatMap((r, line) => {
        const item = items.find((i) => i.sku.toLowerCase() === r.sku.toLowerCase());
        if (!item) throw new ApiError(400, `Unknown item ${r.sku}.`);
        // Batches match case-insensitively; keep the spelling already on the books.
        const existing = stock.getBalances(item.id).find((b) => b.location === r.location && b.batch.toLowerCase() === r.batch.toLowerCase());
        const batch = existing?.batch ?? r.batch;
        const delta = round3(r.qty - (existing?.qty ?? 0));
        return delta === 0 ? [] : [{
          itemId: item.id, locationId: r.location, batch, qty: delta, unitCost: r.unitCostFils ?? undefined,
          type: "OPENING" as const, sourceDoc: { type: "IMPORT", id, lineId: String(line + 1) }, createdBy: user,
        }];
      });
      stock.postMovements(movements);
      const ok = input.rows.length;
      const record: ImportRecord = {
        id, at: nowIso(), fileName: input.fileName, size: input.size, user,
        ok, failed: input.failed, status: ok === 0 ? "Failed" : input.failed ? "Partial" : "Completed",
        originalUrl: input.originalUrl, errorCsv: input.errorCsv, skus: [...new Set(input.rows.map((r) => r.sku))],
      };
      importHistory.unshift(record);
      return record;
    }),
};

export const locationName = (code: string) => LOCATIONS.find((l) => l.code === code)?.name ?? code;
