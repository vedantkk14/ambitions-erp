/**
 * Procurement API: suppliers, item–supplier mappings, items and the dashboard live on the backend
 * (`/api/v1/purchase/…`). Mappers keep the camelCase shapes the pages were built on.
 */
import { apiRequest, ApiError as HttpError } from "../../../shared/auth/api";
import { tokenStore } from "../../../shared/auth/tokenStore";
import { ApiError, type ListParams } from "./http";
import { USERS } from "./seed";
import type {
  Bank, Item, Mapping, MappingPayload, Me, Paginated, Permission, ProcurementDashboard, Role,
  Supplier, SupplierPayload, SupplierStatus,
} from "../types";

export { ApiError, isConflict, devFlags, type ListParams } from "./http";

/* ---------- /me ---------- */
function me(): Me {
  const user = tokenStore.user();
  return { id: user ? String(user.id) : "", name: user?.full_name ?? "",
    role: user?.roles[0] ?? "", permissions: user?.permissions ?? [] };
}
const can = (p: Permission) => me().permissions.includes(p);
/** Permission check for other mock APIs (inventory) — mirrors server-side gating. */
export const serverCan = can;
export const serverUserName = () => me().name;

export const meApi = {
  get: async () => me(),
  /** Dev-only role switcher. */
  setRole: async (role: Role) => {
    void role; // The authenticated identity cannot be replaced by a development role.
    return me();
  },
  users: async () => Object.values(USERS),
};

/* ---------- transport ---------- */
const BASE = "/api/v1/purchase/";
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
// Backend status codes ↔ the labels the screens use.
const STATUS_IN: Record<string, SupplierStatus> = { ACTIVE: "Active", ON_HOLD: "On hold", BLACKLISTED: "Blacklisted" };
const STATUS_OUT: Record<string, string> = { Active: "ACTIVE", "On hold": "ON_HOLD", Blacklisted: "BLACKLISTED" };

function fieldErrors(details: unknown): Record<string, string> | undefined {
  const d = details as { fields?: Record<string, string> } & Record<string, unknown> | undefined;
  if (!d || Array.isArray(d)) return undefined;
  const raw = d.fields ?? Object.fromEntries(Object.entries(d).map(([k, v]) => {
    const first = Array.isArray(v) ? v[0] : v;
    return [k, typeof first === "string" ? first : "errors.validation"];
  }));
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [camel(k), String(v)]));
}

async function call<T>(path: string, body?: unknown, method?: string): Promise<T> {
  try {
    return await apiRequest<T>(`${BASE}${path}`, body, method);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    const conflict = e.status === 409 && e.code === "version_conflict";
    const status = e.status === 409 && !conflict ? 400 : e.status;
    throw new ApiError(status, conflict ? "errors.conflict" : e.message, fieldErrors(e.details));
  }
}

function query(params: ListParams) {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "" || value === false) continue;
    const name = snake(key);
    q.set(name, name.endsWith("status") && typeof value === "string" ? STATUS_OUT[value] ?? value : String(value));
  }
  const text = q.toString();
  return text ? `?${text}` : "";
}

type Raw = Record<string, any>;
const page = <R, T>(p: Paginated<R>, map: (r: R) => T): Paginated<T> => ({ ...p, results: p.results.map(map) });

/* ---------- Items ---------- */
const toItem = (r: Raw): Item => ({
  id: r.id, code: r.code, name: r.name, spec: r.spec, category: r.category, baseUom: r.base_uom,
  onHand: r.on_hand, available: r.available, onOrder: r.on_order, minStock: r.min_stock,
});
export const itemsApi = {
  list: async (params: ListParams = {}): Promise<Paginated<Item>> =>
    page(await call<Paginated<Raw>>(`catalog-items/${query({ page_size: 20, ...params })}`), toItem),
  get: async (id: string): Promise<Item> => toItem(await call<Raw>(`catalog-items/${encodeURIComponent(id)}/`)),
};

export const configApi = {
  /** 1 unit of each currency in AED. */
  fx: async (): Promise<Record<string, number>> =>
    Object.fromEntries((await lookups()).currencies.map((c) => [c.code, c.rate_to_aed])),
};
export interface Lookups { currencies: { code: string; rate_to_aed: number }[]; uoms: string[]; categories: string[] }
export const lookups = () => call<Lookups>("lookups/");

