import { ZodError } from "zod";
import {
  salesOrderFormSchema,
  salesOrderListSchema,
  salesOrderLookupsSchema,
  salesOrderSchema,
  salesOrderSummarySchema,
  openOrderStatuses,
  terminalOrderStatuses,
  type Amendment,
  type SalesOrder,
  type SalesOrderForm,
  type SalesOrderLine,
  type SalesOrderListParams,
  type SalesOrderStatus,
  type ServerSalesOrderAction,
  groupOfStatus,
} from "../types/salesOrder";
import type { Currency, QuotationLine } from "../types/quotation";
import { addDays, daysBetween, dubaiToday, quantity } from "../lib/formatters";
import { DEFAULT_VAT_PCT, documentTotals, fromAed, toAedMinor } from "../lib/salesMath";
import {
  advanceRequired,
  creditCheck,
  dispatchedPct,
  DISPATCH_WINDOW_DAYS,
  isDelayed,
  postConfirmStatus,
  salesOrderActions,
} from "../lib/salesOrderRules";
import { salespeople, userName, type SessionUser } from "../lib/permissions";
import { customerAccounts, customers, exchangeRates, items } from "./salesMasterData";
import { convertibleQuotation, getQuotationLookups, linkQuotationToSalesOrder } from "./quotationsClient";
import { useMockMasters } from "./masters";
import { availableNow, isStocked, registerCatalogStock, releaseReservation, reserve } from "./inventoryMock";
import {
  ApiError,
  peekQuotation,
  salesOrderIdFor,
} from "./quotations";

// In-memory mock of /api/sales/orders/. Replace with Django REST calls; keep the shapes.

