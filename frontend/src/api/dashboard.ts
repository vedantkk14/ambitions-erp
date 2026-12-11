/**
 * Main Dashboard + header pop-ups, built from the real module APIs.
 *
 * There is no dedicated dashboard endpoint: each card aggregates the module endpoints that
 * already exist (production, sales orders, quotations, enquiries, purchase orders). Every
 * source is fetched independently, so a user without access to one module still sees the rest.
 * There is no accounting backend yet, so money cards show order intake against purchases
 * committed, never "cash" or "revenue".
 */
import { http, type Paginated } from "./http";
import { getQuotationSummary } from "./quotationsApi";
import { getEnquiryDashboard } from "./enquiries";
import { itemApi } from "./items";
import { masterApi } from "./masters";
import { workOrderApi } from "../features/production/api/workOrders";
import { requestApi } from "../features/production/api/requests";
import { dashboardApi } from "../features/production/api/dashboard";
import { openOrderStatuses, type SalesOrderStatus } from "../types/salesOrder";
import { DISPATCH_WINDOW_DAYS } from "../lib/salesOrderRules";
import { daysBetween, dubaiToday, timelineNow } from "../lib/formatters";
import { toAedMinor } from "../lib/salesMath";
import type { ProdRequest, ProdWorkOrder } from "../features/production/types";
import type {
  CashFlow,
  DashboardSummary,
  Funnel,
  Kpi,
  NewProductionRequest,
  Notification,
  OperationEvent,
  Payment,
  ProductionOrder,
  YearPerformance,
} from "../types";

/* ---------------- sources ---------------- */

interface SalesOrderRow {
  id: string;
  number: string;
  status: SalesOrderStatus;
  customerName: string;
  projectName: string;
  orderDate: string;
  deliveryDate: string;
  grandTotal: number;
  exchangeRate: number;
}
interface PurchaseOrderRow {
  id: string;
  number: string;
  supplier: string;
  status: string;
  total_aed: number;
  overdue: boolean;
  created_at: string;
}
interface PoOverview {
  pending_approval: number;
  awaiting_delivery: number;
  overdue: number;
  open_value_aed: number;
}

/** Short-lived cache so the cards and pop-ups opened together share one round-trip per source. */
const TTL_MS = 30_000;
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Promise<T>;
  const value = load();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  return value;
}
export const clearDashboardCache = () => cache.clear();

async function allPages<T>(path: string, query: Record<string, string | number> = {}): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; page <= 25; page += 1) {
    const data = await http<Paginated<T>>(path, { query: { ...query, page, page_size: 200 } });
    rows.push(...data.results);
    if (!data.next) break;
  }
  return rows;
}

const sources = {
  workOrders: () =>
    cached("wo", async () => (await workOrderApi.list({ page_size: 200, ordering: "-created_at" })).results),
  requests: () => cached("prq", async () => (await requestApi.list({ page_size: 200 })).results),
  items: () => cached("items", () => itemApi.list()),
  uoms: () => cached("uoms", () => masterApi.list("uoms")),
  salesOrders: () => cached("so", () => allPages<SalesOrderRow>("/api/v1/sales/sales-orders/")),
  purchaseOrders: () => cached("po", () => allPages<PurchaseOrderRow>("/api/v1/purchase/purchase-orders/")),
  poOverview: () => cached("po-overview", () => http<PoOverview>("/api/v1/purchase/purchase-orders/overview/")),
  quoteSummary: () => cached("quotes", () => getQuotationSummary()),
  enquiries: () => cached("enquiries", () => getEnquiryDashboard()),
  production: (from: string, to: string) =>
    cached(`prod:${from}:${to}`, () => dashboardApi.get({ date_from: from, date_to: to })),
};

/** Resolves to `undefined` instead of throwing, so one forbidden module doesn't blank a card. */
const optional = <T>(p: Promise<T>): Promise<T | undefined> => p.catch(() => undefined);

