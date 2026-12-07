/**
 * Mock inventory API (DRF shapes, 300 ms latency). Replace bodies with real
 * requests to e.g. /api/inventory/items/ — hooks and pages stay unchanged.
 */
import { ApiError, devFlags, matches, nowIso, order, paginate, respond, uid, type ListParams } from "../../procurement/api/http";
import { serverCan, serverUserName } from "../../procurement/api";
import { importHistory, items } from "./seed";
import { itemValueFils, stockStatus, totalValueFils } from "../lib/inventory";
import type { ExistingItem } from "../lib/inventory";
import type { Paginated } from "../../procurement/types";
import type { ImportCommitRow, ImportMode, ImportRecord, InventoryItem, InventorySummary } from "../types";
import { LOCATIONS } from "../types";

export type { ListParams };

type StoredItem = (typeof items)[number];

function present(s: StoredItem): InventoryItem {
  const qty = Math.round(s.stock.reduce((a, b) => a + b.qty, 0) * 1000) / 1000;
  const primary = [...s.stock].sort((a, b) => b.qty - a.qty)[0]?.location ?? "WH-A";
  const showValue = serverCan("inventory.value");
  return {
    ...s,
    qty,
    location: primary,
    status: stockStatus(qty, s.reorderLevel),
    unitCostFils: showValue ? s.unitCostFils : null,
    valueFils: showValue ? itemValueFils(qty, s.unitCostFils ?? 0) : null,
  };
}

function filtered(params: ListParams) {
  // `import=<id>` limits the list to the SKUs touched by that import ("View in Inventory").
  const fromImport = params.import ? importHistory.find((h) => h.id === params.import)?.skus ?? [] : null;
  const skus = fromImport ? new Set(fromImport.map((x) => x.toLowerCase())) : null;
  return items.map(present).filter((i) =>
    matches(params.search, i.sku, i.name, i.spec) &&
    (!params.type || i.type === params.type) &&
    (!params.location || i.stock.some((s) => s.location === params.location)) &&
    (!params.status || i.status === params.status) &&
    (!params.incoming || i.incomingQty > 0) &&
    (!skus || skus.has(i.sku.toLowerCase())),
  );
}

export const inventoryApi = {
  list: (params: ListParams = {}): Promise<Paginated<InventoryItem>> =>
    respond(() => {
      if (devFlags.failLists) throw new ApiError(500, "errors.server");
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
      if (devFlags.failLists) throw new ApiError(500, "errors.server");
      const all = items.map(present);
      return {
        valueFils: serverCan("inventory.value") ? totalValueFils(items.map((i) => ({ qty: i.stock.reduce((a, b) => a + b.qty, 0), unitCostFils: i.unitCostFils ?? 0 }))) : null,
        locations: new Set(items.flatMap((i) => i.stock.map((s) => s.location))).size,
        low: all.filter((i) => i.status === "low").length,
        out: all.filter((i) => i.status === "out").length,
        check: all.filter((i) => i.status === "check").length,
        inbound: all.filter((i) => i.incomingQty > 0).length,
        total: all.length,
        lastUpdated: all.map((i) => i.updatedAt).sort().at(-1) ?? null,
      };
    }),
  get: (id: string) =>
    respond(() => {
      const s = items.find((i) => i.id === id);
      if (!s) throw new ApiError(404, "errors.notFound");
      return present(s);
    }),
  /** Current stock keyed for import review (SKU lower-cased). Requires import permission. */
  lookup: () =>
    respond(() => {
      if (!serverCan("inventory.import")) throw new ApiError(403, "errors.forbidden");
      return items.map<ExistingItem>((i) => ({
        sku: i.sku, uom: i.uom, unitCostFils: i.unitCostFils ?? 0,
        qty: i.stock.reduce((a, b) => a + b.qty, 0),
        byLocation: Object.fromEntries(i.stock.map((s) => [s.location, s.qty])),
      }));
    }),
};

export const importsApi = {
  list: () => respond(() => importHistory),
  findDuplicate: (fileName: string, size: number) =>
    respond(() => importHistory.find((h) => h.fileName === fileName && h.size === size) ?? null),
  /** Applies valid rows: each row sets the qty at its location; new SKUs are created. */
  commit: (input: { fileName: string; size: number; mode: ImportMode; rows: ImportCommitRow[]; failed: number; originalUrl?: string; errorCsv?: string }) =>
    respond(() => {
      if (!serverCan("inventory.import")) throw new ApiError(403, "errors.forbidden");
      const at = nowIso();
      for (const r of input.rows) {
        const existing = items.find((i) => i.sku.toLowerCase() === r.sku.toLowerCase());
        if (existing) {
          const slot = existing.stock.find((s) => s.location === r.location);
          if (slot) slot.qty = r.qty; else existing.stock.push({ location: r.location, qty: r.qty });
          if (input.mode !== "qty_only") {
            existing.name = r.name || existing.name;
            if (r.spec) existing.spec = r.spec;
            if (r.type) existing.type = r.type;
            if (r.unitCostFils != null) existing.unitCostFils = r.unitCostFils;
            if (r.reorderLevel != null) existing.reorderLevel = r.reorderLevel;
          }
          existing.updatedAt = at;
        } else {
          items.push({
            id: uid("inv"), sku: r.sku, name: r.name, type: r.type ?? "RM", spec: r.spec, uom: r.uom,
            unitCostFils: r.unitCostFils ?? 0, reorderLevel: r.reorderLevel, stock: [{ location: r.location, qty: r.qty }],
            incomingQty: 0, updatedAt: at,
          });
        }
      }
      const ok = input.rows.length;
      const record: ImportRecord = {
        id: uid("imp"), at, fileName: input.fileName, size: input.size, user: serverUserName(), mode: input.mode,
        ok, failed: input.failed, status: ok === 0 ? "Failed" : input.failed ? "Partial" : "Completed",
        originalUrl: input.originalUrl, errorCsv: input.errorCsv, skus: input.rows.map((r) => r.sku),
      };
      importHistory.unshift(record);
      return record;
    }),
};

export const locationName = (code: string) => LOCATIONS.find((l) => l.code === code)?.name ?? code;