/* ---------- Suppliers ---------- */
const toSupplier = (r: Raw): Supplier => ({
  id: r.id, code: r.code, name: r.name, type: r.type, categories: r.categories, country: r.country, city: r.city,
  address: r.address, trn: r.trn, tradeLicenceNo: r.trade_licence_no, tradeLicenceExpiry: r.trade_licence_expiry ?? "",
  currency: r.currency, paymentTerms: r.payment_terms, leadTimeDays: r.lead_time_days, status: STATUS_IN[r.status],
  statusReason: r.status_reason, contacts: r.contacts,
  documents: r.documents.map((d: Raw) => ({ id: d.id, type: d.type, number: d.number, expiry: d.expiry, fileName: d.file_name ?? "" })),
  bank: r.bank ? { bankName: r.bank.bank_name, accountName: r.bank.account_name, iban: r.bank.iban, swift: r.bank.swift } : undefined,
  bankHidden: r.bank_hidden, version: r.version, createdAt: r.created_at, createdBy: r.created_by, updatedAt: r.updated_at,
  performance: {
    onTimePct: r.performance.on_time_pct, rejectionPct: r.performance.rejection_pct, avgLeadDays: r.performance.avg_lead_days,
    poHistory: r.performance.po_history.map((p: Raw) => ({ code: p.code, date: p.date, valueMinor: p.value, currency: p.currency, status: p.status })),
  },
  activity: r.activity, attachments: [], docAlert: r.doc_alert,
});
const fromBank = (b: Bank) => ({ bank_name: b.bankName, account_name: b.accountName, iban: b.iban, swift: b.swift });
const fromSupplier = (p: SupplierPayload) => ({
  name: p.name, type: p.type, categories: p.categories, country: p.country, city: p.city, address: p.address, trn: p.trn,
  trade_licence_no: p.tradeLicenceNo, trade_licence_expiry: p.tradeLicenceExpiry || null, currency: p.currency,
  payment_terms: p.paymentTerms, lead_time_days: p.leadTimeDays, status: STATUS_OUT[p.status], status_reason: p.statusReason,
  contacts: p.contacts, documents: p.documents.map((d) => ({ id: d.id, type: d.type, number: d.number, expiry: d.expiry, file_name: d.fileName })),
  ...(p.bank ? { bank: fromBank(p.bank) } : {}), ...(p.version !== undefined ? { version: p.version } : {}),
});
const one = (id: string) => `suppliers/${encodeURIComponent(id)}/`;

export const suppliersApi = {
  list: async (params: ListParams = {}): Promise<Paginated<Supplier>> =>
    page(await call<Paginated<Raw>>(`suppliers/${query(params)}`), toSupplier),
  /** Counts per status for the current non-status filters (drives status tab badges). */
  counts: async (params: ListParams = {}) => {
    const raw = await call<Record<string, number>>(`suppliers/counts/${query({ ...params, status: undefined })}`);
    return Object.fromEntries(Object.entries(raw).map(([k, v]) => [STATUS_IN[k] ?? k, v]));
  },
  get: async (id: string) => toSupplier(await call<Raw>(one(id))),
  /** Soft duplicate check: same TRN, or a name that matches ignoring case/punctuation. */
  duplicates: (name: string, trn: string, excludeId?: string) =>
    call<{ id: string; code: string; name: string; reason: "trn" | "name" }[]>(`suppliers/duplicates/${query({ name, trn, exclude: excludeId })}`),
  create: async (payload: SupplierPayload) => toSupplier(await call<Raw>("suppliers/", fromSupplier(payload))),
  update: async (id: string, payload: SupplierPayload) => toSupplier(await call<Raw>(one(id), fromSupplier(payload), "PUT")),
  setStatus: async (id: string, status: SupplierStatus, reason: string, version: number) =>
    toSupplier(await call<Raw>(`${one(id)}status/`, { status: STATUS_OUT[status], reason, version })),
};