/* ---------------- helpers ---------------- */

const today = () => dubaiToday();
const dubaiDate = (iso: string) => dubaiToday(new Date(iso));
const shiftDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const dubaiTime = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Dubai" }).format(
    new Date(iso),
  );
const num = (value: string | number | null | undefined) => Number(value ?? 0) || 0;
const aed = (minor: number) => minor / 100;
const qtyFormat = new Intl.NumberFormat("en-AE", { maximumFractionDigits: 2 });
const compactFormat = new Intl.NumberFormat("en-AE", { notation: "compact", maximumFractionDigits: 1 });
const moneyText = (major: number) => `AED ${compactFormat.format(major)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const BOOKED_EXCLUDED: SalesOrderStatus[] = ["draft", "cancelled"];
const isBooked = (o: SalesOrderRow) => !BOOKED_EXCLUDED.includes(o.status);
const isOpenOrder = (o: SalesOrderRow) => openOrderStatuses.includes(o.status);
const SHIPPED: SalesOrderStatus[] = ["dispatched", "partially_invoiced", "invoiced", "closed", "closed_short"];
const orderValue = (o: SalesOrderRow) => aed(toAedMinor(o.grandTotal, o.exchangeRate));
const PO_COMMITTED_EXCLUDED = ["DRAFT", "CANCELLED", "PENDING_APPROVAL"];
const isCommittedPo = (p: PurchaseOrderRow) => !PO_COMMITTED_EXCLUDED.includes(p.status);

const WO_DONE = ["COMPLETED", "CLOSED"];
const woDue = (wo: ProdWorkOrder, request?: ProdRequest) =>
  wo.planned_end ? dubaiDate(wo.planned_end) : (request?.required_by ?? "");
const isDelayed = (wo: ProdWorkOrder, request?: ProdRequest) => {
  if (WO_DONE.includes(wo.status) || wo.status === "CANCELLED") return false;
  if (wo.at_risk) return true;
  const due = woDue(wo, request);
  return !!due && due < today();
};

/* ---------------- production orders ---------------- */

const woStatus = (wo: ProdWorkOrder, request?: ProdRequest): ProductionOrder["status"] => {
  if (isDelayed(wo, request)) return "Delayed";
  if (wo.status === "IN_PROGRESS") return "In production";
  if (wo.status === "ON_HOLD") return "On hold";
  if (WO_DONE.includes(wo.status)) return "Completed";
  return "Planned";
};

export async function loadProductionOrders(): Promise<ProductionOrder[]> {
  const [workOrders, requests, items, uoms, salesOrders] = await Promise.all([
    sources.workOrders(),
    optional(sources.requests()),
    optional(sources.items()),
    optional(sources.uoms()),
    optional(sources.salesOrders()),
  ]);
  const requestById = new Map((requests ?? []).map((r) => [r.id, r]));
  const itemById = new Map((items ?? []).map((i) => [i.id, i]));
  const uomById = new Map((uoms ?? []).map((u) => [u.id, u.code]));
  const orderById = new Map((salesOrders ?? []).map((o) => [String(o.id), o]));
  return workOrders
    .filter((wo) => wo.status !== "CANCELLED")
    .map((wo) => {
      const request = requestById.get(wo.production_request);
      const so = request?.source_type === "SO" ? orderById.get(String(request.source_id)) : undefined;
      const client =
        request?.source_type === "SO" ? (so?.customerName ?? `Customer order #${request.source_id}`) : "Make to stock";
      const item = itemById.get(wo.item);
      return {
        id: wo.number,
        workOrderId: wo.id,
        client,
        initials:
          request?.source_type === "SO"
            ? client.split(/\s+/).filter(Boolean).map((s) => s[0]).slice(0, 2).join("").toUpperCase() || "SO"
            : "MTS",
        product: item ? `${item.code} · ${item.name}` : `Item #${wo.item}`,
        quantity: `${qtyFormat.format(num(wo.qty))} ${uomById.get(wo.uom) ?? ""}`.trim(),
        due: woDue(wo, request),
        status: woStatus(wo, request),
        reasons: wo.at_risk_reasons ?? [],
        source: so ? `${so.number}` : request ? request.number : "",
        sourceHref: so ? `crm/orders/${so.id}` : request ? `production/requests/${request.id}` : "",
      };
    });
}