export { ApiError };
export const PAGE_SIZE = 20;
const delay = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
let sequence = 0;
const nextId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(sequence += 1)}`;
const at = (date: string, hours: number) =>
  new Date(Date.parse(`${date}T05:00:00Z`) + hours * 3_600_000).toISOString();
const round3 = (value: number) => Math.round(value * 1000) / 1000;
const orderNumber = (n: number) => `SO-2026-${String(n).padStart(4, "0")}`;
const totalOf = (order: Pick<SalesOrder, "lines">) => documentTotals(order.lines).total;
/** Customers from the database (real mode), kept so saves can resolve ids the mock list never had. */
const liveCustomers = new Map<string, (typeof customers)[number]>();
const liveSalespeople = new Map<string, string>();
const noAccount = { type: "private" as const, creditLimit: 0, outstanding: 0, overdue: 0, siteAddresses: [] as string[] };
const accountFor = (customerId: string) => customerAccounts[customerId] ?? (liveCustomers.has(customerId) ? noAccount : undefined);
const customerFor = (customerId: string) => liveCustomers.get(customerId) ?? customers.find((c) => c.id === customerId);
async function loadLiveCustomers() {
  if (useMockMasters) return null;
  const live = await getQuotationLookups();
  registerCatalogStock(live.items);
  liveCustomers.clear();
  live.customers.forEach((c) => liveCustomers.set(c.id, c));
  liveSalespeople.clear();
  live.salespeople.forEach((person) => liveSalespeople.set(person.id, person.name));
  return live;
}

function toOrderLine(line: QuotationLine, fulfilment?: SalesOrderLine["fulfilment"]): SalesOrderLine {
  return {
    ...line,
    fulfilment: fulfilment ?? (isStocked(line.itemId) ? "stock" : "mto"),
    reserved: 0,
    produced: 0,
    dispatched: 0,
    invoiced: 0,
  };
}

// ---------- Seed data ----------

type SeedLine = [itemId: string, qty: number, discount?: number, fulfilment?: SalesOrderLine["fulfilment"]];
interface Seed {
  quote?: string;
  c?: string;
  project?: string;
  site?: number;
  sp?: string;
  ago?: number;
  cur?: Currency;
  lines?: SeedLine[];
  status: SalesOrderStatus;
  deliverIn: number;
  lpo?: string | null;
  advancePct?: number;
}
const seeds: Seed[] = [
  { quote: "q105r0", status: "invoiced", deliverIn: 21, lpo: "NP-PO-77120", advancePct: 20 },
  { quote: "q106r0", status: "closed", deliverIn: 14, lpo: "ALEC/PO/4471" },
  { quote: "q104r0", status: "in_production", deliverIn: 12, lpo: "GEC-PO-1180", advancePct: 30 },
  { quote: "q110r0", status: "ready_to_dispatch", deliverIn: 10, lpo: "ANG-LPO-55201" },
  { quote: "q111r0", status: "awaiting_advance", deliverIn: 20, lpo: "GPS-0091", advancePct: 25 },
  { quote: "q114r0", status: "on_hold_credit", deliverIn: 18, lpo: "ASGC-LPO-2290" },
  { quote: "q116r0", status: "partially_dispatched", deliverIn: 8, lpo: "KCE-PO-6012" },
  { quote: "q118r0", status: "confirmed", deliverIn: 25, lpo: "ALEC/PO/4502" },
  { quote: "q120r0", status: "partially_invoiced", deliverIn: 15, lpo: "GGC-PO-3310" },
  { quote: "q123r1", status: "on_hold_credit", deliverIn: 30, lpo: "KCE-PO-6044" },
  { c: "c-naboodah", project: "Warehouse 7 perimeter", site: 0, sp: "u-omar", ago: 1, status: "draft", deliverIn: 21, lpo: "ANG-LPO-55340", lines: [["i-clf24", 640, 3], ["i-gte-sw4", 1], ["i-ins-clf", 640]] },
  { c: "c-dm", project: "Al Warqa park fencing", site: 1, sp: "u-sara", ago: 2, status: "draft", deliverIn: 30, lpo: null, lines: [["i-wmp20", 220], ["i-ftg", 230]] },
  { c: "c-alec", project: "Dubai South logistics fence", site: 0, sp: "u-sara", ago: 6, status: "confirmed", deliverIn: 24, lpo: "ALEC/PO/4517", lines: [["i-wmp358", 180, 5], ["i-gte-sld8", 2, 0, "mto"]] },
  { c: "c-ghantoot", project: "Mussafah M-40 boundary", site: 1, sp: "u-ravi", ago: 28, status: "in_production", deliverIn: 18, lpo: "GGC-PO-3366", lines: [["i-pal24", 420, 4, "mto"], ["i-gte-sw4", 2]] },
  { c: "c-nesma", project: "Riyadh depot gates", site: 1, sp: "u-faisal", ago: 12, status: "ready_to_dispatch", cur: "SAR", deliverIn: 9, lpo: "NP-PO-77245", lines: [["i-gte-sw4", 1], ["i-clf30", 120, 2]] },
  { c: "c-galfar", project: "Sohar yard extension", site: 0, sp: "u-faisal", ago: 34, status: "partially_dispatched", cur: "OMR", deliverIn: 20, lpo: "GEC-PO-1205", lines: [["i-clf24", 1800, 6], ["i-ftg", 600]] },
  { c: "c-gulfperimeter", project: "Ajman marina gates", site: 1, sp: "u-ravi", ago: 40, status: "dispatched", deliverIn: 14, lpo: "GPS-0084", lines: [["i-gte-sw4", 1], ["i-ins-gte", 1]] },
  { c: "c-naboodah", project: "Al Quoz showroom fence", site: 2, sp: "u-omar", ago: 55, status: "invoiced", deliverIn: 12, lpo: "ANG-LPO-54980", lines: [["i-wmp20", 90, 5], ["i-ins-clf", 225]] },
  { c: "c-dm", project: "Hatta trail gabions", site: 0, sp: "u-sara", ago: 80, status: "closed", deliverIn: 20, lpo: "DM-PO-2026-1187", lines: [["i-gab211", 380, 4], ["i-gtx200", 1500]] },
  { c: "c-asgc", project: "Site C hoarding (cancelled)", site: 0, sp: "u-omar", ago: 20, status: "cancelled", deliverIn: 10, lpo: "ASGC-LPO-2261", lines: [["i-wmp20", 140, 8]] },
  { c: "c-khansaheb", project: "Expo access road barriers", site: 2, sp: "u-omar", ago: 65, status: "closed_short", deliverIn: 18, lpo: "KCE-PO-5970", lines: [["i-clf24", 1200, 5]] },
  { c: "c-bawani", project: "Tabuk camp extension", site: 0, sp: "u-faisal", ago: 3, status: "awaiting_advance", cur: "SAR", deliverIn: 35, lpo: "BWN-118", advancePct: 50, lines: [["i-clf24", 900, 4], ["i-gte-sw4", 1]] },
  { c: "c-alec", project: "Meydan phase 2 geotextile", site: 1, sp: "u-sara", ago: 10, status: "in_production", deliverIn: 16, lpo: "ALEC/PO/4531", lines: [["i-gtx200", 4200], ["i-ggd40", 3000, 0, "mto"]] },
  { c: "c-dm", project: "Mushrif park playground fence", site: 1, sp: "u-ravi", ago: 45, status: "partially_invoiced", deliverIn: 21, lpo: "DM-PO-2026-1233", lines: [["i-clf30", 350], ["i-gte-sw4", 1], ["i-ins-clf", 350]] },
  { c: "c-naboodah", project: "Al Quoz showroom fence – extra run", site: 2, sp: "u-omar", ago: 0, status: "draft", deliverIn: 14, lpo: "ANG-LPO-54980", lines: [["i-wmp20", 30]] },
];

const progress: Record<SalesOrderStatus, { produced: number; dispatched: number; invoiced: number; paid: number }> = {
  draft: { produced: 0, dispatched: 0, invoiced: 0, paid: 0 },
  confirmed: { produced: 0, dispatched: 0, invoiced: 0, paid: 0 },
  on_hold_credit: { produced: 0, dispatched: 0, invoiced: 0, paid: 0 },
  awaiting_advance: { produced: 0, dispatched: 0, invoiced: 0, paid: 0 },
  in_production: { produced: 0.4, dispatched: 0, invoiced: 0, paid: 0 },
  ready_to_dispatch: { produced: 1, dispatched: 0, invoiced: 0, paid: 0 },
  partially_dispatched: { produced: 1, dispatched: 0.5, invoiced: 0, paid: 0 },
  dispatched: { produced: 1, dispatched: 1, invoiced: 0, paid: 0 },
  partially_invoiced: { produced: 1, dispatched: 1, invoiced: 0.5, paid: 0 },
  invoiced: { produced: 1, dispatched: 1, invoiced: 1, paid: 0.4 },
  closed: { produced: 1, dispatched: 1, invoiced: 1, paid: 1 },
  closed_short: { produced: 0.7, dispatched: 0.7, invoiced: 0.7, paid: 0.7 },
  cancelled: { produced: 0, dispatched: 0, invoiced: 0, paid: 0 },
};
const reached = (status: SalesOrderStatus, step: SalesOrderStatus) => {
  const order: SalesOrderStatus[] = ["draft", "confirmed", "in_production", "ready_to_dispatch", "partially_dispatched", "dispatched", "partially_invoiced", "invoiced", "closed"];
  return order.indexOf(status) >= order.indexOf(step);
};

function buildSeed(seed: Seed, index: number, today: string): SalesOrder {
  const number = orderNumber(index + 1);
  const id = salesOrderIdFor(number);
  const quote = seed.quote ? peekQuotation(seed.quote) : null;
  const customerId = quote?.customerId ?? seed.c!;
  const customer = customerFor(customerId)!;
  const account = accountFor(customerId);
  const currency = quote?.currency ?? seed.cur ?? "AED";
  const rate = exchangeRates[currency];
  const orderDate = quote ? (addDays(quote.date, 5) > today ? today : addDays(quote.date, 5)) : addDays(today, -(seed.ago ?? 0));
  const lines: SalesOrderLine[] = quote
    ? quote.lines.map((line) => toOrderLine({ ...line, id: `${id}-${line.id}` }))
    : seed.lines!.map(([itemId, qty, discount = 0, fulfilment], lineIndex) => {
        const item = items.find((i) => i.id === itemId)!;
        return toOrderLine(
          {
            id: `${id}-l${lineIndex}`, itemId, description: item.name, specification: item.specification,
            section: null, uom: item.uom, uomId: item.salesUomId ?? null, qty, unitPrice: fromAed(item.unitPrice, rate), discountPct: discount,
            vatPct: currency === "AED" ? DEFAULT_VAT_PCT : 0, unitCost: fromAed(item.unitCost, rate),
          },
          fulfilment,
        );
      });
  const sp = quote?.salespersonId ?? seed.sp!;
  const step = progress[seed.status];
  const confirmed = seed.status !== "draft";
  const order: SalesOrder = {
    id, number, status: seed.status,
    customerId, customerName: customer.name, contactId: quote?.contactId ?? customer.contacts[0]?.id ?? null,
    lpoNumber: seed.lpo ?? "", lpoDate: seed.lpo ? orderDate : "",
    lpoAttachment: seed.lpo ? { id: `${id}-lpo`, name: `${seed.lpo}.pdf`, size: 214_000 + index * 913 } : null,
    projectName: quote?.projectName ?? seed.project ?? "",
    sectorId: quote?.sectorId ?? null, jobTypeId: quote?.jobTypeId ?? null, scopeOfWorkId: quote?.scopeOfWorkId ?? null,
    siteAddress: account.siteAddresses[seed.site ?? 0] ?? "",
    orderDate, deliveryDate: addDays(orderDate, seed.deliverIn),
    salespersonId: sp, salespersonName: userName(sp), currency, exchangeRate: rate,
    paymentTerms: quote?.paymentTerms ?? customer.paymentTerms,
    advanceType: "percent", advanceValue: seed.advancePct ?? 0, notes: "",
    useSections: quote?.useSections ?? false, lines,
    attachments: quote?.attachments ?? [],
    quotationId: quote?.id ?? null, quotationNumber: quote?.number ?? null, quotationRevision: quote?.revision ?? null,
    createdBy: sp, createdByName: userName(sp), createdAt: at(orderDate, 3), updatedAt: at(orderDate, 3),
    confirmedAt: confirmed && seed.status !== "cancelled" ? at(orderDate, 6) : null,
    version: 1, advanceReceived: 0, holdNote: null, closeReason: null,
    productionRequests: [], deliveries: [], invoices: [], payments: [], amendments: [], activity: [],
  };
  const log = (hours: number, user: string, action: string, note?: string) =>
    order.activity.push({ id: nextId("a"), at: at(orderDate, hours), userName: user, action, ...(note ? { note } : {}) });
  log(3, order.createdByName, quote ? `Created from ${quote.number} Rev ${quote.revision}` : "Created sales order");
  if (!confirmed) return order;
  if (seed.status === "cancelled") {
    order.closeReason = "Client postponed the project indefinitely.";
    log(30, "Sara Nasser", "Cancelled", order.closeReason);
    return order;
  }
  log(6, order.createdByName, "Confirmed order");
  const total = totalOf(order);
  const required = advanceRequired(order, total);
  if (required && !["awaiting_advance", "on_hold_credit"].includes(seed.status)) {
    order.advanceReceived = required;
    order.payments.push({ id: nextId("p"), date: addDays(orderDate, 2), reference: `TT-${4400 + index}`, amount: required, kind: "Advance" });
    log(50, "Leena Joseph", "Advance received", `${currency} ${(required / 100).toFixed(2)}`);
  }
  for (const line of order.lines) {
    const produced = round3(line.qty * step.produced);
    const dispatched = round3(line.qty * step.dispatched);
    line.dispatched = dispatched;
    line.invoiced = round3(line.qty * step.invoiced);
    if (terminalOrderStatuses.includes(seed.status)) {
      line.produced = produced;
      line.reserved = dispatched;
      continue;
    }
    if (line.fulfilment === "stock" && isStocked(line.itemId)) {
      const want = round3(line.qty - dispatched);
      const got = reserve(order.id, line.id, line.itemId!, want);
      line.reserved = round3(got + dispatched);
      line.produced = 0;
      if (got < want) order.productionRequests.push({ id: nextId("pr"), lineId: line.id, qty: round3(want - got), status: step.produced >= 1 ? "Completed" : "Requested" });
    } else {
      line.produced = isStocked(line.itemId) ? produced : 0;
      line.reserved = dispatched;
      if (isStocked(line.itemId))
        order.productionRequests.push({ id: nextId("pr"), lineId: line.id, qty: line.qty, status: step.produced >= 1 ? "Completed" : step.produced > 0 ? "In progress" : "Requested" });
    }
  }
  if (seed.status === "on_hold_credit") {
    order.holdNote = creditCheck(account, total, rate).reasons.join(" ") || "Credit limit review.";
    log(6.2, "System", "Put on hold – credit", order.holdNote);
  }
  if (seed.status === "awaiting_advance") log(6.2, "System", "Awaiting advance", `${order.advanceValue}% advance required before production.`);
  if (reached(seed.status, "in_production")) log(30, "Production", "Production started");
  if (reached(seed.status, "ready_to_dispatch")) log(24 * 6, "QC", "QC passed · ready to dispatch");
  const dispatchedSteps: SalesOrderStatus[] = ["partially_dispatched", "dispatched", "partially_invoiced", "invoiced", "closed", "closed_short"];
  if (dispatchedSteps.includes(seed.status)) {
    const date = addDays(orderDate, Math.min(seed.deliverIn, 9));
    order.deliveries.push({ id: nextId("d"), number: `DN-${5100 + index}`, date, status: seed.status === "partially_dispatched" ? "Dispatched" : "Delivered", vehicle: `Truck D-${31200 + index}`, summary: order.lines.map((l) => `${quantity(l.dispatched)} ${l.uom} ${l.description}`).join(" · ") });
    log(24 * 9, "Logistics", `Dispatched ${order.deliveries[0].number}`);
  }
  if (step.invoiced > 0) {
    const amount = Math.round(total * step.invoiced);
    order.invoices.push({ id: nextId("i"), number: `INV-${2100 + index}`, date: addDays(orderDate, 12), amount, paid: Math.round(total * step.paid) });
    log(24 * 12, "Leena Joseph", `Invoiced INV-${2100 + index}`);
    if (step.paid > 0) order.payments.push({ id: nextId("p"), date: addDays(orderDate, 30), reference: `TT-${4500 + index}`, amount: Math.round(total * step.paid), kind: "Invoice payment" });
  }
  if (seed.status === "closed") log(24 * 31, "Leena Joseph", "Closed · fully paid");
  if (seed.status === "closed_short") {
    order.closeReason = "Client reduced the scope; remaining 30% not required.";
    log(24 * 20, "Sara Nasser", "Closed short", order.closeReason);
  }
  return order;
}

const db = (() => {
  const today = dubaiToday();
  return { orders: seeds.map((seed, index) => buildSeed(seed, index, today)), nextNumber: seeds.length + 1 };
})();

// ---------- Helpers ----------

function findOrder(id: string) {
  const order = db.orders.find((o) => o.id === id);
  if (!order) throw new ApiError(404, "This sales order doesn't exist.", "not_found");
  return order;
}
const log = (order: SalesOrder, user: string, action: string, note?: string) =>
  order.activity.push({ id: nextId("a"), at: new Date().toISOString(), userName: user, action, ...(note ? { note } : {}) });
const touch = (order: SalesOrder) => {
  order.version += 1;
  order.updatedAt = new Date().toISOString();
};
const out = (order: SalesOrder) => salesOrderSchema.parse(clone(order));

function progressLabel(lines: SalesOrderLine[]) {
  const uoms = new Set(lines.map((line) => line.uom));
  if (uoms.size === 1) {
    const sum = (key: "qty" | "dispatched") => round3(lines.reduce((total, line) => total + line[key], 0));
    return `${quantity(sum("dispatched"))}/${quantity(sum("qty"))} ${lines[0].uom}`;
  }
  return `${Math.round(dispatchedPct(lines))}% of ${lines.length} items`;
}

/** Called when an order is cancelled or closed short, so other modules can release what they hold. */
const closeHooks: ((orderId: string) => void)[] = [];

/**
 * Server-side access for other mock modules (dispatches). Not for UI code.
 * Mutate through these so versions and the activity log stay consistent.
 */
export const orderStore = {
  all: () => db.orders,
  find: findOrder,
  log,
  touch,
  out,
  onClose: (hook: (orderId: string) => void) => closeHooks.push(hook),
};

function parseForm(form: SalesOrderForm) {
  try {
    return salesOrderFormSchema.parse(form);
  } catch (error) {
    throw new ApiError(400, error instanceof ZodError ? error.issues[0]?.message ?? "Invalid order." : "Invalid order.", "invalid");
  }
}

/** Checks that must pass before an order can be confirmed. Throws ApiError. */
function confirmChecks(order: SalesOrder, snapshot?: Record<string, number | null>) {
  const customer = customerFor(order.customerId);
  const account = accountFor(order.customerId);
  if (!customer || !account) throw new ApiError(400, "Choose a customer.", "invalid");
  if (customer.status !== "active")
    throw new ApiError(400, `${customer.name} is ${customer.status === "blocked" ? "blocked" : "on hold"}. Orders for this customer can't be confirmed.`, "customer_blocked");
  if (account.type === "government" && !order.lpoNumber.trim())
    throw new ApiError(400, "Government customers must supply an LPO before the order is confirmed.", "lpo_required");
  const total = totalOf(order);
  if (total <= 0) throw new ApiError(400, "Grand total must be more than 0 before confirming.", "invalid");
  if (advanceRequired(order, total) > total) throw new ApiError(400, "Advance can't be more than the grand total.", "invalid");
  if (snapshot) {
    const changed = order.lines
      .filter((line) => line.fulfilment === "stock" && isStocked(line.itemId))
      .map((line) => ({ itemId: line.itemId!, name: line.description, qty: line.qty, before: snapshot[line.itemId!] ?? null, now: availableNow(line.itemId!, order.id) }))
      .filter((row, index, rows) => row.before !== row.now && rows.findIndex((r) => r.itemId === row.itemId) === index);
    if (changed.length)
      throw new ApiError(409, "Stock availability changed since the form was opened.", "availability_changed", changed);
  }
}

