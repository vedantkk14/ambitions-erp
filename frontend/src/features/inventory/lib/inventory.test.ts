import { describe, expect, it } from "vitest";
import {
  autoMap, buildReview, cleanNumber, itemValueFils, missingRequired, relativeTime, reviewSummary,
  stockStatus, sumByUom, totalValueFils, valueImpactFils, type ExistingItem,
} from "./inventory";

describe("stockStatus", () => {
  it("derives status from qty and reorder level", () => {
    expect(stockStatus(-1, 10)).toBe("check");
    expect(stockStatus(0, 10)).toBe("out");
    expect(stockStatus(10, 10)).toBe("low");
    expect(stockStatus(11, 10)).toBe("available");
  });
  it("skips low-stock when no reorder level is set", () => {
    expect(stockStatus(1, null)).toBe("available");
    expect(stockStatus(0, null)).toBe("out");
  });
});

describe("value", () => {
  it("values stock in fils and ignores negative qty", () => {
    expect(itemValueFils(2.5, 1000)).toBe(2500);
    expect(itemValueFils(-5, 1000)).toBe(0);
    expect(totalValueFils([{ qty: 1, unitCostFils: 100 }, { qty: 2, unitCostFils: 50 }])).toBe(200);
  });
  it("never sums across UOMs", () => {
    expect(sumByUom([{ qty: 1.5, uom: "kg" }, { qty: 2, uom: "pcs" }, { qty: 0.5, uom: "kg" }])).toEqual({ kg: 2, pcs: 2 });
  });
});

describe("relativeTime", () => {
  const now = Date.parse("2026-12-05T12:00:00Z");
  it("formats recent times", () => {
    expect(relativeTime("2026-12-05T11:59:50Z", now)).toBe("now");
    expect(relativeTime("2026-12-05T11:55:00Z", now)).toBe("5 min. ago");
    expect(relativeTime("2026-12-03T12:00:00Z", now)).toBe("2 days ago");
  });
});

describe("cleanNumber", () => {
  it("handles Excel formats and whitespace", () => {
    expect(cleanNumber("1,250.5")).toBe(1250.5);
    expect(cleanNumber("  42 ")).toBe(42);
    expect(cleanNumber(7)).toBe(7);
    expect(cleanNumber("")).toBeNull();
    expect(cleanNumber("12kg")).toBeNaN();
  });
});

describe("autoMap", () => {
  it("matches headers case/space-insensitively and once per column", () => {
    const m = autoMap(["Item Code", "QTY", "Unit", "Warehouse", "Heat No", "Unit Cost", "Notes"]);
    expect(m).toMatchObject({ sku: 0, qty: 1, uom: 2, location: 3, batch: 4, unitCost: 5 });
    expect(missingRequired(m)).toEqual([]);
    expect(missingRequired(autoMap(["sku"]))).toEqual(["qty", "uom", "location"]);
  });
});

describe("buildReview", () => {
  const existing = new Map<string, ExistingItem>([
    ["rm-001", { sku: "RM-001", name: "Wire", uom: "kg", batchTracked: true, unitCostFils: 500, balances: { "WH-A|h1": 100 } }],
    ["cn-001", { sku: "CN-001", name: "Flux", uom: "kg", batchTracked: false, unitCostFils: 200, balances: {} }],
  ]);
  const mapping = autoMap(["sku", "qty", "uom", "location", "batch", "unit cost"]);
  const row = (o: Partial<Record<string, unknown>>) => [o.sku ?? "RM-001", o.qty ?? "120", o.uom ?? "kg", o.location ?? "WH-A", o.batch ?? "H1", o.cost ?? "5"];
  const codes = (o: Partial<Record<string, unknown>>) => buildReview([row(o)], mapping, existing)[0].errors.map((e) => e.code);

  it("classifies new and existing balances", () => {
    const r = buildReview([row({ sku: "rm-001" }), row({ batch: "H2" })], mapping, existing);
    expect(r[0]).toMatchObject({ kind: "update", sku: "RM-001", oldQty: 100, qty: 120 });
    expect(r[1].kind).toBe("new");
  });
  it("rejects unknown item, UOM, location, bad qty and missing batch", () => {
    expect(codes({ sku: "NOPE" })).toContain("notFound");
    expect(codes({ uom: "bags" })).toContain("unknownUom");
    expect(codes({ uom: "pcs" })).toContain("uomMismatch");
    expect(codes({ location: "Mars" })).toContain("unknownLocation");
    expect(codes({ qty: "-1" })).toContain("qtyNegative");
    expect(codes({ qty: "abc" })).toContain("qtyNaN");
    expect(codes({ batch: " " })).toContain("batchRequired");
    expect(codes({ sku: "CN-001", batch: " " })).toEqual([]);
  });
  it("flags only true duplicates (item + location + batch)", () => {
    const r = buildReview([row({}), row({ sku: "rm-001", batch: "h1" }), row({ batch: "H9" })], mapping, existing);
    expect(r.map((x) => x.errors.map((e) => e.code))).toEqual([["dupRow"], ["dupRow"], []]);
  });
  it("summarises and computes value impact", () => {
    const r = buildReview([row({}), row({ batch: "H2", qty: "10", cost: "" }), row({ qty: "x" , batch: "H3" })], mapping, existing);
    expect(reviewSummary(r)).toEqual({ total: 3, new: 1, update: 1, errors: 1, warnings: 1 });
    // (120 − 100) × 500 + 10 × 500 (average)
    expect(valueImpactFils(r, existing)).toBe(15000);
  });
});