/* ---------------- greeting + KPIs ---------------- */

function kpi(partial: Omit<Kpi, "points"> & { points?: number[] }): Kpi {
  return { ...partial, points: (partial.points ?? []).map((value) => ({ value })) };
}
const unavailable = (base: Pick<Kpi, "id" | "label" | "module" | "route" | "variant">, what: string): Kpi =>
  kpi({ ...base, value: "—", caption: "Not available", description: `You don't have access to ${what}, or it couldn't be loaded.`, trend: "neutral" });

export async function loadSummary(): Promise<DashboardSummary> {
  const t = today();
  const from14 = shiftDays(t, -13);
  const from30 = shiftDays(t, -29);
  const [orders, workOrders, salesOrders, quotes, prod14, prod30] = await Promise.all([
    optional(loadProductionOrders()),
    optional(sources.workOrders()),
    optional(sources.salesOrders()),
    optional(sources.quoteSummary()),
    optional(sources.production(from14, t)),
    optional(sources.production(from30, t)),
  ]);

  const active = (orders ?? []).filter((o) => o.status !== "Completed");
  const floor = active.filter((o) => o.status === "In production").length;
  const behind = active.filter((o) => o.status === "Delayed").length;
  const onTrack = active.length - behind;
  const openSales = (salesOrders ?? []).filter((o) => isOpenOrder(o) && !SHIPPED.includes(o.status));
  const dispatches = openSales.filter((o) => {
    const days = daysBetween(t, o.deliveryDate);
    return days >= 0 && days <= DISPATCH_WINDOW_DAYS;
  }).length;
  const quotations = quotes?.pendingApproval ?? 0;

  const parts: string[] = [];
  if (orders) {
    parts.push(
      active.length
        ? `${plural(floor, "work order")} ${floor === 1 ? "is" : "are"} running on the floor; ${onTrack} on track and ${behind} behind.`
        : "No open work orders right now.",
    );
  }
  if (salesOrders) parts.push(`${plural(dispatches, "customer order")} due for delivery in the next ${DISPATCH_WINDOW_DAYS} days.`);
  if (quotes) parts.push(`${plural(quotations, "quotation")} waiting for approval.`);

  // Today's timeline: work orders planned to start or finish today (Dubai time).
  const events: OperationEvent[] = [];
  for (const wo of workOrders ?? []) {
    if (wo.status === "CANCELLED") continue;
    const row = orders?.find((o) => o.workOrderId === wo.id);
    for (const [at, kind] of [
      [wo.planned_start, "start"],
      [wo.planned_end, "end"],
    ] as const) {
      if (!at || dubaiDate(at) !== t) continue;
      events.push({
        id: `${wo.id}-${kind}`,
        time: dubaiTime(at),
        position: timelineNow(new Date(at)),
        title: `${wo.number} ${kind === "start" ? "starts" : "due to finish"}`,
        detail: row ? `${row.product} · ${row.quantity}` : wo.status,
        color: row?.status === "Delayed" ? "orange" : kind === "start" ? "blue" : "green",
      });
    }
  }
  events.sort((a, b) => a.position - b.position);

  const kpis: Kpi[] = [];

  // Orders booked this month (sales order intake: no invoicing backend exists yet).
  const ordersBase = { id: "revenue", label: "Orders booked this month", module: "Customer orders", route: "crm/orders", variant: "dark" } as const;
  if (salesOrders) {
    const month = t.slice(0, 7);
    const prevMonthDate = new Date(`${month}-01T00:00:00Z`);
    prevMonthDate.setUTCMonth(prevMonthDate.getUTCMonth() - 1);
    const prevMonth = prevMonthDate.toISOString().slice(0, 7);
    const dayOfMonth = t.slice(8, 10);
    const booked = salesOrders.filter(isBooked);
    const thisMonth = booked.filter((o) => o.orderDate.startsWith(month));
    const lastMonthSoFar = booked.filter((o) => o.orderDate.startsWith(prevMonth) && o.orderDate.slice(8, 10) <= dayOfMonth);
    const value = thisMonth.reduce((s, o) => s + orderValue(o), 0);
    const previous = lastMonthSoFar.reduce((s, o) => s + orderValue(o), 0);
    let running = 0;
    const points = Array.from({ length: Number(dayOfMonth) }, (_, i) => {
      const day = `${month}-${String(i + 1).padStart(2, "0")}`;
      running += thisMonth.filter((o) => o.orderDate === day).reduce((s, o) => s + orderValue(o), 0);
      return running;
    });
    kpis.push(
      kpi({
        ...ordersBase,
        value: moneyText(value),
        caption: `${plural(thisMonth.length, "order")} · ${moneyText(previous)} same time last month`,
        description:
          "Value of customer orders confirmed this month (order date, converted to AED; drafts and cancellations excluded). Invoicing isn't built yet, so this is order intake, not revenue.",
        trend: value >= previous ? "positive" : "warning",
        points,
      }),
    );
  } else kpis.push(unavailable(ordersBase, "customer orders"));

  // Units produced, last 14 days.
  const unitsBase = { id: "panels", label: "Good units produced", module: "Production dashboard", route: "production/dashboard", variant: "blue" } as const;
  if (prod14) {
    const daily = new Map(prod14.output_per_day.map((d) => [d.date, num(d.good_base)]));
    kpis.push(
      kpi({
        ...unitsBase,
        value: compactFormat.format(num(prod14.good_base)),
        caption: `${num(prod14.rejection_pct)}% rejected · ${num(prod14.scrap_pct)}% scrap`,
        description: `Good output booked on job cards over the last 14 days, in base units, against ${compactFormat.format(num(prod14.planned_base))} planned for the period.`,
        trend: "neutral",
        points: Array.from({ length: 14 }, (_, i) => daily.get(shiftDays(from14, i)) ?? 0),
      }),
    );
  } else kpis.push(unavailable(unitsBase, "production output"));

  // Open order book.
  const bookBase = { id: "orders", label: "Open order book", module: "Customer orders", route: "crm/orders", variant: "default" } as const;
  if (salesOrders) {
    const open = salesOrders.filter(isOpenOrder).sort((a, b) => a.orderDate.localeCompare(b.orderDate));
    let running = 0;
    kpis.push(
      kpi({
        ...bookBase,
        value: moneyText(open.reduce((s, o) => s + orderValue(o), 0)),
        caption: `${plural(open.length, "open order")} · ${dispatches} due this week`,
        description: "Confirmed customer orders that are not yet closed or cancelled, in AED. Opens the customer orders list.",
        trend: "positive",
        points: open.slice(-20).map((o) => (running += orderValue(o))),
      }),
    );
  } else kpis.push(unavailable(bookBase, "customer orders"));

  // On-time production (completed work orders, last 30 days).
  const onTimeBase = { id: "delivery", label: "On-time production", module: "Work orders", route: "production/work-orders", variant: "default" } as const;
  if (prod30) {
    const pct = num(prod30.on_time_pct);
    const done = (workOrders ?? [])
      .filter((wo) => WO_DONE.includes(wo.status) && wo.actual_end && wo.planned_end)
      .sort((a, b) => (a.actual_end ?? "").localeCompare(b.actual_end ?? ""));
    let onTimeCount = 0;
    const points = done.slice(-20).map((wo, i) => {
      if ((wo.actual_end ?? "") <= (wo.planned_end ?? "")) onTimeCount += 1;
      return Math.round((onTimeCount / (i + 1)) * 100);
    });
    kpis.push(
      kpi({
        ...onTimeBase,
        value: `${Math.round(pct)}%`,
        caption: behind ? `${plural(behind, "work order")} behind schedule` : "Nothing behind schedule",
        description: "Share of work orders completed in the last 30 days that finished by their planned end. Opens the work orders list.",
        trend: behind ? "warning" : "positive",
        points,
      }),
    );
  } else kpis.push(unavailable(onTimeBase, "production"));

  return {
    user: "",
    floor,
    onTrack,
    behind,
    dispatches,
    quotations,
    summary: parts.join(" ") || "Nothing to report yet.",
    kpis,
    events,
  };
}

