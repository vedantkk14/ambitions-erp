import { ApiError, http } from "./http";
import {
  salesOrderListSchema,
  salesOrderSchema,
  salesOrderSummarySchema,
  openOrderStatuses,
  orderStatusGroups,
  type OrderStatusGroup,
  type SalesOrder,
  type SalesOrderForm,
  type SalesOrderListParams,
  type ServerSalesOrderAction,
} from "../types/salesOrder";
import { DISPATCH_WINDOW_DAYS, isDelayed } from "../lib/salesOrderRules";
import { daysBetween, dubaiToday } from "../lib/formatters";
import { toAedMinor } from "../lib/salesMath";
import type { SessionUser } from "../lib/permissions";

// Real Django endpoints under /api/v1/sales/sales-orders/. The backend doesn't yet implement
// credit holds, advance payments, invoicing or amendments (see order_services.py); those fields
// come back as empty/zero defaults below rather than invented values.

const BASE = "/api/v1/sales/sales-orders/";
const one = (id: string, suffix = "") => {
  if (!/^\d+$/.test(id)) throw new ApiError(404, "This sales order doesn't exist.", "not_found");
  return `${BASE}${id}/${suffix}`;
};

interface ServerLine {
  id: number;
  itemId: string | null;
  description: string;
  uom: string;
  uomId: number | null;
  qty: number;
  unitPrice: number;
  discountPct: number;
  vatPct: number;
  unitCost: number;
  reservedBase: number;
  dispatchedBase: number;
  reservationRef: string | null;
  productionRef: string | null;
}
interface ServerOrder {
  id: string;
  number: string;
  status: string;
  customerId: string;
  customerName: string;
  contactId: string | null;
  quotationId: number | null;
  projectName: string;
  siteAddress: string;
  lpoNumber: string;
  lpoDate: string | null;
  salespersonId: string;
  salespersonName: string;
  orderDate: string;
  deliveryDate: string;
  currency: string;
  exchangeRate: number;
  paymentTerms: string;
  notes: string;
  lines: ServerLine[];
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  closeReason: string | null;
  grandTotal: number;
  quotationNumber?: string | null;
  activity: { id: string; at: string; userName: string; action: string; note?: string }[];
}

function adaptLine(line: ServerLine) {
  return {
    id: String(line.id),
    itemId: line.itemId,
    description: line.description,
    specification: "",
    section: null,
    uom: line.uom,
    uomId: line.uomId,
    qty: line.qty,
    unitPrice: line.unitPrice,
    discountPct: line.discountPct,
    vatPct: line.vatPct,
    unitCost: line.unitCost,
    fulfilment: "stock" as const,
    reserved: line.reservedBase,
    produced: 0,
    dispatched: line.dispatchedBase,
    invoiced: 0,
  };
}

type OrderProductionRequest = SalesOrder["productionRequests"][number];
const PR_STATUS: Record<string, OrderProductionRequest["status"]> = {
  NEW: "Requested",
  PLANNED: "Requested",
  IN_PROGRESS: "In progress",
  ON_HOLD: "In progress",
  COMPLETED: "Completed",
  SHORT_CLOSED: "Completed",
};

/** Confirming an order raises a production request per short line (`productionRef`). Live
 * status comes from production; without access to it, the line's own figures are shown. */
async function productionRequestsFor(o: ServerOrder): Promise<OrderProductionRequest[]> {
  const rows = await Promise.all(
    o.lines
      .filter((line) => line.productionRef)
      .map(async (line): Promise<OrderProductionRequest | null> => {
        const fallback: OrderProductionRequest = {
          id: line.productionRef!,
          lineId: String(line.id),
          qty: Math.max(line.qty - line.reservedBase, 0),
          status: "Requested",
        };
        try {
          const page = await http<{ results: { number: string; qty: string; status: string }[] }>(
            "/api/v1/production/requests/",
            { query: { search: line.productionRef!, source_type: "SO" } },
          );
          const row = page.results.find((r) => r.number === line.productionRef);
          if (!row) return fallback;
          if (row.status === "CANCELLED") return null;
          return { ...fallback, qty: Number(row.qty), status: PR_STATUS[row.status] ?? "Requested" };
        } catch {
          return fallback;
        }
      }),
  );
  return rows.filter((row): row is OrderProductionRequest => row !== null);
}

const load = async (o: ServerOrder) => adapt(o, await productionRequestsFor(o));

