/**
 * Mock procurement API. Every function mirrors a DRF endpoint; swap the bodies
 * for authenticated fetches (keep ApiError + Paginated shapes) when the backend lands.
 */
import { ApiError, devFlags, matches, nowIso, order, paginate, respond, uid, type ListParams } from "./http";
import { FX_RATES, items, mappings, ROLE_PERMISSIONS, suppliers, USERS } from "./seed";
import { daysUntil } from "../lib/format";
import type {
  AuditEntry, Item, Mapping, MappingPayload, Me, Paginated, Permission, ProcurementDashboard, Role,
  Supplier, SupplierPayload, SupplierStatus,
} from "../types";

export { ApiError, isConflict, devFlags, type ListParams } from "./http";

/* ---------- /me ---------- */
const ROLE_KEY = "proc-dev-role";
function currentRole(): Role {
  try {
    const r = localStorage.getItem(ROLE_KEY) as Role | null;
    return r && r in USERS ? r : "admin";
  } catch {
    return "admin";
  }
}
function me(): Me {
  const role = currentRole();
  return { ...USERS[role], permissions: ROLE_PERMISSIONS[role] };
}
const can = (p: Permission) => me().permissions.includes(p);
/** Permission check for other mock APIs (inventory) — mirrors server-side gating. */
export const serverCan = can;
export const serverUserName = () => me().name;
function requirePerm(p: Permission) {
  if (!can(p)) throw new ApiError(403, "errors.forbidden");
}
function audit(action: string, note?: string): AuditEntry {
  return { id: uid("au"), at: nowIso(), by: me().name, action, note };
}
function failIfFlagged() {
  if (devFlags.failLists) throw new ApiError(500, "errors.server");
}
/** Optimistic concurrency: reject stale writes like DRF + a version field would. */
function checkVersion(current: { version: number }, incoming?: number) {
  if (devFlags.conflictNextSave) {
    devFlags.conflictNextSave = false;
    current.version += 1;
  }
  if (incoming !== undefined && incoming !== current.version) throw new ApiError(409, "errors.conflict");
}

export const meApi = {
  get: () => respond(me),
  /** Dev-only role switcher. */
  setRole: (role: Role) => respond(() => {
    try { localStorage.setItem(ROLE_KEY, role); } catch { /* storage disabled */ }
    return me();
  }),
  users: () => respond(() => Object.values(USERS)),
};

export const configApi = {
  fx: () => respond(() => FX_RATES),
};

/* ---------- Items ---------- */
export const itemsApi = {
  list: (params: ListParams = {}): Promise<Paginated<Item>> =>
    respond(() => {
      let rows = items.filter((i) => matches(params.search, i.code, i.name, i.spec));
      if (params.category) rows = rows.filter((i) => i.category === params.category);
      if (params.unmapped) rows = rows.filter((i) => !mappings.some((m) => m.itemId === i.id));
      return paginate(order(rows, params.ordering ?? "code"), { page_size: 20, ...params }, "items");
    }),
  get: (id: string) => respond(() => {
    const it = items.find((i) => i.id === id);
    if (!it) throw new ApiError(404, "errors.notFound");
    return it;
  }),
};

/* ---------- Suppliers ---------- */
function docAlert(s: Supplier): Supplier["docAlert"] {
  const expiries = [...s.documents.map((d) => d.expiry), s.tradeLicenceExpiry].filter(Boolean) as string[];
  const min = Math.min(...expiries.map((e) => daysUntil(e)));
  return min < 0 ? "expired" : min <= 30 ? "expiring" : null;
}
function presentSupplier(s: Supplier): Supplier {
  const out: Supplier = { ...s, docAlert: docAlert(s) };
  if (!can("supplier.bank")) {
    delete out.bank;
    out.bankHidden = true;
  }
  if (!can("price.view")) out.performance = { ...s.performance, poHistory: s.performance.poHistory.map((p) => ({ ...p, valueMinor: 0 })) };
  return out;
}
function findSupplier(id: string) {
  const s = suppliers.find((x) => x.id === id);
  if (!s) throw new ApiError(404, "errors.notFound");
  return s;
}
function filterSuppliers(params: ListParams) {
  return suppliers.filter((s) =>
    matches(params.search, s.code, s.name, s.trn, s.city, s.country) &&
    (!params.category || s.categories.includes(params.category as Supplier["categories"][number])) &&
    (!params.country || s.country === params.country) &&
    (!params.exclude_status || s.status !== params.exclude_status) &&
    (!params.doc_alert || docAlert(s) !== null),
  );
}