/* ---------------- order intake vs purchases (14 days) ---------------- */

export async function loadCashFlow(): Promise<CashFlow> {
  const t = today();
  const from = shiftDays(t, -13);
  const [salesOrders, purchaseOrders] = await Promise.all([optional(sources.salesOrders()), optional(sources.purchaseOrders())]);
  if (!salesOrders && !purchaseOrders) throw new Error("No access to orders or purchases.");
  const series = Array.from({ length: 14 }, (_, i) => {
    const date = shiftDays(from, i);
    return {
      date,
      incoming: (salesOrders ?? []).filter((o) => isBooked(o) && o.orderDate === date).reduce((s, o) => s + orderValue(o), 0),
      outgoing: -(purchaseOrders ?? [])
        .filter((p) => isCommittedPo(p) && dubaiDate(p.created_at) === date)
        .reduce((s, p) => s + aed(p.total_aed), 0),
    };
  });
  return {
    balance: series.reduce((s, d) => s + d.incoming, 0),
    change: -series.reduce((s, d) => s + d.outgoing, 0),
    series,
  };
}

/** Latest customer orders (in) and purchase orders (out), newest first. */
export async function loadPayments(): Promise<Payment[]> {
  const [salesOrders, purchaseOrders] = await Promise.all([optional(sources.salesOrders()), optional(sources.purchaseOrders())]);
  if (!salesOrders && !purchaseOrders) throw new Error("No access to orders or purchases.");
  const rows: Payment[] = [
    ...(salesOrders ?? []).filter(isBooked).map((o) => ({
      id: `so-${o.id}`,
      name: o.customerName,
      reference: `${o.number}${o.projectName ? ` · ${o.projectName}` : ""}`,
      amount: orderValue(o),
      direction: "in" as const,
      date: o.orderDate,
      status: o.status.replace(/_/g, " "),
      href: `crm/orders/${o.id}`,
    })),
    ...(purchaseOrders ?? []).filter(isCommittedPo).map((p) => ({
      id: `po-${p.id}`,
      name: p.supplier,
      reference: p.number,
      amount: aed(p.total_aed),
      direction: "out" as const,
      date: dubaiDate(p.created_at),
      status: p.status.replace(/_/g, " ").toLowerCase(),
      href: `procurement/purchase-orders/${encodeURIComponent(p.number)}`,
    })),
  ];
  return rows.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20);
}

