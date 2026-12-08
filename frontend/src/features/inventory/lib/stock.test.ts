import { describe, expect, it } from "vitest";
import { createLedger, StockError } from "./ledger";
import * as stock from "../services";
import { items } from "../api/seed";

const ledger = () => createLedger((id) => (id === "a" ? { id: "a", sku: "A", uom: "kg", batchTracked: false } : undefined));
const base = { itemId: "a", locationId: "WH-A" as const, sourceDoc: { type: "T", id: "1" }, createdBy: "test" };

describe("ledger", () => {
  it("derives balances and weighted average cost from movements", () => {
    const l = ledger();
    l.post({ ...base, qty: 100, unitCost: 200, type: "OPENING" });
    l.post({ ...base, qty: 100, unitCost: 400, type: "GRN" });
    expect(l.averageCost("a")).toBe(300);
    const issue = l.post({ ...base, qty: -50, unitCost: 999, type: "ISSUE" });
    expect(issue.unitCost).toBe(300);
    expect(l.balance("a", "WH-A")).toBe(150);
    expect(l.movements().reduce((sum, m) => sum + m.qty, 0)).toBe(150);
  });
  it("blocks negative balances and posts all or nothing", () => {
    const l = ledger();
    l.post({ ...base, qty: 10, type: "OPENING" });
    expect(() => l.postMany([{ ...base, qty: -6, type: "ISSUE" }, { ...base, qty: -6, type: "ISSUE" }])).toThrow(StockError);
    expect(l.balance("a", "WH-A")).toBe(10);
    expect(l.movements()).toHaveLength(1);
  });
  it("lets only one of two concurrent posts spend the same stock", async () => {
    const l = ledger();
    l.post({ ...base, qty: 10, type: "OPENING" });
    const issue = async () => l.post({ ...base, qty: -8, type: "ISSUE" });
    const results = await Promise.allSettled([issue(), issue()]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(l.balance("a", "WH-A")).toBe(2);
  });
  it("can't be edited from outside", () => {
    const l = ledger();
    l.post({ ...base, qty: 10, type: "OPENING" });
    l.movements().pop();
    expect(l.movements()).toHaveLength(1);
    expect(Object.isFrozen(l.movements()[0])).toBe(true);
  });
});

describe("services over the seed", () => {
  it("summaries equal the sum of movements, with QC stock not available", () => {
    for (const item of items) {
      const sum = stock.getMovements().filter((m) => m.itemId === item.id).reduce((total, m) => total + m.qty, 0);
      const s = stock.getStockSummary(item.id);
      expect(s.onHand).toBeCloseTo(sum, 3);
      expect(s.available).toBeCloseTo(s.onHand - s.inInspection - s.locked, 3);
    }
    const wire = items.find((i) => i.sku === "RM-GIW-250")!;
    expect(stock.getStockSummary(wire.id).inInspection).toBe(4000);
    expect(stock.getAvailable(wire.id)).toBe(18450);
    expect(stock.getAvailable(wire.id, "QC")).toBe(0);
  });
  it("dispatches oldest batches first and refuses shortfalls and QC stock", () => {
    const wire = items.find((i) => i.sku === "RM-GIW-250")!;
    const request = { itemId: wire.id, locationId: "WH-A" as const, sourceDoc: { type: "DN", id: "x" }, createdBy: "test" };
    const before = stock.getAvailable(wire.id, "WH-A");
    expect(() => stock.dispatchGoods({ ...request, qty: before + 1 })).toThrow(/Not enough/);
    expect(() => stock.dispatchGoods({ ...request, locationId: "QC", qty: 1 })).toThrow(/QC Hold/);
    const parts = stock.dispatchGoods({ ...request, qty: 12000 });
    expect(parts.length).toBe(2);
    expect(stock.getAvailable(wire.id, "WH-A")).toBe(before - 12000);
  });
  it("issues only against a known lock", () => {
    expect(() => stock.issueMaterial("nope", 1)).toThrow(/No stock lock/);
  });
});