export const suppliersApi = {
  list: (params: ListParams = {}): Promise<Paginated<Supplier>> =>
    respond(() => {
      failIfFlagged();
      const rows = filterSuppliers(params).filter((s) => !params.status || s.status === params.status);
      return paginate(order(rows, params.ordering ?? "code").map(presentSupplier), params, "suppliers");
    }),
  /** Counts per status for the current non-status filters (drives status tab badges). */
  counts: (params: ListParams = {}) =>
    respond(() => {
      const rows = filterSuppliers(params);
      const counts: Record<string, number> = { all: rows.length };
      for (const s of rows) counts[s.status] = (counts[s.status] ?? 0) + 1;
      counts.doc_alert = filterSuppliers({ ...params, doc_alert: true }).length;
      return counts;
    }),
  get: (id: string) => respond(() => presentSupplier(findSupplier(id))),
  /** Soft duplicate check: same TRN, or a name that matches ignoring case/punctuation. */
  duplicates: (name: string, trn: string, excludeId?: string) =>
    respond(() => {
      const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(llc|fze|fzco|ltd|co|pvt|gmbh)$/g, "");
      return suppliers
        .filter((s) => s.id !== excludeId && ((trn && s.trn === trn) || (name.length > 3 && norm(s.name) === norm(name))))
        .map((s) => ({ id: s.id, code: s.code, name: s.name, reason: trn && s.trn === trn ? ("trn" as const) : ("name" as const) }));
    }),
  create: (payload: SupplierPayload) =>
    respond(() => {
      requirePerm("supplier.edit");
      if (payload.trn && suppliers.some((s) => s.trn === payload.trn)) throw new ApiError(400, "errors.validation", { trn: "v.trnDuplicate" });
      const n = suppliers.length + 1;
      const now = nowIso();
      const s: Supplier = {
        ...payload,
        bank: can("supplier.bank") ? payload.bank : undefined,
        id: uid("sup"), code: `SUP-${n.toString().padStart(4, "0")}`, version: 1,
        createdAt: now, createdBy: me().id, updatedAt: now,
        performance: { onTimePct: 0, rejectionPct: 0, avgLeadDays: 0, poHistory: [] },
        activity: [audit("Created")], attachments: [], docAlert: null,
      };
      suppliers.unshift(s);
      return presentSupplier(s);
    }),
  update: (id: string, payload: SupplierPayload) =>
    respond(() => {
      requirePerm("supplier.edit");
      const s = findSupplier(id);
      checkVersion(s, payload.version);
      if (payload.status !== s.status && !can("supplier.status")) throw new ApiError(403, "errors.forbidden");
      if (payload.trn && suppliers.some((x) => x.id !== id && x.trn === payload.trn)) throw new ApiError(400, "errors.validation", { trn: "v.trnDuplicate" });
      const statusChanged = payload.status !== s.status;
      Object.assign(s, { ...payload, bank: can("supplier.bank") ? payload.bank : s.bank, version: s.version + 1, updatedAt: nowIso() });
      s.activity.unshift(audit(statusChanged ? `Status → ${payload.status}` : "Updated", statusChanged ? payload.statusReason : undefined));
      for (const m of mappings) if (m.supplierId === id) Object.assign(m, { supplierName: s.name, supplierStatus: s.status });
      return presentSupplier(s);
    }),
  setStatus: (id: string, status: SupplierStatus, reason: string, version: number) =>
    respond(() => {
      requirePerm("supplier.status");
      const s = findSupplier(id);
      checkVersion(s, version);
      if (status !== "Active" && !reason.trim()) throw new ApiError(400, "errors.validation", { statusReason: "v.reasonRequired" });
      Object.assign(s, { status, statusReason: status === "Active" ? "" : reason, version: s.version + 1, updatedAt: nowIso() });
      s.activity.unshift(audit(`Status → ${status}`, reason || undefined));
      for (const m of mappings) if (m.supplierId === id) m.supplierStatus = status;
      return presentSupplier(s);
    }),
  addAttachment: (id: string, file: { name: string; size: number; type: string; url?: string }) =>
    respond(() => {
      requirePerm("supplier.edit");
      const s = findSupplier(id);
      const a = { id: uid("att"), ...file, uploadedAt: nowIso(), uploadedBy: me().name };
      s.attachments.unshift(a);
      s.activity.unshift(audit("Attachment added", file.name));
      return a;
    }),
  removeAttachment: (id: string, attachmentId: string) =>
    respond(() => {
      requirePerm("supplier.edit");
      const s = findSupplier(id);
      const a = s.attachments.find((x) => x.id === attachmentId);
      s.attachments = s.attachments.filter((x) => x.id !== attachmentId);
      if (a) s.activity.unshift(audit("Attachment removed", a.name));
      return true;
    }),
};