/* ---------------- year at a glance ---------------- */

export async function loadYearPerformance(): Promise<YearPerformance> {
  const t = today();
  const year = t.slice(0, 4);
  const [salesOrders, purchaseOrders, prod, workOrders] = await Promise.all([
    optional(sources.salesOrders()),
    optional(sources.purchaseOrders()),
    optional(sources.production(`${year}-01-01`, t)),
    optional(sources.workOrders()),
  ]);
  if (!salesOrders && !purchaseOrders && !prod) throw new Error("No data available.");
  const booked = (salesOrders ?? []).filter(isBooked);
  const series = monthNames.map((month, i) => {
    const key = `${year}-${String(i + 1).padStart(2, "0")}`;
    return {
      month,
      revenue: booked.filter((o) => o.orderDate.startsWith(key)).reduce((s, o) => s + orderValue(o), 0),
      cost: (purchaseOrders ?? [])
        .filter((p) => isCommittedPo(p) && dubaiDate(p.created_at).startsWith(key))
        .reduce((s, p) => s + aed(p.total_aed), 0),
      units: (prod?.output_per_day ?? []).filter((d) => d.date.startsWith(key)).reduce((s, d) => s + num(d.good_base), 0),
      target: (workOrders ?? [])
        .filter((wo) => wo.status !== "CANCELLED" && wo.status !== "DRAFT" && wo.planned_end && dubaiDate(wo.planned_end).startsWith(key))
        .reduce((s, wo) => s + num(wo.qty_base), 0),
    };
  });
  const revenue = series.reduce((s, m) => s + m.revenue, 0);
  const lastYear = String(Number(year) - 1);
  const sameDayLastYear = `${lastYear}${t.slice(4)}`;
  const previous = booked
    .filter((o) => o.orderDate.startsWith(lastYear) && o.orderDate <= sameDayLastYear)
    .reduce((s, o) => s + orderValue(o), 0);
  const growth = previous > 0 ? `${revenue >= previous ? "+" : ""}${Math.round(((revenue - previous) / previous) * 100)}%` : "No prior year";
  return { year, revenue, growth, units: series.reduce((s, m) => s + m.units, 0), series };
}