/** Reserves stock, raises production requests, runs the credit check and sets the status. */
function confirm(order: SalesOrder, user: SessionUser) {
  releaseReservation(order.id);
  order.productionRequests = [];
  const notes: string[] = [];
  for (const line of order.lines) {
    if (!isStocked(line.itemId)) {
      line.reserved = 0;
      continue;
    }
    if (line.fulfilment === "stock") {
      line.reserved = reserve(order.id, line.id, line.itemId!, line.qty);
      const shortfall = round3(line.qty - line.reserved);
      notes.push(`Reserved ${quantity(line.reserved)} ${line.uom} ${line.description}`);
      if (shortfall > 0) order.productionRequests.push({ id: nextId("pr"), lineId: line.id, qty: shortfall, status: "Requested" });
    } else {
      line.reserved = 0;
      order.productionRequests.push({ id: nextId("pr"), lineId: line.id, qty: line.qty, status: "Requested" });
    }
  }
  order.confirmedAt = new Date().toISOString();
  log(order, user.name, "Confirmed order", [...notes, order.productionRequests.length ? `${order.productionRequests.length} production request(s) raised` : ""].filter(Boolean).join("\n"));
  const total = totalOf(order);
  const credit = creditCheck(accountFor(order.customerId), total, order.exchangeRate);
  if (credit.hold) {
    order.status = "on_hold_credit";
    order.holdNote = credit.reasons.join(" ");
    log(order, "System", "Put on hold – credit", order.holdNote);
  } else afterHold(order);
}
function afterHold(order: SalesOrder) {
  order.holdNote = null;
  if (advanceRequired(order, totalOf(order)) > order.advanceReceived) {
    order.status = "awaiting_advance";
    log(order, "System", "Awaiting advance");
  } else order.status = postConfirmStatus(order.lines);
}

