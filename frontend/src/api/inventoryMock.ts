/** Sales adapter for the shared demo Inventory service. No independent stock store. */
import * as stock from "../features/inventory/services";
import { round3 } from "../features/inventory/lib/ledger";
import { items as catalogSeed } from "./salesMasterData";
import type { CatalogItem } from "../types/quotation";

const catalog = new Map<string, { itemId: string; factor: number | null }>();
const unit = (value: string) => (({ "m²": "sqm", nos: "pcs" } as Record<string, string>)[value] ?? value);

/** The backend declares stockability and conversions; new items have zero stock. */
export function registerCatalogStock(items: CatalogItem[]) {
  for (const item of items) {
    const existing = stock.findStockItem(item.code);
    if (item.isStocked === false || (!existing && item.isStocked !== true)) {
      catalog.delete(item.id);
      continue;
    }
    const baseUom = unit(item.baseUom ?? item.uom);
    const row = existing ?? stock.registerStockItem({ ref: item.id, code: item.code, name: item.name, specification: item.specification, baseUom });
    if (unit(row.uom) !== baseUom) throw new stock.StockError("unknownUom", `Inventory and catalog base units differ for ${item.code}.`);
    const factor = item.salesToBaseFactor !== undefined ? item.salesToBaseFactor : (unit(item.uom) === baseUom ? 1 : null);
    catalog.set(item.id, { itemId: row.id, factor });
  }
}
registerCatalogStock(catalogSeed);

const delay = () => new Promise((resolve) => setTimeout(resolve, 200));
export const isStocked = (itemId: string | null) => !!itemId && catalog.has(itemId);
function reference(itemId: string) {
  const row = catalog.get(itemId);
  if (row && (row.factor === null || !Number.isFinite(row.factor) || row.factor <= 0))
    throw new stock.StockError("unknownUom", "Set a catalog conversion between sales and base units before allocating stock.");
  return row as { itemId: string; factor: number } | undefined;
}
export function availableNow(itemId: string, excludeOrderId?: string): number | null {
  const row = reference(itemId);
  return row ? round3(stock.getAvailableForSales(row.itemId, excludeOrderId) / row.factor) : null;
}
export async function getAvailable(itemId: string, excludeOrderId?: string) {
  await delay();
  return availableNow(itemId, excludeOrderId);
}
export async function getAvailability(itemIds: string[], excludeOrderId?: string) {
  await delay();
  return Object.fromEntries([...new Set(itemIds)].map((id) => [id, availableNow(id, excludeOrderId)])) as Record<string, number | null>;
}
export function reserve(orderId: string, lineId: string, itemId: string, qty: number) {
  const row = reference(itemId);
  return row ? round3(stock.reserveSalesStock(orderId, lineId, row.itemId, round3(qty * row.factor)) / row.factor) : 0;
}
export const releaseReservation = stock.releaseSalesReservation;

/** Issue every stock line together; an unavailable later line cannot partially load a dispatch. */
export function issueStocks(orderId: string, lines: { lineId: string; itemId: string; qty: number }[], createdBy = "Sales", dispatchRef = orderId): boolean {
  const stockLines = lines.flatMap((line) => {
    const row = reference(line.itemId);
    return row ? [{ ...line, itemId: row.itemId, qty: round3(line.qty * row.factor) }] : [];
  });
  try {
    stock.dispatchSalesStock(orderId, stockLines, createdBy, dispatchRef);
    return true;
  } catch (error) {
    if (error instanceof stock.StockError && error.code === "insufficient") return false;
    throw error;
  }
}
export const issueStock = (orderId: string, lineId: string, itemId: string, qty: number) => issueStocks(orderId, [{ lineId, itemId, qty }]);

/** Demo adjustment uses Inventory's ledger and respects production and sales locks. */
export function simulateStockChange(itemId: string, delta: number) {
  const row = reference(itemId);
  if (!row || !Number.isFinite(delta) || !delta) return;
  if (delta > 0) {
    stock.postMovement({ itemId: row.itemId, locationId: "WH-B", qty: round3(delta * row.factor), type: "ADJUSTMENT", sourceDoc: { type: "ADJ", id: "sales-demo" }, createdBy: "Sales demo" });
    return;
  }
  let left = Math.min(-round3(delta * row.factor), stock.getAvailable(row.itemId));
  const inputs = [];
  for (const lot of stock.getBalances(row.itemId).filter((r) => r.location !== "QC")) {
    const take = round3(Math.min(left, lot.qty - stock.getLockedOnLot(row.itemId, lot.location, lot.batch)));
    if (take > 0) inputs.push({ itemId: row.itemId, locationId: lot.location, batch: lot.batch, qty: -take, type: "ADJUSTMENT" as const, sourceDoc: { type: "ADJ", id: "sales-demo" }, createdBy: "Sales demo" });
    left = round3(left - Math.max(take, 0));
    if (left <= 0) break;
  }
  stock.postMovements(inputs);
}
