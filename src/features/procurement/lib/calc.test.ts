import { describe, expect, it } from "vitest";
import {
  allocateByValue, checkTolerance, docTotals, fxToAed, isValidTrn, lineTotals,
  newAverageCost, pricePerBaseUom, priceVariancePct, round3, toBaseQty, toMinor,
} from "./calc";
import { formatDate, formatMoney, formatQty } from "./format";

describe("rounding and money", () => {
  it("rounds qty to 3 decimals", () => {
    expect(round3(1.0005)).toBe(1.001);
    expect(round3(0.1 + 0.2)).toBe(0.3);
  });
  it("converts to minor units without drift", () => {
    expect(toMinor(19.99)).toBe(1999);
    expect(toMinor(1.005)).toBe(101);
  });
});

describe("VAT and totals", () => {
  it("applies 5% standard VAT on net after discount", () => {
    const t = lineTotals({ qty: 10, rateMinor: 1000, discountPct: 10, vatCode: "STD5" });
    expect(t).toMatchObject({ grossMinor: 10000, discountMinor: 1000, netMinor: 9000, vatMinor: 450, totalMinor: 9450 });
  });
  it("charges no VAT for zero-rated lines", () => {
    expect(lineTotals({ qty: 2, rateMinor: 500, vatCode: "ZERO" }).vatMinor).toBe(0);
  });
  it("self-accounts reverse-charge VAT without adding it to the total", () => {
    const t = lineTotals({ qty: 1, rateMinor: 10000, vatCode: "RC" });
    expect(t.vatMinor).toBe(0);
    expect(t.reverseChargeVatMinor).toBe(500);
    expect(t.totalMinor).toBe(10000);
  });
  it("handles fractional quantities", () => {
    expect(lineTotals({ qty: 1.2345, rateMinor: 1000 }).grossMinor).toBe(1235);
  });
  it("sums document totals", () => {
    const t = docTotals([{ qty: 1, rateMinor: 100 }, { qty: 2, rateMinor: 100, vatCode: "ZERO" }]);
    expect(t.netMinor).toBe(300);
    expect(t.vatMinor).toBe(5);
    expect(t.totalMinor).toBe(305);
  });
  it("rejects invalid discounts", () => {
    expect(() => lineTotals({ qty: 1, rateMinor: 1, discountPct: 120 })).toThrow();
  });
});

describe("FX and UOM", () => {
  it("converts USD minor to AED minor", () => {
    expect(fxToAed(10000, 3.6725)).toBe(36725);
  });
  it("rejects non-positive rates and conversions", () => {
    expect(() => fxToAed(1, 0)).toThrow();
    expect(() => toBaseQty(1, 0)).toThrow();
  });
  it("converts purchase UOM to base", () => {
    expect(toBaseQty(2, 500)).toBe(1000);
    expect(pricePerBaseUom(150000, 500)).toBe(300);
  });
});

describe("receipt tolerance", () => {
  it("allows up to 2% over the ordered qty", () => {
    expect(checkTolerance(1000, 0, 1020).ok).toBe(true);
    expect(checkTolerance(1000, 0, 1020.5).ok).toBe(false);
  });
  it("accounts for earlier receipts", () => {
    const r = checkTolerance(1000, 600, 500);
    expect(r.ok).toBe(false);
    expect(r.maxAllowed).toBe(420);
    expect(r.overQty).toBe(100);
    expect(r.overPct).toBe(10);
  });
});

describe("landed cost allocation", () => {
  it("allocates by value and sums exactly", () => {
    const parts = allocateByValue([100, 200, 300], 1000);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1000);
    expect(parts).toEqual([167, 333, 500]);
  });
  it("splits evenly when lines have no value", () => {
    expect(allocateByValue([0, 0, 0], 10)).toEqual([4, 3, 3]);
  });
  it("returns empty for no lines", () => {
    expect(allocateByValue([], 10)).toEqual([]);
  });
});

describe("costing and checks", () => {
  it("computes moving average cost", () => {
    expect(newAverageCost(100, 1000, 100, 2000)).toBe(1500);
    expect(newAverageCost(0, 0, 50, 1200)).toBe(1200);
  });
  it("computes price variance", () => {
    expect(priceVariancePct(1100, 1000)).toBe(10);
    expect(priceVariancePct(1000, 0)).toBe(0);
  });
  it("validates UAE TRN", () => {
    expect(isValidTrn("100123456700003")).toBe(true);
    expect(isValidTrn("10012345670000")).toBe(false);
    expect(isValidTrn("10012345670000A")).toBe(false);
  });
});

describe("formatting", () => {
  it("formats dates as dd MMM yyyy in Dubai time", () => {
    expect(formatDate("2026-12-04T22:30:00Z")).toBe("05 Dec 2026");
  });
  it("formats money and qty", () => {
    expect(formatMoney(123456, "AED")).toBe("AED 1,234.56");
    expect(formatQty(1234.5)).toBe("1,234.500");
  });
});