// ---------- Queries ----------

export async function listSalesOrders(params: SalesOrderListParams) {
  await delay();
  const today = dubaiToday();
  const search = params.q.trim().toLowerCase();
  const project = params.project.trim().toLowerCase();
  const dateOf = (o: SalesOrder) => (params.dateBy === "delivery" ? o.deliveryDate : o.orderDate);
  const filtered = db.orders.filter(
    (o) =>
      (!search || [o.number, o.customerName, o.lpoNumber, o.projectName].some((v) => v.toLowerCase().includes(search))) &&
      (!params.sp || o.salespersonId === params.sp) &&
      (!params.from || dateOf(o) >= params.from) &&
      (!params.to || dateOf(o) <= params.to) &&
      (!params.cur || o.currency === params.cur) &&
      (!project || o.projectName.toLowerCase().includes(project)) &&
      (!params.delayed || isDelayed(o, today)),
  );
  const status_counts: Record<string, number> = { all: filtered.length };
  for (const o of filtered) {
    const group = groupOfStatus(o.status);
    status_counts[group] = (status_counts[group] ?? 0) + 1;
  }
  const rows = filtered
    .filter((o) => params.status === "all" || groupOfStatus(o.status) === params.status)
    .map((o) => {
      const delayed = isDelayed(o, today);
      return {
        ...o,
        grandTotal: totalOf(o),
        dispatchedPct: dispatchedPct(o.lines),
        progressLabel: progressLabel(o.lines),
        delayed,
        daysLate: delayed ? daysBetween(o.deliveryDate, today) : 0,
      };
    });
  const desc = params.sort.startsWith("-");
  const field = params.sort.replace(/^-/, "");
  const value = (row: (typeof rows)[number]): string | number =>
    field === "grandTotal" ? toAedMinor(row.grandTotal, row.exchangeRate)
      : field === "customer" ? row.customerName.toLowerCase()
      : field === "deliveryDate" ? row.deliveryDate
      : field === "number" ? row.number
      : row.orderDate;
  rows.sort((a, b) => {
    const x = value(a), y = value(b);
    const order = x < y ? -1 : x > y ? 1 : a.number.localeCompare(b.number);
    return desc ? -order : order;
  });
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(Math.max(1, params.page), pages);
  return salesOrderListSchema.parse({
    count: rows.length,
    next: page < pages ? `/api/sales/orders/?page=${page + 1}` : null,
    previous: page > 1 ? `/api/sales/orders/?page=${page - 1}` : null,
    results: clone(rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)),
    status_counts,
  });
}

