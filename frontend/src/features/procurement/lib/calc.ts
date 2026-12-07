/**
 * Pure procurement maths. Money is always integer minor units (fils / cents);
 * quantities are rounded to 3 decimals. No I/O, no dates — keep it testable.
 */
export type Currency = "AED" | "USD" | "EUR";
export type VatCode = "STD5" | "ZERO" | "RC";

export const VAT_RATES: Record<VatCode, number> = { STD5: 0.05, ZERO: 0, RC: 0.05 };

/** Round a quantity to 3 decimals without float drift (e.g. 1.0005 → 1.001). */
export function round3(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

/** Major units (e.g. 12.5 AED) → minor units (1250). */
export function toMinor(major: number): number {
  return Math.round((major + Number.EPSILON) * 100);
}

export function fromMinor(minor: number): number {
  return minor / 100;
}

/** Convert minor units from a foreign currency into AED using a rate (1 unit = rate AED). */
export function fxToAed(minor: number, rate: number): number {
  if (!(rate > 0)) throw new RangeError("FX rate must be > 0");
  return Math.round(minor * rate);
}

/** Convert a quantity in a purchase UOM to base UOM (e.g. 2 coils × 500 kg/coil = 1000 kg). */
export function toBaseQty(qty: number, conversion: number): number {
  if (!(conversion > 0)) throw new RangeError("UOM conversion must be > 0");
  return round3(qty * conversion);
}

/** Price per purchase UOM → price per base UOM, in minor units. */
export function pricePerBaseUom(priceMinor: number, conversion: number): number {
  if (!(conversion > 0)) throw new RangeError("UOM conversion must be > 0");
  return Math.round(priceMinor / conversion);
}

export interface LineInput {
  qty: number;
  rateMinor: number;
  discountPct?: number;
  vatCode?: VatCode;
}

export interface LineTotals {
  grossMinor: number;
  discountMinor: number;
  netMinor: number;
  /** VAT charged on the document (0 for zero-rated and reverse charge). */
  vatMinor: number;
  /** Self-accounted VAT under reverse charge (reported, not paid to supplier). */
  reverseChargeVatMinor: number;
  totalMinor: number;
}

export function vatFor(netMinor: number, code: VatCode = "STD5") {
  const vat = Math.round(netMinor * VAT_RATES[code]);
  return code === "RC" ? { vatMinor: 0, reverseChargeVatMinor: vat } : { vatMinor: code === "ZERO" ? 0 : vat, reverseChargeVatMinor: 0 };
}

export function lineTotals({ qty, rateMinor, discountPct = 0, vatCode = "STD5" }: LineInput): LineTotals {
  if (discountPct < 0 || discountPct > 100) throw new RangeError("Discount must be 0–100%");
  const grossMinor = Math.round(round3(qty) * rateMinor);
  const discountMinor = Math.round((grossMinor * discountPct) / 100);
  const netMinor = grossMinor - discountMinor;
  const { vatMinor, reverseChargeVatMinor } = vatFor(netMinor, vatCode);
  return { grossMinor, discountMinor, netMinor, vatMinor, reverseChargeVatMinor, totalMinor: netMinor + vatMinor };
}

export function docTotals(lines: LineInput[]): LineTotals {
  return lines.map(lineTotals).reduce<LineTotals>(
    (sum, l) => ({
      grossMinor: sum.grossMinor + l.grossMinor,
      discountMinor: sum.discountMinor + l.discountMinor,
      netMinor: sum.netMinor + l.netMinor,
      vatMinor: sum.vatMinor + l.vatMinor,
      reverseChargeVatMinor: sum.reverseChargeVatMinor + l.reverseChargeVatMinor,
      totalMinor: sum.totalMinor + l.totalMinor,
    }),
    { grossMinor: 0, discountMinor: 0, netMinor: 0, vatMinor: 0, reverseChargeVatMinor: 0, totalMinor: 0 },
  );
}

export interface ToleranceResult {
  ok: boolean;
  /** Most that may still be received without approval. */
  maxAllowed: number;
  /** Quantity above the ordered balance (0 if none). */
  overQty: number;
  /** Over-receipt as % of ordered qty. */
  overPct: number;
}

/** Over-receipt check: total received after this receipt must stay within ordered × (1 + pct). */
export function checkTolerance(ordered: number, alreadyReceived: number, receiving: number, tolerancePct = 2): ToleranceResult {
  const limit = round3(ordered * (1 + tolerancePct / 100));
  const after = round3(alreadyReceived + receiving);
  const overQty = Math.max(0, round3(after - ordered));
  return {
    ok: after <= limit,
    maxAllowed: Math.max(0, round3(limit - alreadyReceived)),
    overQty,
    overPct: ordered > 0 ? round3((overQty / ordered) * 100) : 0,
  };
}

/**
 * Allocate a cost across lines proportionally to their value, using the
 * largest-remainder method so the parts always sum exactly to the total.
 */
export function allocateByValue(lineValuesMinor: number[], costMinor: number): number[] {
  const base = lineValuesMinor.reduce((a, b) => a + b, 0);
  if (lineValuesMinor.length === 0) return [];
  if (base <= 0) {
    // Nothing to weight by: split evenly.
    return allocateByValue(lineValuesMinor.map(() => 1), costMinor);
  }
  const raw = lineValuesMinor.map((v) => (v / base) * costMinor);
  const floored = raw.map(Math.floor);
  let remainder = costMinor - floored.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (remainder <= 0) break;
    floored[i] += 1;
    remainder -= 1;
  }
  return floored;
}

/** Moving weighted-average cost per base unit after a receipt (minor units). */
export function newAverageCost(onHandQty: number, avgCostMinor: number, inQty: number, inCostMinor: number): number {
  const total = round3(onHandQty + inQty);
  if (total <= 0) return inCostMinor;
  return Math.round((onHandQty * avgCostMinor + inQty * inCostMinor) / total);
}

/** % difference of a new rate versus a reference rate (positive = more expensive). */
export function priceVariancePct(rateMinor: number, referenceMinor: number): number {
  if (referenceMinor <= 0) return 0;
  return Math.round(((rateMinor - referenceMinor) / referenceMinor) * 1000) / 10;
}

/** UAE TRN: exactly 15 digits. */
export function isValidTrn(trn: string): boolean {
  return /^\d{15}$/.test(trn);
}
