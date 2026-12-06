/**
 * Pure inventory logic: stock status, valuation, and import parsing/validation.
 * Money in integer fils; quantities never summed across different UOMs.
 */
import {
  IMPORT_FIELDS, ITEM_TYPES, LOCATIONS, REQUIRED_FIELDS, UOMS,
  type ColumnMapping, type ImportField, type ImportMode, type ItemType, type ReviewRow, type RowIssue, type StockStatus,
} from "../types";

/* ---------- Status & value ---------- */

/** Negative → check (data problem); 0 → out; ≤ reorder level → low (only if a level is set). */
export function stockStatus(qty: number, reorderLevel: number | null | undefined): StockStatus {
  if (qty < 0) return "check";
  if (qty === 0) return "out";
  if (reorderLevel != null && qty <= reorderLevel) return "low";
  return "available";
}

/** Stock value in fils; negative stock contributes nothing. */
export function itemValueFils(qty: number, unitCostFils: number): number {
  return qty > 0 ? Math.round(qty * unitCostFils) : 0;
}

export function totalValueFils(items: { qty: number; unitCostFils: number }[]): number {
  return items.reduce((sum, i) => sum + itemValueFils(i.qty, i.unitCostFils), 0);
}

/** Sum quantities per UOM — different units are never added together. */
export function sumByUom(rows: { qty: number; uom: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) out[r.uom] = Math.round(((out[r.uom] ?? 0) + r.qty) * 1000) / 1000;
  return out;
}

/** Compact relative time via Intl ("5 min. ago", "3 days ago"); locale-aware. */
export function relativeTime(iso: string, now = Date.now(), locale = "en"): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
  const s = Math.round((new Date(iso).getTime() - now) / 1000);
  const abs = Math.abs(s);
  if (abs < 45) return rtf.format(0, "second");
  if (abs < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (abs < 86_400) return rtf.format(Math.round(s / 3600), "hour");
  if (abs < 30 * 86_400) return rtf.format(Math.round(s / 86_400), "day");
  if (abs < 365 * 86_400) return rtf.format(Math.round(s / (30 * 86_400)), "month");
  return rtf.format(Math.round(s / (365 * 86_400)), "year");
}

/* ---------- Import parsing ---------- */

/**
 * Clean an Excel/CSV cell into a number. Accepts numbers and strings like
 * " 1,250.5 ". Returns null for blank, NaN for anything not numeric.
 */