export async function getSalesOrderSummary() {
  await delay();
  const today = dubaiToday();
  const open = db.orders.filter((o) => openOrderStatuses.includes(o.status));
  return salesOrderSummarySchema.parse({
    openValue: open.reduce((sum, o) => sum + toAedMinor(totalOf(o), o.exchangeRate), 0),
    openCount: open.length,
    dispatchThisWeek: open.filter((o) => {
      const days = daysBetween(today, o.deliveryDate);
      return days >= 0 && days <= DISPATCH_WINDOW_DAYS && dispatchedPct(o.lines) < 100;
    }).length,
    delayed: db.orders.filter((o) => isDelayed(o, today)).length,
    onHoldCredit: db.orders.filter((o) => o.status === "on_hold_credit").length,
    onHoldAdvance: db.orders.filter((o) => o.status === "awaiting_advance").length,
  });
}

export async function getSalesOrder(id: string) {
  await delay();
  return out(findOrder(id));
}

export async function getSalesOrderLookups() {
  await delay(200);
  // Real mode: customers and items are the database ones; credit figures stay mock until accounts exist.
  const live = await loadLiveCustomers();
  return salesOrderLookupsSchema.parse(
    clone({
      customers: (live?.customers ?? customers).map((c) => ({ ...c, ...(customerAccounts[c.id] ?? noAccount) })),
      items: live?.items ?? items,
      salespeople: live?.salespeople ?? salespeople,
      exchangeRates: live?.exchangeRates ?? exchangeRates,
    }),
  );
}

