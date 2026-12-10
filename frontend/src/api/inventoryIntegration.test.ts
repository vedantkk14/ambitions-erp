import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./masters", () => ({ useMockMasters: true }));

let sales: typeof import("./inventoryMock");
let inventory: typeof import("../features/inventory/services");

beforeEach(async () => {
  vi.resetModules();
  sales = await import("./inventoryMock");
  inventory = await import("../features/inventory/services");
});

describe("Sales and Inventory share stock", () => {
  it("connects order confirmation, dispatch loading, and cancellation to Inventory", async () => {
    const orders = await import("./salesOrders");
    const dispatches = await import("./dispatches");
    const { dubaiToday } = await import("../lib/formatters");
    const { warehouses } = await import("../types/dispatch");
    const item = inventory.findStockItem("CLF-24")!;
    inventory.receiveFinishedGoods({ itemId: item.id, locationId: "WH-B", qty: 1000, unitCost: 3100, sourceDoc: { type: "WO", id: "WO-TEST" }, createdBy: "QC" });
    const user = { id: "u-test", name: "Sales user", role: "", permissions: ["sales_order.create", "sales_order.confirm", "sales_order.cancel"] };
    const form = {
      customerId: "c-naboodah", contactId: null, lpoNumber: "LPO-TEST", lpoDate: dubaiToday(), lpoAttachment: null,
      projectName: "Integration", siteAddress: "Dubai", orderDate: dubaiToday(), deliveryDate: dubaiToday(),
      salespersonId: "u-omar", currency: "AED" as const, exchangeRate: 1, paymentTerms: "Cash",
      advanceType: "percent" as const, advanceValue: 0, notes: "", useSections: false, attachments: [],
      quotationId: null, quotationNumber: null, quotationRevision: null,
      lines: [{ id: "flow-line", itemId: "i-clf24", description: "Chain link fence", specification: "", section: null, uom: "m", qty: 10, unitPrice: 42, unitCost: 31, discountPct: 0, vatPct: 5, fulfilment: "stock" as const, reserved: 0, produced: 0, dispatched: 0, invoiced: 0 }],
    };
    const before = inventory.getStockSummary(item.id);
    const order = await orders.saveSalesOrder({ form, confirm: true, user });
    expect(order.status).toBe("ready_to_dispatch");
    expect(inventory.getLocked(item.id)).toBe(before.locked + 10);
    const plan = await dispatches.getDispatchPlan(order.id);
    const dispatch = await dispatches.createDispatch({ orderId: order.id, maxSnapshot: { "flow-line": plan.lines[0].max }, user,
      form: { plannedDate: dubaiToday(), warehouse: warehouses[0], vehicleNo: "TEST-1", driverName: "Driver", driverPhone: "", transporter: "Own fleet", lines: [{ soLineId: "flow-line", qty: 4, bundles: 0, batchNo: "" }] } });
    await dispatches.dispatchAction(dispatch.id, { action: "load", version: dispatch.version, user, vehicleNo: "TEST-1", driverName: "Driver", driverPhone: "", transporter: "Own fleet" });
    expect(inventory.getStockSummary(item.id)).toMatchObject({ onHand: before.onHand - 4, locked: before.locked + 6 });
    expect(inventory.getMovements().at(-1)?.sourceDoc.id).toBe(dispatch.dispatchNo);
    expect((await orders.getSalesOrder(order.id)).lines[0].dispatched).toBe(4);
    const other = await orders.saveSalesOrder({ form: { ...form, lines: [{ ...form.lines[0], id: "cancel-line", qty: 2 }] }, confirm: true, user });
    expect(inventory.getLocked(item.id)).toBe(before.locked + 8);
    await orders.salesOrderAction(other.id, { action: "cancel", user, note: "Client cancelled" });
    expect(inventory.getLocked(item.id)).toBe(before.locked + 6);
  }, 15000);

  it("reserves one ledger's stock, protects competing orders, and releases on cancellation", () => {
    const item = inventory.findStockItem("CLF-24")!;
    const before = inventory.getStockSummary(item.id);
    expect(sales.availableNow("i-clf24")).toBe(before.available);
    expect(sales.reserve("SO-A", "L1", "i-clf24", 5000)).toBe(5000);
    expect(inventory.getStockSummary(item.id)).toMatchObject({ onHand: before.onHand, locked: 5000, available: 200 });
    expect(sales.availableNow("i-clf24", "SO-A")).toBe(before.available);
    expect(sales.reserve("SO-B", "L1", "i-clf24", 500)).toBe(200);
    // Replaying the same reservation replaces it instead of double-locking stock.
    expect(sales.reserve("SO-A", "L1", "i-clf24", 5000)).toBe(5000);
    expect(inventory.getLocked(item.id)).toBe(5200);
    expect(sales.releaseReservation("SO-A")).toBe(5000);
    expect(sales.availableNow("i-clf24")).toBe(5000);
  });

  it("dispatches into the visible ledger and consumes only the sending order's reservation", () => {
    const item = inventory.findStockItem("CLF-24")!;
    sales.reserve("SO-A", "L1", "i-clf24", 100);
    sales.reserve("SO-B", "L1", "i-clf24", 100);
    expect(sales.issueStocks("SO-A", [{ lineId: "L1", itemId: "i-clf24", qty: 60 }], "Store user", "DS-1")).toBe(true);
    expect(inventory.getStockSummary(item.id)).toMatchObject({ onHand: 5140, locked: 140, available: 5000 });
    expect(inventory.getMovements().at(-1)).toMatchObject({ itemId: item.id, qty: -60, type: "DISPATCH", sourceDoc: { type: "DS", id: "DS-1", lineId: "L1" }, createdBy: "Store user" });
    expect(inventory.getSalesReservations(item.id).find((r) => r.orderId === "SO-B")?.qty).toBe(100);
  });

  it("rejects an entire multi-line dispatch if a later line is short", () => {
    sales.reserve("SO-A", "L1", "i-clf24", 100);
    const before = inventory.getMovements().length;
    const held = inventory.getSalesReservations();
    expect(sales.issueStocks("SO-A", [
      { lineId: "L1", itemId: "i-clf24", qty: 60 },
      { lineId: "L2", itemId: "i-gte-sld8", qty: 2 },
    ])).toBe(false);
    expect(inventory.getMovements()).toHaveLength(before);
    expect(inventory.getSalesReservations()).toEqual(held);
  });

  it("accounts for repeated items on different dispatch lines without double-spending", () => {
    sales.reserve("SO-A", "L1", "i-gte-sw4", 2);
    sales.reserve("SO-A", "L2", "i-gte-sw4", 2);
    expect(sales.issueStocks("SO-A", [
      { lineId: "L1", itemId: "i-gte-sw4", qty: 2 },
      { lineId: "L2", itemId: "i-gte-sw4", qty: 3 },
    ])).toBe(false);
    expect(sales.issueStocks("SO-A", [
      { lineId: "L1", itemId: "i-gte-sw4", qty: 2 },
      { lineId: "L2", itemId: "i-gte-sw4", qty: 2 },
    ])).toBe(true);
    expect(inventory.getStockSummary(inventory.findStockItem("GTE-SW4")!.id)).toMatchObject({ onHand: 0, locked: 0 });
  });

  it("joins live references by exact code and leaves new stockable items at zero", () => {
    const master = { id: "live-ref", code: "CLF-24", name: "Catalog item", specification: "", uom: "m", baseUom: "m", isStocked: true, salesToBaseFactor: 1, unitPrice: 42, unitCost: 31 };
    sales.registerCatalogStock([master, { ...master, id: "new-ref", code: "NEW-SKU" }, { ...master, id: "service", code: "SERVICE", isStocked: false }]);
    expect(sales.availableNow("live-ref")).toBe(sales.availableNow("i-clf24"));
    expect(sales.availableNow("new-ref")).toBe(0);
    expect(sales.availableNow("service")).toBeNull();
    expect(inventory.findStockItem("NEW-SKU")).toBeDefined();
    expect(sales.availableNow("i-ins-clf")).toBeNull();
  });

  it("uses explicit base-unit conversions and rejects missing conversions", () => {
    const item = { id: "coil-ref", code: "RM-GIW-250", name: "Wire", specification: "", uom: "coil", baseUom: "kg", isStocked: true, salesToBaseFactor: 500, unitPrice: 100, unitCost: 90 };
    sales.registerCatalogStock([item]);
    const wire = inventory.findStockItem(item.code)!;
    const before = inventory.getAvailable(wire.id);
    expect(sales.reserve("SO-C", "L1", item.id, 2)).toBe(2);
    expect(inventory.getAvailable(wire.id)).toBe(before - 1000);
    sales.registerCatalogStock([{ ...item, salesToBaseFactor: null }]);
    expect(() => sales.availableNow(item.id)).toThrow(/conversion/);
    sales.releaseReservation("SO-C");
  });

  it("inventory receipts and production locks immediately change sales availability", () => {
    const item = { id: "raw-wire", code: "RM-GIW-250", name: "Wire", specification: "", uom: "kg", baseUom: "kg", isStocked: true, salesToBaseFactor: 1, unitPrice: 10, unitCost: 9 };
    sales.registerCatalogStock([item]);
    const wire = inventory.findStockItem(item.code)!;
    const before = sales.availableNow(item.id)!;
    inventory.processMaterialRequest("mr_1001");
    expect(sales.availableNow(item.id)).toBe(before - 2000);
    inventory.receiveStock({ itemId: wire.id, locationId: "QC", batch: "NEW-QC", qty: 100, unitCost: 900, sourceDoc: { type: "GRN", id: "GRN-QC" }, createdBy: "Store" });
    expect(sales.availableNow(item.id)).toBe(before - 2000);
    inventory.receiveStock({ itemId: wire.id, locationId: "WH-A", batch: "NEW-LOT", qty: 100, unitCost: 900, sourceDoc: { type: "GRN", id: "GRN-1" }, createdBy: "Store" });
    expect(sales.availableNow(item.id)).toBe(before - 1900);
  });
});