/** Fields the mock's richer document carries that this backend doesn't build yet: these are
 * real empty/zero defaults (nothing has happened), never invented numbers. */
function adapt(o: ServerOrder, productionRequests: OrderProductionRequest[] = []): SalesOrder {
  return salesOrderSchema.parse({
    id: o.id,
    number: o.number,
    status: o.status,
    customerId: o.customerId,
    customerName: o.customerName,
    contactId: o.contactId,
    lpoNumber: o.lpoNumber,
    lpoDate: o.lpoDate ?? "",
    lpoAttachment: null,
    projectName: o.projectName,
    sectorId: null,
    jobTypeId: null,
    scopeOfWorkId: null,
    siteAddress: o.siteAddress,
    orderDate: o.orderDate,
    deliveryDate: o.deliveryDate,
    salespersonId: o.salespersonId,
    salespersonName: o.salespersonName,
    currency: o.currency,
    exchangeRate: o.exchangeRate,
    paymentTerms: o.paymentTerms,
    advanceType: "percent",
    advanceValue: 0,
    notes: o.notes,
    useSections: false,
    lines: o.lines.map(adaptLine),
    attachments: [],
    quotationId: o.quotationId !== null ? String(o.quotationId) : null,
    quotationNumber: null,
    quotationRevision: null,
    createdBy: o.createdBy,
    createdByName: o.createdByName,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    confirmedAt: o.status === "draft" ? null : o.updatedAt,
    version: o.version,
    advanceReceived: 0,
    holdNote: null,
    closeReason: o.closeReason,
    productionRequests,
    deliveries: [],
    invoices: [],
    payments: [],
    amendments: [],
    activity: o.activity,
  });
}

/** Loops every page: the real list is expected to stay small, and group filters below need
 * the full set (the backend only filters by one exact status, not by group). */
async function fetchAll(params: Omit<SalesOrderListParams, "status" | "sort" | "page" | "delayed" | "project">) {
  const rows: ServerOrder[] = [];
  let url: string | null = `${BASE}?${new URLSearchParams({
    q: params.q,
    sp: params.sp,
    from: params.dateBy === "order" ? params.from : "",
    to: params.dateBy === "order" ? params.to : "",
    cur: params.cur,
  })}`;
  while (url) {
    const page: { results: ServerOrder[]; next: string | null } = await http(url);
    rows.push(...page.results.map((r) => ({ ...r, lines: [] }) as ServerOrder));
    url = page.next;
  }
  return rows;
}

export async function listSalesOrders(params: SalesOrderListParams) {
  const today = dubaiToday();
  const all = await fetchAll(params);
  const group = (status: string) =>
    (Object.keys(orderStatusGroups) as OrderStatusGroup[]).find((g) =>
      (orderStatusGroups[g] as readonly string[]).includes(status),
    );
  const search = params.q.trim().toLowerCase();
  const project = params.project.trim().toLowerCase();
  const filtered = all.filter(
    (o) =>
      (!project || o.projectName.toLowerCase().includes(project)) &&
      (!search || [o.number, o.customerName, o.lpoNumber, o.projectName].some((v) => v.toLowerCase().includes(search))),
  );
  const status_counts: Record<string, number> = { all: filtered.length };
  for (const o of filtered) {
    const g = group(o.status);
    if (g) status_counts[g] = (status_counts[g] ?? 0) + 1;
  }
  const rows = filtered
    .filter((o) => params.status === "all" || group(o.status) === params.status)
    .map((o) => {
      const delayed = isDelayed({ status: o.status as SalesOrder["status"], deliveryDate: o.deliveryDate, lines: o.lines as [] }, today);
      return { ...o, delayed, daysLate: delayed ? daysBetween(o.deliveryDate, today) : 0, progressLabel: "", dispatchedPct: 0 };
    });
  const desc = params.sort.startsWith("-");
  const field = params.sort.replace(/^-/, "") as "grandTotal" | "customer" | "deliveryDate" | "number" | "orderDate";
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
  const pageSize = 20;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(Math.max(1, params.page), pages);
  return salesOrderListSchema.parse({
    count: rows.length,
    next: page < pages ? "x" : null,
    previous: page > 1 ? "x" : null,
    results: rows.slice((page - 1) * pageSize, page * pageSize),
    status_counts,
  });
}