/** Other orders for the same customer with this LPO number. */
export async function findOrdersByLpo(customerId: string, lpoNumber: string, excludeId?: string) {
  await delay(200);
  const lpo = lpoNumber.trim().toLowerCase();
  if (!lpo) return [];
  return db.orders
    .filter((o) => o.customerId === customerId && o.id !== excludeId && o.lpoNumber.trim().toLowerCase() === lpo)
    .map((o) => ({ id: o.id, number: o.number, status: o.status }));
}

// ---------- Commands ----------

export async function saveSalesOrder(input: {
  id?: string;
  version?: number;
  form: SalesOrderForm;
  confirm: boolean;
  availabilitySnapshot?: Record<string, number | null>;
  user: SessionUser;
}) {
  await delay(450);
  await loadLiveCustomers();
  const form = parseForm(input.form);
  if (!customerFor(form.customerId)) await loadLiveCustomers();
  const customer = customerFor(form.customerId);
  if (!customer) throw new ApiError(400, "Choose a customer.", "invalid");
  const derived = { customerName: customer.name, salespersonName: liveSalespeople.get(form.salespersonId) ?? userName(form.salespersonId) };
  const lines = form.lines.map((line) => ({ ...line, reserved: 0, produced: 0, dispatched: 0, invoiced: 0 }));
  if (input.id) {
    const order = findOrder(input.id);
    if (order.version !== input.version)
      throw new ApiError(409, "This order was changed by someone else. Reload to get the latest version.", "version_conflict");
    if (order.status !== "draft") throw new ApiError(409, "Only draft orders can be edited. Use Amend instead.", "not_editable");
    const candidate: SalesOrder = { ...order, ...form, ...derived, lines, quotationId: order.quotationId, quotationNumber: order.quotationNumber, quotationRevision: order.quotationRevision };
    if (input.confirm) confirmChecks(candidate, input.availabilitySnapshot);
    Object.assign(order, candidate);
    log(order, input.user.name, "Edited draft");
    if (input.confirm) confirm(order, input.user);
    touch(order);
    return out(order);
  }
  if (form.quotationId) {
    const quote = await convertibleQuotation(form.quotationId);
    if (form.quotationRevision !== null && quote.revision !== form.quotationRevision)
      throw new ApiError(409, `${quote.number} has a newer revision (Rev ${quote.revision}). Reload the order from it.`, "quotation_revised", { quotationId: quote.id, revision: quote.revision });
  }
  const now = new Date().toISOString();
  const number = orderNumber(db.nextNumber++);
  const order: SalesOrder = {
    ...form, ...derived, lines,
    id: salesOrderIdFor(number), number, status: "draft",
    createdBy: input.user.id, createdByName: input.user.name, createdAt: now, updatedAt: now,
    confirmedAt: null, version: 0, advanceReceived: 0, holdNote: null, closeReason: null,
    productionRequests: [], deliveries: [], invoices: [], payments: [], amendments: [], activity: [],
  };
  if (input.confirm) {
    try {
      confirmChecks(order, input.availabilitySnapshot);
    } catch (error) {
      db.nextNumber -= 1;
      throw error;
    }
  }
  log(order, input.user.name, form.quotationId ? `Created from ${form.quotationNumber} Rev ${form.quotationRevision}` : "Created sales order");
  db.orders.unshift(order);
  if (form.quotationId) await linkQuotationToSalesOrder(form.quotationId, order, input.user.name);
  if (input.confirm) confirm(order, input.user);
  touch(order);
  return out(order);
}

