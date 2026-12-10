/**
 * Pure inventory logic: stock status, valuation, and import parsing/validation.
 * Money in integer fils; quantities never summed across different UOMs.
 */
import {
  IMPORT_FIELDS, LOCATIONS, REQUIRED_FIELDS, UOMS,
  type ColumnMapping, type ImportField, type ReviewRow, type RowIssue, type StockStatus,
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
  qty: ["qty", "quantity", "onhand", "stock", "openingqty"],
  uom: ["uom", "unit", "units", "unitofmeasure"],
  location: ["location", "warehouse", "bin", "store"],
  batch: ["batch", "batchno", "heat", "heatno", "batchheatno", "lot", "lotno"],
  unitCost: ["unitcost", "cost", "rate", "unitprice", "costaed"],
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

export function parseUom(raw: string): string | undefined {
  const v = raw.trim().toLowerCase();
  return UOMS.find((u) => u.toLowerCase() === v);
}
export function parseLocation(raw: string, locations: readonly { code: string; name: string }[] = LOCATIONS): string | undefined {
  const v = raw.trim().toLowerCase();
  return locations.find((l) => l.code.toLowerCase() === v || l.name.toLowerCase() === v)?.code;
}

export interface ExistingItem {
  sku: string;
  name: string;
  uom: string;
  batchTracked: boolean;
  /** Weighted average, fils per base UOM. */
  unitCostFils: number;
  /** Current balance keyed by `balanceKey(location, batch)`. */
  balances: Record<string, number>;
  /** Locked quantity, same keys. */
  locked?: Record<string, number>;
}

export const balanceKey = (location: string, batch: string) => `${location}|${batch.toLowerCase()}`;

/**
 * Turn raw rows into reviewed rows: errors skip the row, warnings don't.
 * A row's qty is the counted stock for its item + location + batch.
 * `existing` is keyed by lower-cased SKU (SKUs match case-insensitively).
 */
export function buildReview(rows: unknown[][], mapping: ColumnMapping, existing: Map<string, ExistingItem>, locations?: readonly { code: string; name: string }[]): ReviewRow[] {
  const cell = (r: unknown[], f: ImportField) => (mapping[f] == null ? undefined : r[mapping[f]!]);
  const rowKey = (r: unknown[]) => {
    const sku = cleanText(cell(r, "sku")).toLowerCase();
    if (!sku) return "";
    const raw = cleanText(cell(r, "location"));
    const batch = existing.get(sku)?.batchTracked ? cleanText(cell(r, "batch")) : "";
    return `${sku}|${balanceKey(parseLocation(raw, locations) ?? raw, batch)}`;
  };
  const counts = new Map<string, number>();
  for (const r of rows) {
    const k = rowKey(r);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }

  return rows.map((r, i) => {
    const errors: RowIssue[] = [];
    const warnings: RowIssue[] = [];
    const sku = cleanText(cell(r, "sku"));
    const rawQty = cell(r, "qty");
    const qty = cleanNumber(rawQty);
    const rawUom = cleanText(cell(r, "uom"));
    const rawLoc = cleanText(cell(r, "location"));
    const cost = cleanNumber(cell(r, "unitCost"));

    for (const f of REQUIRED_FIELDS) if (!cleanText(cell(r, f))) errors.push({ code: "missing", field: f });
    if (qty !== null && Number.isNaN(qty)) errors.push({ code: "qtyNaN", value: cleanText(rawQty) });
    else if (qty !== null && qty < 0) errors.push({ code: "qtyNegative" });

    const uom = rawUom ? parseUom(rawUom) : undefined;
    if (rawUom && !uom) errors.push({ code: "unknownUom", value: rawUom });
    const location = rawLoc ? parseLocation(rawLoc, locations) : undefined;
    if (rawLoc && !location) errors.push({ code: "unknownLocation", value: rawLoc });
    if (cost !== null && (Number.isNaN(cost) || cost < 0)) errors.push({ code: "badNumber", field: "unitCost", value: cleanText(cell(r, "unitCost")) });

    const found = sku ? existing.get(sku.toLowerCase()) : undefined;
    if (sku && !found) errors.push({ code: "notFound", value: sku });
    if (found && uom && found.uom !== uom) errors.push({ code: "uomMismatch", value: `${found.uom} → ${uom}` });
    const batch = found?.batchTracked ? cleanText(cell(r, "batch")) : "";
    if (found?.batchTracked && !batch) errors.push({ code: "batchRequired" });
    const k = rowKey(r);
    if (k && (counts.get(k) ?? 0) > 1) errors.push({ code: "dupRow" });

    const oldQty = found && location ? found.balances[balanceKey(location, batch)] : undefined;
    const locked = found && location ? found.locked?.[balanceKey(location, batch)] ?? 0 : 0;
    if (locked && qty != null && qty < locked) errors.push({ code: "belowLocked", value: `${locked} ${found!.uom}` });
    if (!errors.length) {
      if (oldQty && qty != null && Math.abs(qty - oldQty) / oldQty > 0.5) warnings.push({ code: "bigChange" });
      if (cost === null && qty != null && qty > (oldQty ?? 0)) warnings.push({ code: "noCost" });
    }

    return {
      line: i + 2,
      kind: errors.length ? "error" : oldQty === undefined ? "new" : "update",
      sku: found?.sku ?? sku, name: found?.name ?? "", qty: qty != null && !Number.isNaN(qty) ? qty : null,
      uom: uom ?? rawUom, location: location ?? rawLoc, batch,
      unitCostFils: cost != null && !Number.isNaN(cost) ? Math.round(cost * 100) : null,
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

/** Change in stock value (fils): added stock at the row's cost, removed stock at average cost. */
export function valueImpactFils(rows: ReviewRow[], existing: Map<string, ExistingItem>): number {
  return rows.filter((r) => r.kind !== "error").reduce((sum, r) => {
    const item = existing.get(r.sku.toLowerCase())!;
    const delta = (r.qty ?? 0) - (r.oldQty ?? 0);
    const cost = delta > 0 ? r.unitCostFils ?? item.unitCostFils : item.unitCostFils;
    return sum + Math.round(delta * cost);
  }, 0);
}
