import { describe, expect, it } from "vitest";
import * as stock from "../services";
import { demoMaterialRequests } from "../api/mr-seed";
import { items } from "../api/seed";
import type { MaterialRequest } from "../types";

const item = (sku: string) => items.find((i) => i.sku === sku)!;
const mr = (id: string) => demoMaterialRequests.find((m) => m.id === id)!;

describe("scenario: needs 4 t, 3 t free", () => {
  const pvc = item("RM-PVC-CMP").id;
  it("locks 3 t, records 1 t short, and is idempotent", () => {
    expect(stock.checkAvailability(mr("mr_1002"))[0]).toMatchObject({ required: 4000, available: 3000, toLock: 3000, shortage: 1000 });
    expect(stock.getLocked(pvc)).toBe(0);
    const first = stock.processMaterialRequest("mr_1002");
    expect(first.locks.map((l) => l.qty)).toEqual([3000]);
    expect(first.shortages.map((s) => s.qty)).toEqual([1000]);
    expect(first.status).toBe("Partially ready");
    expect(stock.getStockSummary(pvc)).toMatchObject({ onHand: 3000, locked: 3000, available: 0 });

    const again = stock.processMaterialRequest("mr_1002");
    expect(again.locks).toEqual([]);
    expect(stock.getShortages().filter((s) => s.mrId === "mr_1002")).toHaveLength(1);
    expect(stock.getLocked(pvc)).toBe(3000);
  });
  it("releases the lock and cancels the shortage when the request is cancelled", () => {
    mr("mr_1002").status = "Cancelled";
    stock.handleMrChange("mr_1002");
    expect(stock.getStockSummary(pvc)).toMatchObject({ locked: 0, available: 3000 });
    expect(stock.getShortages().filter((s) => s.mrId === "mr_1002")[0].status).toBe("Cancelled");
  });
});

describe("allocation rules", () => {
  it("gives the second competing request only the remainder", () => {
    expect(stock.processMaterialRequest("mr_1005").shortages[0].qty).toBe(160);
    expect(stock.getAvailable(item("RM-MS-FLAT50").id)).toBe(0);
    expect(() => stock.lockStock(item("RM-MS-FLAT50").id, 1, "mr_1005_l1")).toThrow(/available to lock/);
  });
  it("converts coils to kg and locks oldest stock first, never QC", () => {
    const wire = item("RM-GIW-250").id;
    const result = stock.processMaterialRequest("mr_1001");
    expect(result.status).toBe("Material ready");
    const mine = result.locks.filter((l) => l.itemId === wire);
    expect(mine.reduce((sum, l) => sum + l.qty, 0)).toBe(2000);
    expect(mine.every((l) => l.location !== "QC")).toBe(true);
  });
  it("records a full shortage when there is no stock", () => {
    expect(stock.processMaterialRequest("mr_1003")).toMatchObject({ status: "Pending", locks: [] });
  });
  it("protects locked stock from other outflows and bad releases", () => {
    const bar = item("RM-MS-FLAT50").id;
    const request = { itemId: bar, locationId: "WH-A" as const, sourceDoc: { type: "ADJ", id: "1" }, createdBy: "t" };
    expect(() => stock.postMovement({ ...request, qty: -1, type: "ADJUSTMENT" })).toThrow(/locked for production/);
    expect(() => stock.dispatchGoods({ ...request, qty: 1 })).toThrow(/locked/);
    const lock = stock.getLocks().find((l) => l.itemId === bar && l.status === "Active")!;
    expect(() => stock.releaseLock(lock.id, lock.remaining + 1, "x")).toThrow(/Only/);
    expect(() => stock.releaseLock(lock.id, 1, " ")).toThrow(/reason/);
  });
  it("shrinks the lock, then the shortage, when the quantity drops", () => {
    const request: MaterialRequest = mr("mr_1005");
    request.lines[0].qty = 100;
    stock.handleMrChange("mr_1005");
    const status = stock.getMrMaterialStatus("mr_1005");
    expect(status.lines[0]).toMatchObject({ locked: 100, shortage: 0 });
    expect(status.status).toBe("Material ready");
  });
  it("makes fully issued locks read-only and flags orphans", () => {
    const issued = stock.getLocks().find((l) => l.status === "Issued")!;
    expect(() => stock.issueMaterial(issued.id, 1)).toThrow(/can’t be changed/);
    expect(stock.getLocks().filter((l) => l.orphan).map((l) => l.mrId)).toEqual(["mr_1006"]);
  });
});