export async function getSalesOrderSummary() {
  const today = dubaiToday();
  const all = await fetchAll({ q: "", sp: "", dateBy: "order", from: "", to: "", cur: "" });
  const open = all.filter((o) => openOrderStatuses.includes(o.status as SalesOrder["status"]));
  return salesOrderSummarySchema.parse({
    openValue: open.reduce((sum, o) => sum + toAedMinor(o.grandTotal, o.exchangeRate), 0),
    openCount: open.length,
    dispatchThisWeek: open.filter((o) => {
      const days = daysBetween(today, o.deliveryDate);
      return days >= 0 && days <= DISPATCH_WINDOW_DAYS;
    }).length,
    delayed: all.filter((o) => isDelayed({ status: o.status, deliveryDate: o.deliveryDate } as SalesOrder, today)).length,
    onHoldCredit: 0,
    onHoldAdvance: 0,
  });
}

export const getSalesOrder = async (id: string) => load(await http<ServerOrder>(one(id)));

export async function findOrdersByLpo(customerId: string, lpoNumber: string, excludeId?: string) {
  const lpo = lpoNumber.trim().toLowerCase();
  if (!lpo) return [];
  const all = await fetchAll({ q: "", sp: "", dateBy: "order", from: "", to: "", cur: "" });
  return all
    .filter((o) => o.customerId === customerId && o.id !== excludeId && o.lpoNumber.trim().toLowerCase() === lpo)
    .map((o) => ({ id: o.id, number: o.number, status: o.status as SalesOrder["status"] }));
}

function toBody(form: SalesOrderForm) {
  return {
    customerId: form.customerId,
    contactId: form.contactId,
    quotationId: form.quotationId ? Number(form.quotationId) : null,
    projectName: form.projectName,
    siteAddress: form.siteAddress,
    lpoNumber: form.lpoNumber,
    lpoDate: form.lpoDate || null,
    salespersonId: form.salespersonId,
    orderDate: form.orderDate,
    deliveryDate: form.deliveryDate,
    currency: form.currency,
    exchangeRate: form.exchangeRate,
    paymentTerms: form.paymentTerms,
    notes: form.notes,
    lines: form.lines.map((line) => ({
      itemId: line.itemId,
      description: line.description,
      uom: line.uom,
      uomId: line.uomId ?? null,
      qty: line.qty,
      unitPrice: line.unitPrice,
      discountPct: line.discountPct,
      vatPct: line.vatPct,
      unitCost: line.unitCost,
    })),
  };
}

export async function saveSalesOrder(input: {
  id?: string;
  version?: number;
  form: SalesOrderForm;
  confirm: boolean;
  user: SessionUser;
}) {
  if (input.id) {
    throw new ApiError(400, "Editing a saved order isn't available yet. Cancel it and create a new one instead.", "not_implemented");
  }
  const created = adapt(await http<ServerOrder>(BASE, { method: "POST", body: toBody(input.form) }));
  if (!input.confirm) return created;
  return load(await http<ServerOrder>(one(created.id, "confirm/"), { method: "POST", body: { version: created.version } }));
}

export async function salesOrderAction(id: string, input: { action: ServerSalesOrderAction; user: SessionUser; note?: string }) {
  const order = await http<ServerOrder>(one(id));
  switch (input.action) {
    case "confirm":
      return load(await http<ServerOrder>(one(id, "confirm/"), { method: "POST", body: { version: order.version } }));
    case "cancel":
      return load(
        await http<ServerOrder>(one(id, "cancel/"), {
          method: "POST",
          body: { version: order.version, reason: input.note ?? "" },
        }),
      );
    default:
      throw new ApiError(400, "That action isn't available yet.", "not_implemented");
  }
}

export async function amendSalesOrder(_input: {
  id: string;
  version: number;
  form: SalesOrderForm;
  reason: string;
  user: SessionUser;
}): Promise<SalesOrder> {
  throw new ApiError(400, "Amending a confirmed order isn't available yet.", "not_implemented");
}

export const getAvailability = async (itemIds: string[]): Promise<Record<string, number | null>> => {
  const ids = [...new Set(itemIds)].filter(Boolean);
  if (!ids.length) return {};
  const rows = await http<Record<string, { available: number; uom: string }>>(`${BASE}availability/`, {
    query: { items: ids.join(",") },
  });
  return Object.fromEntries(ids.map((id) => [id, rows[id]?.available ?? null]));
};
