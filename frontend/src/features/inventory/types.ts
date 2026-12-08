export const ITEM_TYPES = ["RM", "FG", "Consumable", "Spare"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const UOMS = ["kg", "MT", "pcs", "roll", "coil", "bundle", "m", "sqm", "set", "L"] as const;
export type Uom = (typeof UOMS)[number];

export const LOCATIONS = [
  { code: "WH-A", name: "Warehouse A · Raw materials", isQcHold: false },
  { code: "WH-B", name: "Warehouse B · Finished goods", isQcHold: false },
  { code: "YARD", name: "Open yard", isQcHold: false },
  { code: "STORE", name: "Spares store", isQcHold: false },
  /** Stock here is "In inspection" and never available. */
  { code: "QC", name: "QC Hold", isQcHold: true },
] as const;
/** A `core.Location` code. `LOCATIONS` above only feeds the browser-side lock code (Stage 2). */
export type LocationCode = string;
export interface StockLocation { code: string; name: string; isQcHold: boolean }

export type StockStatus = "available" | "low" | "out" | "check";

/* ---------- Movements (append-only) ---------- */
export const MOVEMENT_TYPES = ["OPENING", "GRN", "ISSUE", "FG_RECEIPT", "DISPATCH", "TRANSFER_OUT", "TRANSFER_IN", "ADJUSTMENT", "RETURN"] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export interface SourceDoc { type: string; id: string; lineId?: string }

export interface StockMovement {
  readonly id: string;
  readonly itemId: string;
  readonly locationId: LocationCode;
  /** Batch / heat number; "" when the item isn't batch-tracked. */
  readonly batch: string;
  /** Signed, in the item's base UOM. */
  readonly qty: number;
  /** Fils (AED cents) per base UOM. */
  readonly unitCost: number;
  readonly type: MovementType;
  readonly sourceDoc: Readonly<SourceDoc>;
  readonly createdAt: string;
  readonly createdBy: string;
}

export interface ItemMaster {
  id: string;
  sku: string;
  name: string;
  type: ItemType;
  spec: string;
  /** Base UOM — every movement is recorded in it. */
  uom: Uom;
  /** Secondary unit for display only: 1 base = `factor` of `uom`. */
  altUom: { uom: string; factor: number } | null;
  batchTracked: boolean;
  reorderLevel: number | null;
  /** Other units a request may use: 1 unit = this many base units. */
  packs: Record<string, number>;
}

export interface StockAtLocation { location: LocationCode; batch: string; qty: number }

export interface StockSummary {
  onHand: number;
  locked: number;
  inInspection: number;
  available: number;
  onOrder: number;
  /** Fils: on hand × weighted average cost. */
  value: number;
}

export interface InventoryItem extends ItemMaster {
  /** Primary location (largest holding). */
  location: LocationCode;
  stock: StockAtLocation[];
  onHand: number;
  locked: number;
  inInspection: number;
  available: number;
  onOrder: number;
  /** Hidden (null) without `inventory.value`. */
  unitCostFils: number | null;
  valueFils: number | null;
  updatedAt: string;
  /** Server-derived from `available` vs reorder level. */
  status: StockStatus;
}

export interface LedgerRow extends Omit<StockMovement, "unitCost"> {
  sku: string;
  name: string;
  uom: Uom;
  unitCost: number | null;
  /** Running balance; only when the view is one item + location (or one item's stock card). */
  balance: number | null;
}

export interface InventorySummary {
  valueFils: number | null;
  locations: number;
  low: number;
  out: number;
  inInspection: number;
  total: number;
  lastUpdated: string | null;
}

/* ---------- Import ---------- */
export const IMPORT_FIELDS = ["sku", "qty", "uom", "location", "batch", "unitCost"] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export const REQUIRED_FIELDS: ImportField[] = ["sku", "qty", "uom", "location"];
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
  batch: string;
  unitCostFils: number | null;
  /** Current balance at this location + batch. */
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
  ok: number;
  failed: number;
  status: "Completed" | "Partial" | "Failed";
  /** Object URL / data for re-download. */
  originalUrl?: string;
  errorCsv?: string;
  skus: string[];
}

export interface ImportCommitRow {
  sku: string; qty: number; location: LocationCode; batch: string; unitCostFils: number | null;
}

/* ---------- Material requests ----------
 * STAND-IN until Production ships its Material Request types. Replace these with theirs
 * and point `setMaterialRequestSource` at their API; nothing else here should need renaming.
 */
export interface MaterialRequestLine { id: string; itemId: string; qty: number; uom: string }
export interface MaterialRequest {
  id: string;
  number: string;
  status: "Open" | "Cancelled" | "Closed";
  productionRequestId: string;
  source: { type: "MTO" | "MTS"; ref: string };
  requiredBy: string;
  priority: "High" | "Normal" | "Low";
  lines: MaterialRequestLine[];
}

/* ---------- Locks and shortages ---------- */
export const LOCK_STATUSES = ["Active", "Partially issued", "Issued", "Released"] as const;
export type LockStatus = (typeof LOCK_STATUSES)[number];

export interface StockLock {
  id: string;
  number: string;
  itemId: string;
  location: LocationCode;
  batch: string;
  /** Base UOM. Remaining = qty − qtyIssued − qtyReleased. */
  qty: number;
  qtyIssued: number;
  qtyReleased: number;
  mrId: string;
  mrLineId: string;
  productionRequestId: string;
  status: LockStatus;
  reason?: string;
  createdAt: string;
  createdBy: string;
  releasedAt?: string;
  releasedBy?: string;
}

export type ShortageStatus = "Pending purchase" | "In PR" | "Ordered" | "Received" | "Cancelled";
export interface Shortage {
  id: string;
  itemId: string;
  qty: number;
  uom: Uom;
  mrId: string;
  mrLineId: string;
  requiredBy: string;
  priority: MaterialRequest["priority"];
  source: MaterialRequest["source"];
  status: ShortageStatus;
  /** Stage 4. */
  prLineId?: string;
  /** Stages 5–6. */
  expectedArrival?: string;
  willBeLate?: boolean;
}

export type MaterialStatus = "Pending" | "Partially ready" | "Material ready";

export interface LineCheck {
  mrLineId: string;
  itemId: string;
  /** All quantities are in the item's base UOM. */
  required: number;
  alreadyLocked: number;
  available: number;
  toLock: number;
  shortage: number;
}
export interface MrStatus {
  status: MaterialStatus;
  lines: { mrLineId: string; itemId: string; required: number; locked: number; issued: number; shortage: number }[];
}