/* ---------------- sales funnel ---------------- */

export async function loadSalesFunnel(): Promise<Funnel> {
  const [enquiries, quotes, salesOrders] = await Promise.all([
    optional(sources.enquiries()),
    optional(sources.quoteSummary()),
    optional(sources.salesOrders()),
  ]);
  if (!enquiries && !quotes && !salesOrders) throw new Error("No access to sales.");
  const open = (salesOrders ?? []).filter(isOpenOrder);
  const stages = [
    enquiries && { stage: "Open enquiries", unit: "enquiry", count: enquiries.kpis.open, value: aed(enquiries.kpis.pipelineValue), color: "#9dbab0", route: "crm/client-enquiries" },
    quotes && { stage: "Open quotations", unit: "quotation", count: quotes.openCount, value: aed(quotes.openValue), color: "#56748e", route: "crm/quotations" },
    salesOrders && { stage: "Open customer orders", unit: "order", count: open.length, value: open.reduce((s, o) => s + orderValue(o), 0), color: "#35875a", route: "crm/orders" },
  ].filter((s): s is NonNullable<typeof s> => !!s);
  const max = Math.max(1, ...stages.map((s) => s.count));
  return {
    stages: stages.map((s) => ({ ...s, percent: s.count ? Math.max(4, Math.round((s.count / max) * 100)) : 0 })),
    winRate: enquiries?.kpis.winRate ?? null,
    won: enquiries?.kpis.wonCount ?? 0,
    decided: enquiries?.kpis.decidedCount ?? 0,
    windowDays: enquiries?.kpis.windowDays ?? 0,
  };
}

/* ---------------- notifications ---------------- */

