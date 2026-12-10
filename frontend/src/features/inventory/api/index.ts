/** Inventory API client: `/api/v1/inventory/stock/…`, mapped to the shapes the screens use. */
import { apiRequest } from "../../../shared/auth/api";
import type { ListParams } from "../../procurement/api/http";
import type { Paginated } from "../../procurement/types";
import { balanceKey, type ExistingItem } from "../lib/inventory";
import type {
  ImportCommitRow, ImportRecord, InventoryItem, InventorySummary, ItemType, LedgerRow, MovementType,
  StockAtLocation, StockLocation, StockStatus, Uom,
} from "../types";

export type { ListParams };

const BASE = "/api/v1/inventory/stock/";

const query = (params: ListParams) => {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") q.set(key, String(value));
  const text = q.toString();
  return text ? `?${text}` : "";
};
const get = <T,>(path: string) => apiRequest<T>(`${BASE}${path}`);

interface StockDto {
  id: string; sku: string; name: string; type: ItemType; spec: string; uom: Uom; batch_tracked: boolean;
  reorder_level: number | null; location: string; stock: StockAtLocation[]; on_hand: number; locked: number;
  in_inspection: number; available: number; on_order: number; status: StockStatus; unit_cost: number | null; value: number | null;
  updated_at: string | null;
}
interface MovementDto {
  id: string; item_id: string; sku: string; name: string; uom: Uom; location: string; batch: string; qty: number;
  unit_cost: number | null; type: MovementType; source_type: string; source_id: string; source_line_id: string;
  created_at: string; created_by: string; balance: number | null;
}
interface OverviewDto {
  value: number | null; locations: number; low: number; out: number; in_inspection: number; total: number;
  last_updated: string | null; type_counts: Record<string, number>;
}
interface ImportDto {
  id: number; file_name: string; size: number; ok_rows: number; failed_rows: number; skus: string[];
  error_csv: string; created_at: string; user: string;
}

const altUom = (uom: Uom): InventoryItem["altUom"] =>
  uom === "kg" ? { uom: "MT", factor: 0.001 } : uom === "MT" ? { uom: "kg", factor: 1000 } : null;

const toItem = (d: StockDto): InventoryItem => ({
  id: d.id, sku: d.sku, name: d.name, type: d.type, spec: d.spec, uom: d.uom, batchTracked: d.batch_tracked,
  reorderLevel: d.reorder_level, altUom: altUom(d.uom), packs: {},
  location: d.location, stock: d.stock, onHand: d.on_hand, locked: d.locked, inInspection: d.in_inspection,
  available: d.available, onOrder: d.on_order ?? 0, status: d.status, unitCostFils: d.unit_cost, valueFils: d.value,
  updatedAt: d.updated_at ?? "",
});

const toRow = (d: MovementDto): LedgerRow => ({
  id: d.id, itemId: d.item_id, sku: d.sku, name: d.name, uom: d.uom, locationId: d.location, batch: d.batch,
  qty: d.qty, unitCost: d.unit_cost, type: d.type,
  sourceDoc: { type: d.source_type, id: d.source_id, lineId: d.source_line_id },
  createdAt: d.created_at, createdBy: d.created_by, balance: d.balance,
});

/** The uploaded file itself stays in the browser, so it is only downloadable this session. */
const originals = new Map<number, string>();

const toImport = (d: ImportDto): ImportRecord => ({
  id: String(d.id), at: d.created_at, fileName: d.file_name, size: d.size, user: d.user, ok: d.ok_rows,
  failed: d.failed_rows, status: d.ok_rows === 0 ? "Failed" : d.failed_rows ? "Partial" : "Completed",
  errorCsv: d.error_csv || undefined, originalUrl: originals.get(d.id), skus: d.skus,
});

const page = async <D, T>(path: string, map: (d: D) => T): Promise<Paginated<T>> => {
  const result = await get<Paginated<D>>(path);
  return { ...result, results: result.results.map(map) };
};

export const inventoryApi = {
  list: (params: ListParams = {}): Promise<Paginated<InventoryItem>> => page<StockDto, InventoryItem>(`summary/${query(params)}`, toItem),
  /** Counts per type for the current non-type filters (tab badges). */
  counts: async (params: ListParams = {}) =>
    (await get<OverviewDto>(`overview/${query({ ...params, type: undefined })}`)).type_counts,
  summary: async (): Promise<InventorySummary> => {
    const d = await get<OverviewDto>("overview/");
    return {
      valueFils: d.value, locations: d.locations, low: d.low, out: d.out, inInspection: d.in_inspection,
      total: d.total, lastUpdated: d.last_updated,
    };
  },
  get: async (id: string) => toItem(await get<StockDto>(`items/${encodeURIComponent(id)}/`)),
  itemOptions: async () =>
    (await get<Paginated<StockDto>>("summary/?page_size=1000")).results.map((i) => ({ value: i.id, label: `${i.sku} · ${i.name}` })),
  /** Current balances for import review. Requires import permission. */
  lookup: async (): Promise<ExistingItem[]> => {
    const rows = await get<(Pick<StockDto, "sku" | "name" | "uom" | "batch_tracked" | "unit_cost"> & { stock: (StockAtLocation & { locked: number })[] })[]>("lookup/");
    return rows.map((i) => ({
      sku: i.sku, name: i.name, uom: i.uom, batchTracked: i.batch_tracked, unitCostFils: i.unit_cost ?? 0,
      balances: Object.fromEntries(i.stock.map((s) => [balanceKey(s.location, s.batch), s.qty])),
      locked: Object.fromEntries(i.stock.map((s) => [balanceKey(s.location, s.batch), s.locked])),
    }));
  },
};

export const ledgerApi = {
  list: (params: ListParams = {}): Promise<Paginated<LedgerRow>> => page<MovementDto, LedgerRow>(`movements/${query(params)}`, toRow),
  /** Latest 100 movements of one item, newest first. */
  stockCard: async (itemId: string) =>
    (await get<{ movements: MovementDto[] }>(`items/${encodeURIComponent(itemId)}/`)).movements.map(toRow),
};

const history = async () => (await get<Paginated<ImportDto>>("import/?page_size=50")).results.map(toImport);

export const importsApi = {
  list: history,
  findDuplicate: async (fileName: string, size: number) =>
    (await history()).find((h) => h.fileName === fileName && h.size === size) ?? null,
  /** Each row is a counted quantity; the server posts the difference. All or nothing. */
  commit: async (input: { fileName: string; size: number; rows: ImportCommitRow[]; failed: number; originalUrl?: string; errorCsv?: string }) => {
    const record = await apiRequest<ImportDto>(`${BASE}import/`, {
      file_name: input.fileName, size: input.size, failed: input.failed, error_csv: input.errorCsv ?? "",
      rows: input.rows.map((r) => ({ sku: r.sku, qty: r.qty, location: r.location, batch: r.batch, unit_cost: r.unitCostFils })),
    });
    if (input.originalUrl) originals.set(record.id, input.originalUrl);
    return toImport(record);
  },
};

const names = new Map<string, string>();

export const locationsApi = {
  list: async (): Promise<StockLocation[]> => {
    const rows = await get<{ code: string; name: string; is_qc_hold: boolean }[]>("locations/");
    return rows.map((l) => {
      names.set(l.code, l.name);
      return { code: l.code, name: l.name, isQcHold: l.is_qc_hold };
    });
  },
};

/** Name for a location code, once `useLocations` has loaded. */
export const locationName = (code: string) => names.get(code) ?? code;
