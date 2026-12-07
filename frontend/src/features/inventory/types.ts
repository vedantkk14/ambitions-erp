export const ITEM_TYPES = ["RM", "FG", "Consumable", "Spare"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const UOMS = ["kg", "MT", "pcs", "roll", "coil", "bundle", "m", "sqm", "set", "L"] as const;
export type Uom = (typeof UOMS)[number];

export const LOCATIONS = [
  { code: "WH-A", name: "Warehouse A · Raw materials" },
  { code: "WH-B", name: "Warehouse B · Finished goods" },
  { code: "YARD", name: "Open yard" },
  { code: "STORE", name: "Spares store" },
] as const;
export type LocationCode = (typeof LOCATIONS)[number]["code"];

export type StockStatus = "available" | "low" | "out" | "check";

export interface StockAtLocation { location: LocationCode; qty: number }

export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  type: ItemType;
  spec: string;
  /** Primary location (largest holding). */
  location: LocationCode;
  stock: StockAtLocation[];
  /** Total across locations, same UOM. */
  qty: number;
  uom: Uom;
  /** Hidden (null) without `inventory.value`. */
  unitCostFils: number | null;
  reorderLevel: number | null;
  incomingQty: number;
  updatedAt: string;
  /** Server-derived. */
  status: StockStatus;
  valueFils: number | null;
}

export interface InventorySummary {
  valueFils: number | null;
  locations: number;
  low: number;
  out: number;
  check: number;
  inbound: number;
  total: number;
  lastUpdated: string | null;
}

/* ---------- Import ---------- */
export type ImportMode = "upsert" | "qty_only" | "add_only";
export const IMPORT_FIELDS = ["sku", "name", "qty", "uom", "location", "type", "spec", "unitCost", "reorderLevel"] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export const REQUIRED_FIELDS: ImportField[] = ["sku", "name", "qty", "uom", "location"];
/** Field → column index in the file (null = not mapped). */
export type ColumnMapping = Record<ImportField, number | null>;

export interface RowIssue { code: string; field?: ImportField; value?: string }

export interface ReviewRow {
  /** Spreadsheet line number (header = 1). */
  line: number;
  kind: "new" | "update" | "error";
  sku: string;
  name: string;
  qty: number | null;
  uom: string;
  location: string;
  type: ItemType | null;
  spec: string;
  unitCostFils: number | null;
  reorderLevel: number | null;
  oldQty?: number;
  errors: RowIssue[];
  warnings: RowIssue[];
}

export interface ImportRecord {
  id: string;
  at: string;
  fileName: string;
  size: number;
  user: string;
  mode: ImportMode;
  ok: number;
  failed: number;
  status: "Completed" | "Partial" | "Failed";
  /** Object URL / data for re-download. */
  originalUrl?: string;
  errorCsv?: string;
  skus: string[];
}

export interface ImportCommitRow {
  sku: string; name: string; qty: number; uom: Uom; location: LocationCode; type: ItemType | null;
  spec: string; unitCostFils: number | null; reorderLevel: number | null;
}
