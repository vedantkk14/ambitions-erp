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
    const m = autoMap(["Item Code", "Material Name", "QTY", "Unit", "Warehouse", "Unit Cost", "Notes"]);
    expect(m).toMatchObject({ sku: 0, name: 1, qty: 2, uom: 3, location: 4, unitCost: 5, spec: null });
    expect(missingRequired(m)).toEqual([]);
    expect(missingRequired(autoMap(["sku"]))).toEqual(["name", "qty", "uom", "location"]);
  });
});

describe("buildReview", () => {
  const existing = new Map<string, ExistingItem>([["rm-001", { sku: "RM-001", qty: 100, uom: "kg", unitCostFils: 500 }]]);
  const mapping = autoMap(["sku", "material", "qty", "uom", "location", "type", "spec", "unit cost"]);
  const row = (o: Partial<Record<string, unknown>>) =>
    [o.sku ?? "RM-002", o.name ?? "Wire", o.qty ?? "10", o.uom ?? "kg", o.location ?? "WH-A", o.type ?? "RM", o.spec ?? "2mm", o.cost ?? "5"];

  it("classifies new and update rows (SKU case-insensitive)", () => {
    const r = buildReview([row({}), row({ sku: "rm-001", qty: "120" })], mapping, "upsert", existing);
    expect(r.map((x) => x.kind)).toEqual(["new", "update"]);
    expect(r[1]).toMatchObject({ sku: "RM-001", oldQty: 100, qty: 120 });
  });
  it("flags errors that skip the row", () => {
    const r = buildReview([
      row({ qty: "abc" }), row({ sku: "", qty: "-1" }), row({ sku: "X1", uom: "bags" }), row({ sku: "X2", location: "Mars" }),
      row({ sku: "X3", type: "Gadget" }), row({ sku: "D1" }), row({ sku: "d1 " }),
    ], mapping, "upsert", existing);
    expect(r[0].errors.map((e) => e.code)).toContain("qtyNaN");
    expect(r[1].errors.map((e) => e.code)).toEqual(expect.arrayContaining(["missing", "qtyNegative"]));
    expect(r[2].errors[0].code).toBe("unknownUom");
    expect(r[3].errors[0].code).toBe("unknownLocation");
    expect(r[4].errors[0].code).toBe("unknownType");
    expect(r[5].errors[0].code).toBe("dupSku");
    expect(r[6].errors[0].code).toBe("dupSku");
  });
  it("enforces import modes", () => {
    expect(buildReview([row({ sku: "NEW-9" })], mapping, "qty_only", existing)[0].errors[0].code).toBe("notFound");
    expect(buildReview([row({ sku: "RM-001" })], mapping, "add_only", existing)[0].errors[0].code).toBe("exists");
  });
  it("compares against the qty at the row's location", () => {
    const multi = new Map<string, ExistingItem>([["rm-001", { sku: "RM-001", qty: 150, uom: "kg", unitCostFils: 500, byLocation: { "WH-A": 100, YARD: 50 } }]]);
    const [r] = buildReview([row({ sku: "RM-001", location: "yard", qty: "60" })], mapping, "upsert", multi);
    expect(r).toMatchObject({ kind: "update", location: "YARD", oldQty: 50, qty: 60 });
    expect(valueImpactFils([r], multi)).toBe(5000);
  });
  it("adds warnings without skipping", () => {
    const [r] = buildReview([row({ sku: "RM-001", qty: "10", cost: "", spec: "" })], mapping, "upsert", existing);
    expect(r.kind).toBe("update");
    expect(r.warnings.map((w) => w.code)).toEqual(["bigChange", "noCost", "noSpec"]);
  });
  it("summarises and computes value impact", () => {
    const r = buildReview([row({}), row({ sku: "RM-001", qty: "120", cost: "" }), row({ qty: "x", sku: "B" })], mapping, "upsert", existing);
    expect(reviewSummary(r)).toEqual({ total: 3, new: 1, update: 1, errors: 1, warnings: 1 });
    // new 10 × 5.00 = 5000; update (120 − 100) × 5.00 = 10000
    expect(valueImpactFils(r, existing)).toBe(15000);
  });
});