export function cleanNumber(raw: unknown): number | null {
  if (raw == null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : NaN;
  const s = String(raw).trim().replace(/,/g, "").replace(/\s+/g, "");
  if (s === "") return null;
  return /^-?\d*\.?\d+$/.test(s) ? Number(s) : NaN;
}

export const cleanText = (raw: unknown) => (raw == null ? "" : String(raw).replace(/\s+/g, " ").trim());

export const normalizeHeader = (h: unknown) => cleanText(h).toLowerCase().replace(/[\s_\-./()]+/g, "");

const ALIASES: Record<ImportField, string[]> = {
  sku: ["sku", "itemcode", "code", "partno", "partnumber", "itemno"],
  name: ["material", "name", "itemname", "materialname", "description"],
  qty: ["qty", "quantity", "onhand", "stock", "available", "qtyavailable"],
  uom: ["uom", "unit", "units", "unitofmeasure"],
  location: ["location", "warehouse", "bin", "store"],
  type: ["type", "itemtype", "category"],
  spec: ["spec", "specification", "specs", "details"],
  unitCost: ["unitcost", "cost", "rate", "unitprice", "costaed"],
  reorderLevel: ["reorderlevel", "reorder", "minstock", "minimumstock", "reorderqty"],
};

/** Match headers to fields by alias (case/space-insensitive); a column is used at most once. */
export function autoMap(headers: unknown[]): ColumnMapping {
  const norm = headers.map(normalizeHeader);
  const used = new Set<number>();
  const mapping = Object.fromEntries(IMPORT_FIELDS.map((f) => [f, null])) as ColumnMapping;
  for (const field of IMPORT_FIELDS) {
    for (const alias of ALIASES[field]) {
      const idx = norm.findIndex((h, i) => h === alias && !used.has(i));
      if (idx >= 0) { mapping[field] = idx; used.add(idx); break; }
    }
  }
  return mapping;
}

export const missingRequired = (m: ColumnMapping) => REQUIRED_FIELDS.filter((f) => m[f] == null);

export function parseType(raw: string): ItemType | null | undefined {
  const v = normalizeHeader(raw);
  if (!v) return null;
  if (["rm", "rawmaterial", "rawmaterials", "raw"].includes(v)) return "RM";
  if (["fg", "finishedgood", "finishedgoods", "finished"].includes(v)) return "FG";
  if (["consumable", "consumables"].includes(v)) return "Consumable";
  if (["spare", "spares", "sparepart", "spareparts"].includes(v)) return "Spare";
  return ITEM_TYPES.find((t) => t.toLowerCase() === v) ?? undefined;
}
export function parseUom(raw: string): string | undefined {
  const v = raw.trim().toLowerCase();
  return UOMS.find((u) => u.toLowerCase() === v);
}
export function parseLocation(raw: string): string | undefined {
  const v = raw.trim().toLowerCase();
  return LOCATIONS.find((l) => l.code.toLowerCase() === v || l.name.toLowerCase() === v)?.code;
}

export interface ExistingItem {
  sku: string;
  /** Total qty across locations. */
  qty: number;
  uom: string;
  unitCostFils: number;
  /** Qty per location code; an imported row sets the qty at its location. */
  byLocation?: Record<string, number>;
}

/** Current qty at the row's location (or the total if per-location data isn't available). */
export const qtyAt = (item: ExistingItem, location?: string) =>
  item.byLocation && location ? item.byLocation[location] ?? 0 : item.qty;

/**
 * Turn raw rows into reviewed rows: errors skip the row, warnings don't.
 * A row's qty is the stock at its location (stock-take semantics).
 * `existing` is keyed by lower-cased SKU (SKUs match case-insensitively).
 */
export function buildReview(rows: unknown[][], mapping: ColumnMapping, mode: ImportMode, existing: Map<string, ExistingItem>): ReviewRow[] {
  const cell = (r: unknown[], f: ImportField) => (mapping[f] == null ? undefined : r[mapping[f]!]);
  const skuCounts = new Map<string, number>();
  for (const r of rows) {
    const k = cleanText(cell(r, "sku")).toLowerCase();
    if (k) skuCounts.set(k, (skuCounts.get(k) ?? 0) + 1);
  }

  return rows.map((r, i) => {
    const errors: RowIssue[] = [];
    const warnings: RowIssue[] = [];
    const sku = cleanText(cell(r, "sku"));
    const name = cleanText(cell(r, "name"));
    const rawQty = cell(r, "qty");
    const qty = cleanNumber(rawQty);
    const rawUom = cleanText(cell(r, "uom"));
    const rawLoc = cleanText(cell(r, "location"));
    const rawType = cleanText(cell(r, "type"));
    const spec = cleanText(cell(r, "spec"));
    const cost = cleanNumber(cell(r, "unitCost"));
    const reorder = cleanNumber(cell(r, "reorderLevel"));

    for (const f of REQUIRED_FIELDS) if (!cleanText(cell(r, f))) errors.push({ code: "missing", field: f });
    if (qty !== null && Number.isNaN(qty)) errors.push({ code: "qtyNaN", value: cleanText(rawQty) });
    else if (qty !== null && qty < 0) errors.push({ code: "qtyNegative" });

    const uom = rawUom ? parseUom(rawUom) : undefined;
    if (rawUom && !uom) errors.push({ code: "unknownUom", value: rawUom });
    const location = rawLoc ? parseLocation(rawLoc) : undefined;
    if (rawLoc && !location) errors.push({ code: "unknownLocation", value: rawLoc });
    const type = parseType(rawType);
    if (rawType && type === undefined) errors.push({ code: "unknownType", value: rawType });
    if (cost !== null && (Number.isNaN(cost) || cost < 0)) errors.push({ code: "badNumber", field: "unitCost", value: cleanText(cell(r, "unitCost")) });
    if (reorder !== null && (Number.isNaN(reorder) || reorder < 0)) errors.push({ code: "badNumber", field: "reorderLevel", value: cleanText(cell(r, "reorderLevel")) });

    const key = sku.toLowerCase();
    if (key && (skuCounts.get(key) ?? 0) > 1) errors.push({ code: "dupSku" });
    const found = key ? existing.get(key) : undefined;
    if (mode === "qty_only" && sku && !found) errors.push({ code: "notFound" });
    if (mode === "add_only" && found) errors.push({ code: "exists" });
    if (found && uom && found.uom !== uom) errors.push({ code: "uomMismatch", value: `${found.uom} → ${uom}` });

    const oldQty = found ? qtyAt(found, location) : undefined;
    if (!errors.length) {
      if (oldQty && qty != null && Math.abs(qty - oldQty) / oldQty > 0.5) warnings.push({ code: "bigChange" });
      if (cost === null && mode !== "qty_only") warnings.push({ code: "noCost" });
      if (!spec && mode !== "qty_only") warnings.push({ code: "noSpec" });
    }

    return {
      line: i + 2,
      kind: errors.length ? "error" : found ? "update" : "new",
      sku: found?.sku ?? sku, name, qty: qty != null && !Number.isNaN(qty) ? qty : null,
      uom: uom ?? rawUom, location: location ?? rawLoc, type: type ?? null, spec,
      unitCostFils: cost != null && !Number.isNaN(cost) ? Math.round(cost * 100) : null,
      reorderLevel: reorder != null && !Number.isNaN(reorder) ? reorder : null,
      oldQty,
      errors, warnings,
    };
  });
}

export function reviewSummary(rows: ReviewRow[]) {
  return {
    total: rows.length,
    new: rows.filter((r) => r.kind === "new").length,
    update: rows.filter((r) => r.kind === "update").length,
    errors: rows.filter((r) => r.kind === "error").length,
    warnings: rows.filter((r) => r.kind !== "error" && r.warnings.length).length,
  };
}

/** Change in stock value (fils) if the valid rows are imported. Unknown cost → existing cost (or 0). */
export function valueImpactFils(rows: ReviewRow[], existing: Map<string, ExistingItem>): number {
  return rows.filter((r) => r.kind !== "error").reduce((sum, r) => {
    const old = existing.get(r.sku.toLowerCase());
    const cost = r.unitCostFils ?? old?.unitCostFils ?? 0;
    const before = old ? itemValueFils(qtyAt(old, r.location), old.unitCostFils) : 0;
    return sum + itemValueFils(r.qty ?? 0, cost) - before;
  }, 0);
}