/* ---------- Item–supplier mapping ---------- */
function presentMapping(m: Mapping): Mapping {
  return { ...m, expired: !!m.validTill && daysUntil(m.validTill) < 0, lastPriceMinor: can("price.view") ? m.lastPriceMinor : null };
}
function findMapping(id: string) {
  const m = mappings.find((x) => x.id === id);
  if (!m) throw new ApiError(404, "errors.notFound");
  return m;
}
/** Validation shared by single save, bulk add and CSV import. Returns field → message key. */
function validateMapping(p: MappingPayload, excludeId?: string): Record<string, string> {
  const errors: Record<string, string> = {};
  const it = items.find((i) => i.id === p.itemId);
  const sup = suppliers.find((s) => s.id === p.supplierId);
  if (!it) errors.itemId = "v.itemUnknown";
  if (!sup) errors.supplierId = "v.supplierUnknown";
  else if (sup.status === "Blacklisted") errors.supplierId = "v.supplierBlacklisted";
  if (!(p.conversion > 0)) errors.conversion = "v.gt0";
  if (mappings.some((m) => m.id !== excludeId && m.itemId === p.itemId && m.supplierId === p.supplierId)) errors.supplierId = "v.duplicatePair";
  return errors;
}
/** Keep exactly one preferred supplier per item. */
function applyPreferred(target: Mapping) {
  const siblings = mappings.filter((m) => m.itemId === target.itemId);
  if (target.preferred) for (const m of siblings) if (m.id !== target.id && m.preferred) { m.preferred = false; m.version += 1; }
  if (!siblings.some((m) => m.preferred)) target.preferred = true;
}
function buildMapping(p: MappingPayload, base?: Mapping): Mapping {
  const it = items.find((i) => i.id === p.itemId)!;
  const sup = suppliers.find((s) => s.id === p.supplierId)!;
  return {
    ...(base ?? { id: uid("map"), version: 0, activity: [] as AuditEntry[] }),
    ...p,
    lastPriceMinor: can("price.view") ? p.lastPriceMinor : base?.lastPriceMinor ?? 0,
    version: (base?.version ?? 0) + 1,
    itemCode: it.code, itemName: it.name, baseUom: it.baseUom,
    supplierCode: sup.code, supplierName: sup.name, supplierStatus: sup.status,
    expired: false, updatedAt: nowIso(),
  } as Mapping;
}