const headerFields: [keyof SalesOrderForm, string][] = [
  ["contactId", "Contact"], ["lpoNumber", "LPO no."], ["lpoDate", "LPO date"], ["projectName", "Project"],
  ["siteAddress", "Delivery site"], ["orderDate", "Order date"], ["deliveryDate", "Delivery date"],
  ["salespersonId", "Salesperson"], ["paymentTerms", "Payment terms"], ["advanceType", "Advance type"],
  ["advanceValue", "Advance"], ["notes", "Notes"],
];
const text = (value: unknown) => (value === null || value === undefined || value === "" ? "—" : String(value));

/** Changes a confirmed order and records every change in the amendment log. */
export async function amendSalesOrder(input: { id: string; version: number; form: SalesOrderForm; reason: string; user: SessionUser }) {
  await delay(450);
  const order = findOrder(input.id);
  if (order.version !== input.version)
    throw new ApiError(409, "This order was changed by someone else. Reload to get the latest version.", "version_conflict");
  if (!salesOrderActions(order, input.user).has("amend"))
    throw new ApiError(403, "This order can't be amended in its current status or with your role.", "forbidden");
  if (!input.reason.trim()) throw new ApiError(400, "Add a reason for the amendment.", "invalid");
  const form = parseForm({ ...input.form, currency: order.currency, exchangeRate: order.exchangeRate, customerId: order.customerId });
  const changes: Amendment["changes"] = [];
  for (const [key, label] of headerFields)
    if (text(order[key]) !== text(form[key])) changes.push({ field: label, from: text(order[key]), to: text(form[key]) });
  const nextLines: SalesOrderLine[] = [];
  for (const line of form.lines) {
    const before = order.lines.find((l) => l.id === line.id);
    if (!before) {
      changes.push({ field: `Line added`, from: "—", to: `${line.description} × ${quantity(line.qty)} ${line.uom}` });
      nextLines.push({ ...line, reserved: 0, produced: 0, dispatched: 0, invoiced: 0 });
      continue;
    }
    if (line.qty < before.dispatched)
      throw new ApiError(400, `${before.description}: quantity can't go below the ${quantity(before.dispatched)} ${before.uom} already dispatched.`, "invalid");
    const priceChanged = line.unitPrice !== before.unitPrice || line.discountPct !== before.discountPct || line.vatPct !== before.vatPct;
    if (before.invoiced > 0 && priceChanged)
      throw new ApiError(400, `${before.description} has been invoiced, so its price can't change.`, "invalid");
    if (line.itemId !== before.itemId && (before.reserved > 0 || before.dispatched > 0))
      throw new ApiError(400, `${before.description} has stock reserved or dispatched, so its item can't change.`, "invalid");
    const fields: [keyof SalesOrderLine, string][] = [["qty", "qty"], ["unitPrice", "rate"], ["discountPct", "discount %"], ["vatPct", "VAT %"], ["description", "item"], ["fulfilment", "fulfilment"]];
    for (const [key, label] of fields)
      if (text(before[key]) !== text(line[key])) changes.push({ field: `${before.description} · ${label}`, from: text(before[key]), to: text(line[key]) });
    nextLines.push({ ...line, reserved: before.reserved, produced: before.produced, dispatched: before.dispatched, invoiced: before.invoiced });
  }
  for (const before of order.lines)
    if (!form.lines.some((l) => l.id === before.id)) {
      if (before.reserved > 0 || before.dispatched > 0)
        throw new ApiError(400, `${before.description} has stock reserved or dispatched, so it can't be deleted.`, "invalid");
      changes.push({ field: "Line removed", from: `${before.description} × ${quantity(before.qty)} ${before.uom}`, to: "—" });
    }
  if (!changes.length) throw new ApiError(400, "Nothing was changed.", "no_changes");
  const oldTotal = totalOf(order);
  Object.assign(order, form, { lines: nextLines, salespersonName: userName(form.salespersonId) });
  for (const line of order.lines) {
    if (line.fulfilment !== "stock" || !isStocked(line.itemId)) continue;
    const need = round3(line.qty - line.dispatched);
    const held = round3(line.reserved - line.dispatched);
    if (need !== held) {
      releaseReservation(order.id, line.id);
      line.reserved = round3(line.dispatched + reserve(order.id, line.id, line.itemId!, need));
    }
  }
  const newTotal = totalOf(order);
  if (oldTotal !== newTotal)
    changes.push({ field: "Grand total", from: (oldTotal / 100).toFixed(2), to: (newTotal / 100).toFixed(2) });
  order.amendments.push({ id: nextId("am"), at: new Date().toISOString(), userName: input.user.name, reason: input.reason.trim(), changes });
  log(order, input.user.name, `Amended order (${changes.length} change${changes.length === 1 ? "" : "s"})`, input.reason.trim());
  touch(order);
  return out(order);
}