export async function loadNotifications(): Promise<Notification[]> {
  const t = today();
  const [orders, enquiries, quotes, salesOrders, poOverview, requests] = await Promise.all([
    optional(loadProductionOrders()),
    optional(sources.enquiries()),
    optional(sources.quoteSummary()),
    optional(sources.salesOrders()),
    optional(sources.poOverview()),
    optional(sources.requests()),
  ]);
  const out: Notification[] = [];
  for (const o of (orders ?? []).filter((x) => x.status === "Delayed")) {
    out.push({
      id: `wo-${o.workOrderId}-${o.due}`,
      title: `${o.id} is behind schedule`,
      detail: `${o.product} · ${o.quantity}${o.reasons.length ? ` · ${o.reasons.join(", ").replace(/_/g, " ").toLowerCase()}` : ""}`,
      time: o.due ? `Due ${o.due}` : "No due date",
      type: "warning",
      href: `production/work-orders/${o.workOrderId}`,
    });
  }
  const late = (salesOrders ?? []).filter((o) => isOpenOrder(o) && !SHIPPED.includes(o.status) && o.deliveryDate < t);
  if (late.length)
    out.push({
      id: `so-late-${late.map((o) => o.id).join(".")}`,
      title: `${plural(late.length, "customer order")} past delivery date`,
      detail: late.slice(0, 3).map((o) => `${o.number} · ${o.customerName}`).join("; "),
      time: "Today",
      type: "warning",
      href: "crm/orders",
    });
  if (enquiries?.kpis.overdue)
    out.push({
      id: `enq-overdue-${t}-${enquiries.kpis.overdue}`,
      title: `${plural(enquiries.kpis.overdue, "enquiry follow-up")} overdue`,
      detail: `${enquiries.kpis.dueToday} more due today · ${enquiries.kpis.noFollowUp} open enquiries have no follow-up date`,
      time: "Today",
      type: "warning",
      href: "crm/enquiries",
    });
  if (quotes?.pendingApproval)
    out.push({
      id: `quote-approval-${t}-${quotes.pendingApproval}`,
      title: `${plural(quotes.pendingApproval, "quotation")} waiting for approval`,
      detail: "Approve or return them from the quotations list.",
      time: "Today",
      type: "info",
      href: "crm/quotations",
    });
  if (quotes?.expiringSoon)
    out.push({
      id: `quote-expiring-${t}-${quotes.expiringSoon}`,
      title: `${plural(quotes.expiringSoon, "quotation")} expiring soon`,
      detail: "Follow up with the customer or extend the validity.",
      time: "This week",
      type: "warning",
      href: "crm/quotations",
    });
  if (poOverview?.pending_approval)
    out.push({
      id: `po-approval-${t}-${poOverview.pending_approval}`,
      title: `${plural(poOverview.pending_approval, "purchase order")} waiting for approval`,
      detail: "Purchase orders can't be sent to suppliers until they're approved.",
      time: "Today",
      type: "info",
      href: "procurement/purchase-orders",
    });
  if (poOverview?.overdue)
    out.push({
      id: `po-overdue-${t}-${poOverview.overdue}`,
      title: `${plural(poOverview.overdue, "purchase order")} overdue for delivery`,
      detail: `${poOverview.awaiting_delivery} purchase orders are awaiting delivery in total.`,
      time: "Today",
      type: "warning",
      href: "procurement/purchase-orders",
    });
  const engineering = (requests ?? []).filter((r) => r.needs_engineering && r.status !== "CANCELLED" && r.status !== "COMPLETED");
  if (engineering.length)
    out.push({
      id: `prq-eng-${engineering.map((r) => r.id).join(".")}`,
      title: `${plural(engineering.length, "production request")} need engineering`,
      detail: `${engineering.slice(0, 3).map((r) => r.number).join(", ")} can't be planned until a BOM and routing are set.`,
      time: "Today",
      type: "info",
      href: "production/requests",
    });
  return out;
}

/* ---------------- quick create: MTS production request ---------------- */

export async function createProductionRequest(input: NewProductionRequest) {
  const created = await requestApi.create(
    { item: input.item, qty: input.qty, uom: input.uom, required_by: input.requiredBy, priority: input.priority, notes: input.notes },
    crypto.randomUUID(),
  );
  clearDashboardCache();
  return created;
}

export const loadItemOptions = async () => {
  const [items, uoms] = await Promise.all([sources.items(), optional(sources.uoms())]);
  const uomById = new Map((uoms ?? []).map((u) => [u.id, u.code]));
  return items
    .filter((i) => i.is_active)
    .map((i) => ({ id: i.id, label: `${i.code} · ${i.name}`, uom: i.base_uom, uomCode: uomById.get(i.base_uom) ?? "" }));
};