export const mappingsApi = {
  list: (params: ListParams = {}): Promise<Paginated<Mapping>> =>
    respond(() => {
      failIfFlagged();
      let rows = mappings.map(presentMapping).filter((m) =>
        matches(params.search, m.itemCode, m.itemName, m.supplierName, m.supplierCode, m.supplierItemCode) &&
        (!params.item || m.itemId === params.item) &&
        (!params.supplier || m.supplierId === params.supplier) &&
        (!params.currency || m.currency === params.currency),
      );
      if (params.status === "preferred") rows = rows.filter((m) => m.preferred);
      if (params.status === "expired") rows = rows.filter((m) => m.expired);
      if (params.status === "on_hold") rows = rows.filter((m) => m.supplierStatus !== "Active");
      const ordering = params.ordering ?? (params.view === "supplier" ? "supplierName" : "itemCode");
      return paginate(order(rows, ordering), params, "item-supplier-mappings");
    }),
  counts: (params: ListParams = {}) =>
    respond(() => {
      const rows = mappings.map(presentMapping).filter((m) => matches(params.search, m.itemCode, m.itemName, m.supplierName, m.supplierCode, m.supplierItemCode));
      return {
        all: rows.length,
        preferred: rows.filter((m) => m.preferred).length,
        expired: rows.filter((m) => m.expired).length,
        on_hold: rows.filter((m) => m.supplierStatus !== "Active").length,
        unmapped: items.filter((i) => !mappings.some((m) => m.itemId === i.id)).length,
      } as Record<string, number>;
    }),
  get: (id: string) => respond(() => presentMapping(findMapping(id))),
  create: (p: MappingPayload) =>
    respond(() => {
      requirePerm("mapping.edit");
      const errors = validateMapping(p);
      if (Object.keys(errors).length) throw new ApiError(400, "errors.validation", errors);
      const m = buildMapping(p);
      m.activity = [audit("Created")];
      mappings.unshift(m);
      applyPreferred(m);
      return presentMapping(m);
    }),
  update: (id: string, p: MappingPayload) =>
    respond(() => {
      requirePerm("mapping.edit");
      const current = findMapping(id);
      checkVersion(current, p.version);
      const errors = validateMapping(p, id);
      if (Object.keys(errors).length) throw new ApiError(400, "errors.validation", errors);
      const priceNote = can("price.view") && p.lastPriceMinor !== current.lastPriceMinor ? `Price ${(current.lastPriceMinor ?? 0) / 100} → ${p.lastPriceMinor / 100} ${p.currency}` : undefined;
      Object.assign(current, buildMapping(p, current));
      current.activity.unshift(audit("Updated", priceNote));
      applyPreferred(current);
      return presentMapping(current);
    }),
  setPreferred: (id: string) =>
    respond(() => {
      requirePerm("mapping.edit");
      const m = findMapping(id);
      m.preferred = true;
      m.version += 1;
      m.activity.unshift(audit("Marked preferred"));
      applyPreferred(m);
      return presentMapping(m);
    }),
  remove: (id: string) =>
    respond(() => {
      requirePerm("mapping.edit");
      const m = findMapping(id);
      mappings.splice(mappings.indexOf(m), 1);
      const next = mappings.find((x) => x.itemId === m.itemId);
      if (m.preferred && next) next.preferred = true;
      return true;
    }),
  /** Dry-run used by bulk add + CSV import: per-row errors without saving. */
  validate: (rows: MappingPayload[]) =>
    respond(() => {
      const seen = new Set<string>();
      return rows.map((p) => {
        const errors = validateMapping(p);
        const key = `${p.itemId}|${p.supplierId}`;
        if (seen.has(key)) errors.supplierId = "v.duplicateInFile";
        seen.add(key);
        return errors;
      });
    }),
  /** All-or-nothing bulk create (a DRF `bulk_create` action). */
  bulkCreate: (rows: MappingPayload[]) =>
    respond(() => {
      requirePerm("mapping.edit");
      const seen = new Set<string>();
      const errors = rows.map((p) => {
        const e = validateMapping(p);
        const key = `${p.itemId}|${p.supplierId}`;
        if (seen.has(key)) e.supplierId = "v.duplicateInFile";
        seen.add(key);
        return e;
      });
      if (errors.some((e) => Object.keys(e).length)) throw new ApiError(400, "errors.validation");
      for (const p of rows) {
        const m = buildMapping(p);
        m.activity = [audit("Created", "Bulk add")];
        mappings.unshift(m);
        applyPreferred(m);
      }
      return { created: rows.length };
    }),
  /** Lookups for CSV import (codes → ids). */
  lookups: () => respond(() => ({
    items: items.map((i) => ({ id: i.id, code: i.code })),
    suppliers: suppliers.map((s) => ({ id: s.id, code: s.code, status: s.status })),
  })),
};

/* ---------- Dashboard ---------- */
export const dashboardApi = {
  get: (): Promise<ProcurementDashboard> =>
    respond(() => {
      failIfFlagged();
      const live = suppliers.filter((s) => s.status !== "Blacklisted");
      const expiringDocs = live
        .flatMap((s) => [
          ...s.documents.map((doc) => ({ supplierId: s.id, supplier: s.name, docType: doc.type as string, expiry: doc.expiry })),
          ...(s.tradeLicenceExpiry ? [{ supplierId: s.id, supplier: s.name, docType: "Trade licence", expiry: s.tradeLicenceExpiry }] : []),
        ])
        .map((x) => ({ ...x, days: daysUntil(x.expiry) }))
        .filter((x) => x.days <= 30)
        .filter((x, i, all) => all.findIndex((y) => y.supplierId === x.supplierId && y.docType === x.docType) === i)
        .sort((a, b) => a.days - b.days);
      const expiredPrices = mappings
        .filter((m) => m.validTill && daysUntil(m.validTill) < 0)
        .map((m) => ({ id: m.id, itemCode: m.itemCode, itemName: m.itemName, supplierName: m.supplierName, validTill: m.validTill, days: -daysUntil(m.validTill) }))
        .sort((a, b) => b.days - a.days);
      const unmappedItems = items
        .filter((i) => !mappings.some((m) => m.itemId === i.id))
        .map((i) => ({ id: i.id, code: i.code, name: i.name, available: i.available, baseUom: i.baseUom }));
      const categories = [...new Set(suppliers.flatMap((s) => s.categories))];
      return {
        kpis: {
          activeSuppliers: suppliers.filter((s) => s.status === "Active").length,
          inactiveSuppliers: suppliers.filter((s) => s.status !== "Active").length,
          docAlerts: live.filter((s) => docAlert(s) !== null).length,
          mappings: mappings.length,
          expiredPrices: expiredPrices.length,
          unmappedItems: unmappedItems.length,
        },
        expiringDocs,
        expiredPrices,
        unmappedItems,
        suppliersByCategory: categories
          .map((category) => ({ category, count: live.filter((s) => s.categories.includes(category)).length }))
          .sort((a, b) => b.count - a.count),
      };
    }),
};