/* ---------- Item–supplier mapping ---------- */
const toMapping = (r: Raw): Mapping => ({
  id: r.id, version: r.version, itemId: r.item_id, itemCode: r.item_code, itemName: r.item_name, baseUom: r.base_uom,
  supplierId: r.supplier_id, supplierCode: r.supplier_code, supplierName: r.supplier_name, supplierStatus: STATUS_IN[r.supplier_status],
  supplierItemCode: r.supplier_item_code, purchaseUom: r.purchase_uom, conversion: r.conversion, lastPriceMinor: r.last_price,
  currency: r.currency, moq: r.moq, leadTimeDays: r.lead_time_days, validTill: r.valid_till ?? "", preferred: r.preferred,
  expired: r.expired, updatedAt: r.updated_at, activity: r.activity,
});
const fromMapping = (p: MappingPayload & { version?: number }) => ({
  item_id: p.itemId, supplier_id: p.supplierId, supplier_item_code: p.supplierItemCode, purchase_uom: p.purchaseUom,
  conversion: String(p.conversion), last_price: p.lastPriceMinor, currency: p.currency, moq: String(p.moq),
  lead_time_days: p.leadTimeDays, valid_till: p.validTill || null, preferred: p.preferred,
  ...(p.version !== undefined ? { version: p.version } : {}),
});
const rowErrors = (rows: Raw[]) => rows.map((e) => Object.fromEntries(Object.entries(e).map(([k, v]) => [camel(k), String(v)])));

export const mappingsApi = {
  list: async (params: ListParams = {}): Promise<Paginated<Mapping>> =>
    page(await call<Paginated<Raw>>(`item-suppliers/${query(params)}`), toMapping),
  counts: (params: ListParams = {}) => call<Record<string, number>>(`item-suppliers/counts/${query(params)}`),
  get: async (id: string) => toMapping(await call<Raw>(`item-suppliers/${id}/`)),
  create: async (p: MappingPayload) => toMapping(await call<Raw>("item-suppliers/", fromMapping(p))),
  update: async (id: string, p: MappingPayload) => toMapping(await call<Raw>(`item-suppliers/${id}/`, fromMapping(p), "PUT")),
  setPreferred: async (id: string) => toMapping(await call<Raw>(`item-suppliers/${id}/preferred/`, {})),
  remove: async (id: string) => { await call<void>(`item-suppliers/${id}/`, undefined, "DELETE"); return true; },
  /** Dry-run used by bulk add + CSV import: per-row errors without saving. */
  validate: async (rows: MappingPayload[]) =>
    rowErrors(await call<Raw[]>("item-suppliers/validate/", { rows: rows.map(fromMapping) })),
  /** All-or-nothing bulk create. */
  bulkCreate: (rows: MappingPayload[]) => call<{ created: number }>("item-suppliers/bulk/", { rows: rows.map(fromMapping) }),
  /** Lookups for CSV import (codes → ids). */
  lookups: async () => {
    const raw = await call<{ items: { id: string; code: string }[]; suppliers: { id: string; code: string; status: string }[] }>("item-suppliers/lookups/");
    return { items: raw.items, suppliers: raw.suppliers.map((s) => ({ ...s, status: STATUS_IN[s.status] })) };
  },
};

/* ---------- Dashboard ---------- */
export const dashboardApi = {
  get: async (): Promise<ProcurementDashboard> => {
    const r = await call<Raw>("dashboard/");
    return {
      kpis: {
        activeSuppliers: r.kpis.active_suppliers, inactiveSuppliers: r.kpis.inactive_suppliers, docAlerts: r.kpis.doc_alerts,
        mappings: r.kpis.mappings, expiredPrices: r.kpis.expired_prices, unmappedItems: r.kpis.unmapped_items,
      },
      expiringDocs: r.expiring_docs.map((d: Raw) => ({ supplierId: d.supplier_id, supplier: d.supplier, docType: d.doc_type, expiry: d.expiry, days: d.days })),
      expiredPrices: r.expired_prices.map((p: Raw) => ({ id: p.id, itemCode: p.item_code, itemName: p.item_name, supplierName: p.supplier_name, validTill: p.valid_till, days: p.days })),
      unmappedItems: r.unmapped_items.map((i: Raw) => ({ id: i.id, code: i.code, name: i.name, available: i.available, baseUom: i.base_uom })),
      suppliersByCategory: r.suppliers_by_category,
    };
  },
};