export async function salesOrderAction(
  id: string,
  input: { action: ServerSalesOrderAction; user: SessionUser; note?: string },
) {
  await delay(400);
  const order = findOrder(id);
  const { action, user } = input;
  if (!salesOrderActions(order, user).has(action))
    throw new ApiError(403, "This action isn't available for the order's current status or your role.", "forbidden");
  const note = input.note?.trim() ?? "";
  switch (action) {
    case "confirm":
      confirmChecks(order);
      confirm(order, user);
      break;
    case "release_hold":
      if (!note) throw new ApiError(400, "Add a note explaining the release.", "invalid");
      if (order.createdBy === user.id) throw new ApiError(403, "You can't release a credit hold on your own order.", "forbidden");
      log(order, user.name, "Credit hold released", note);
      afterHold(order);
      break;
    case "record_advance": {
      const due = advanceRequired(order, totalOf(order)) - order.advanceReceived;
      order.advanceReceived += due;
      order.payments.push({ id: nextId("p"), date: dubaiToday(), reference: `TT-${Math.floor(Math.random() * 9000 + 1000)}`, amount: due, kind: "Advance" });
      log(order, user.name, "Advance received", `${order.currency} ${(due / 100).toFixed(2)}`);
      if (order.status === "awaiting_advance") order.status = postConfirmStatus(order.lines);
      break;
    }
    case "cancel":
      if (!note) throw new ApiError(400, "Add a reason for cancelling.", "invalid");
      if (order.lines.some((line) => line.dispatched > 0)) throw new ApiError(400, "Orders with dispatched goods can't be cancelled. Close short instead.", "invalid");
      releaseReservation(order.id);
      order.lines.forEach((line) => (line.reserved = 0));
      order.status = "cancelled";
      order.closeReason = note;
      closeHooks.forEach((hook) => hook(order.id));
      log(order, user.name, "Cancelled", note);
      break;
    case "close_short":
      if (!note) throw new ApiError(400, "Add a reason for closing short.", "invalid");
      releaseReservation(order.id);
      order.lines.forEach((line) => (line.reserved = line.dispatched));
      order.status = "closed_short";
      order.closeReason = note;
      closeHooks.forEach((hook) => hook(order.id));
      log(order, user.name, "Closed short", note);
      break;
  }
  touch(order);
  return out(order);
}

/** Builds an order form from the quote's latest revision. Totals match the quote exactly. */
export async function getOrderPrefillFromQuotation(quotationId: string) {
  await delay();
  const quote = await convertibleQuotation(quotationId);
  return {
    quote,
    lines: quote.lines.map((line) => toOrderLine({ ...line, id: nextId("line") })),
  };
}

/** Dev only: bumps the version as if another user saved the order. */
export async function simulateExternalEdit(id: string) {
  await delay(150);
  const order = findOrder(id);
  log(order, "Sara Nasser", "Edited (simulated concurrent edit)");
  touch(order);
}
export { simulateStockChange } from "./inventoryMock";
