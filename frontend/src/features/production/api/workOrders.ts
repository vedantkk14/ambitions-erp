import { apiRequest, ApiError } from "../../../shared/auth/api";
import type { Paginated } from "../../../api/http";
import { useMockProduction } from "./engineering";
import { registerMockJobCardsForRelease } from "./jobCards";
import type { MaterialRequest, MaterialRequestLine, ProdWorkOrder, WorkOrderOperationRow } from "../types";

const BASE = "/api/v1/production/work-orders/";
const MR_BASE = "/api/v1/production/material-requests/";

export interface WorkOrderListParams {
  status?: string;
  item?: number;
  work_centre?: number;
  planned_start__gte?: string;
  planned_start__lte?: string;
  at_risk?: boolean;
  search?: string;
  ordering?: string;
  page?: number;
  page_size?: number;
}

function request<T>(path: string, body?: unknown, method?: string, key?: string): Promise<T> {
  return apiRequest<T>(path, body, method, undefined, key ? { "Idempotency-Key": key } : undefined);
}

/* ---------- mock store (VITE_USE_MOCK_MASTERS=true) ----------
   Minimal in-memory stand-in: covers status transitions, reschedule and the
   material-shortage path well enough to click through without the backend;
   does not reproduce the real scheduler or capacity booking. */
export interface WorkOrderHistoryEntry {
  id: number;
  from_status: string;
  to_status: string;
  reason: string;
  at: string;
}
const mockOrders: ProdWorkOrder[] = [];
const mockMaterialRequests = new Map<number, MaterialRequest>();
const mockWoHistory = new Map<number, WorkOrderHistoryEntry[]>();
const mockHeldFrom = new Map<number, string>();
const replays = new Map<string, unknown>();
let historySeq = 1;
const clone = <T>(value: T): T => structuredClone(value);
const nowIso = () => new Date().toISOString();

function addWoHistory(wo: ProdWorkOrder, from: string, to: string, reason: string) {
  const list = mockWoHistory.get(wo.id) ?? [];
  list.push({ id: historySeq++, from_status: from, to_status: to, reason, at: nowIso() });
  mockWoHistory.set(wo.id, list);
}

function checkVersion(row: ProdWorkOrder, version: number) {
  if (row.version !== version)
    throw new ApiError(409, "This record was changed by someone else. Reload and try again.", "version_conflict", {
      current_version: row.version,
    });
}

function requireRow(id: number): ProdWorkOrder {
  const row = mockOrders.find((r) => r.id === id);
  if (!row) throw new ApiError(404, "The requested resource could not be found.", "not_found");
  return row;
}

function mockList(params: WorkOrderListParams): Paginated<ProdWorkOrder> {
  let rows = mockOrders.filter(
    (r) =>
      (!params.status || r.status === params.status) &&
      (!params.item || r.item === params.item) &&
      (params.at_risk === undefined || r.at_risk === params.at_risk) &&
      (!params.search || r.number.toLowerCase().includes(params.search.toLowerCase())),
  );
  rows = [...rows].sort((a, b) => (a.planned_start ?? "").localeCompare(b.planned_start ?? ""));
  const pageSize = params.page_size ?? 20;
  const page = params.page ?? 1;
  const start = (page - 1) * pageSize;
  const results = rows.slice(start, start + pageSize).map((r) => clone(r));
  return {
    count: rows.length,
    next: start + pageSize < rows.length ? "x" : null,
    previous: page > 1 ? "x" : null,
    results,
  };
}

let mrSeq = 1;
export function registerMockWorkOrder(wo: ProdWorkOrder) {
  mockOrders.push(wo);
  addWoHistory(wo, "", wo.status, "Planned");
  // Demo-only: seed a material request with a deliberately short line, so the release
  // dialog's shortage path has something to show when clicking through without the backend.
  mockMaterialRequests.set(wo.id, {
    id: mrSeq++,
    number: `MR-${String(wo.id).padStart(5, "0")}`,
    work_order: wo.id,
    status: "PARTIALLY_RESERVED",
    version: 1,
    lines: [{
      id: wo.id,
      operation_sequence: null,
      item: wo.item,
      uom: wo.uom,
      required_base: wo.qty_base,
      reserved_base: "0",
      issued_base: "0",
      returned_base: "0",
      consumed_base: "0",
      shortage_base: wo.qty_base,
      purchase_ref: "",
      status: "SHORT",
      available_to_issue: "0",
      available_to_return: "0",
      wip_base: "0",
      version: 1,
    }],
  });
}

/** Flat view of every mock work order's operations, for the Capacity page's mock booking lookup. */
export function mockBookingsSnapshot() {
  return mockOrders.flatMap((wo) =>
    wo.operations.map((op) => ({
      workOrderId: wo.id,
      workOrderNumber: wo.number,
      sequence: op.sequence,
      name: op.name,
      work_centre: op.work_centre,
      planned_machine: op.planned_machine,
      qty: wo.qty,
      planned_start: op.planned_start,
      planned_end: op.planned_end,
    })),
  );
}

export const workOrderApi = {
  async list(params: WorkOrderListParams = {}): Promise<Paginated<ProdWorkOrder>> {
    if (useMockProduction) return mockList(params);
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") query.set(key, String(value));
    return request<Paginated<ProdWorkOrder>>(`${BASE}?${query}`);
  },

  async detail(id: number): Promise<ProdWorkOrder> {
    if (useMockProduction) return clone(requireRow(id));
    return request<ProdWorkOrder>(`${BASE}${id}/`);
  },

  /** The backend has no status-history endpoint for work orders yet (only requests expose `history`); mock mode reproduces one for click-through. */
  async history(id: number): Promise<WorkOrderHistoryEntry[]> {
    if (useMockProduction) return clone(mockWoHistory.get(id) ?? []);
    return [];
  },

  async reschedule(id: number, data: { version: number; new_start: string }, key: string): Promise<ProdWorkOrder> {
    if (!useMockProduction) return request<ProdWorkOrder>(`${BASE}${id}/reschedule/`, data, "POST", key);
    const scope = `reschedule/${id}/${key}`;
    if (replays.has(scope)) return clone(replays.get(scope) as ProdWorkOrder);
    const row = requireRow(id);
    checkVersion(row, data.version);
    if (!["PLANNED", "RELEASED", "IN_PROGRESS"].includes(row.status))
      throw new ApiError(409, "This work order cannot be rescheduled in its current status.", "invalid_transition");
    const start = data.new_start;
    let cursor = new Date(start).getTime();
    const ops: WorkOrderOperationRow[] = row.operations.map((op) => {
      if (op.status && op.status !== "PENDING" && op.status !== "READY") return op;
      const opStart = new Date(cursor).toISOString();
      cursor += 60 * 60 * 1000;
      return { ...op, planned_start: opStart, planned_end: new Date(cursor).toISOString() };
    });
    row.operations = ops;
    row.planned_start = ops[0]?.planned_start ?? start;
    row.planned_end = ops[ops.length - 1]?.planned_end ?? new Date(new Date(start).getTime() + 60 * 60 * 1000).toISOString();
    row.version += 1;
    row.updated_at = nowIso();
    addWoHistory(row, row.status, row.status, "Rescheduled");
    replays.set(scope, clone(row));
    return clone(row);
  },

  async hold(id: number, data: { version: number; reason: string }, key: string): Promise<ProdWorkOrder> {
    if (!useMockProduction) return request<ProdWorkOrder>(`${BASE}${id}/hold/`, data, "POST", key);
    return mockTransition(id, data, key, "hold", "ON_HOLD");
  },
  async resume(id: number, data: { version: number }, key: string): Promise<ProdWorkOrder> {
    if (!useMockProduction) return request<ProdWorkOrder>(`${BASE}${id}/resume/`, data, "POST", key);
    return mockTransition(id, { ...data, reason: "Resumed" }, key, "resume", mockResumeTarget(id));
  },
  async cancel(id: number, data: { version: number; reason: string }, key: string): Promise<ProdWorkOrder> {
    if (!useMockProduction) return request<ProdWorkOrder>(`${BASE}${id}/cancel/`, data, "POST", key);
    return mockTransition(id, data, key, "cancel", "CANCELLED");
  },
  async release(id: number, data: { version: number; release_short?: boolean; reason?: string }, key: string): Promise<ProdWorkOrder> {
    if (!useMockProduction) return request<ProdWorkOrder>(`${BASE}${id}/release/`, data, "POST", key);
    const scope = `release/${id}/${key}`;
    if (replays.has(scope)) return clone(replays.get(scope) as ProdWorkOrder);
    const row = requireRow(id);
    checkVersion(row, data.version);
    if (row.status !== "PLANNED") throw new ApiError(409, "Only a PLANNED work order can be released.", "invalid_transition");
    const mr = mockMaterialRequests.get(id);
    const short = mr?.lines.filter((l) => Number(l.reserved_base) < Number(l.required_base)) ?? [];
    if (short.length && !data.release_short)
      throw new ApiError(409, "Material is short for this work order.", "material_short", { items: short.map((l) => `Item ${l.item}`) });
    const from = row.status;
    row.status = "RELEASED";
    row.version += 1;
    row.updated_at = nowIso();
    addWoHistory(row, from, row.status, data.release_short ? "Released with shortage" : "Released");
    registerMockJobCardsForRelease(row);
    replays.set(scope, clone(row));
    return clone(row);
  },
  async shortClose(id: number, data: { version: number; reason: string }, key: string): Promise<ProdWorkOrder> {
    if (!useMockProduction) return request<ProdWorkOrder>(`${BASE}${id}/short-close/`, data, "POST", key);
    return mockTransition(id, data, key, "short-close", "COMPLETED");
  },
};

export const woMaterialRequestApi = {
  /** Reads the work order's material request if one exists; null before it's created at release-preparation. */
  async forWorkOrder(workOrderId: number): Promise<MaterialRequest | null> {
    if (useMockProduction) return clone(mockMaterialRequests.get(workOrderId) ?? null) ?? null;
    const page = await request<Paginated<MaterialRequest>>(`${MR_BASE}?work_order=${workOrderId}`);
    return page.results[0] ?? null;
  },
  /** `create_material_request` is idempotent server-side (returns the existing MR if one is
   * already there), so this is safe to call from the Materials tab's empty-state button. */
  async createForWorkOrder(workOrderId: number, key: string): Promise<MaterialRequest> {
    if (!useMockProduction)
      return request<MaterialRequest>(`${BASE}${workOrderId}/create-material-request/`, undefined, "POST", key);
    return clone(mockMaterialRequests.get(workOrderId) ?? (() => { throw new ApiError(404, "Work order not found.", "not_found"); })());
  },
};

/* ---------- Material Requests page mock support -----------
   Shares the same in-memory store as the work-order mock above (an MR is 1:1 with its
   work order there), so the two pages interoperate in demo mode. */
export function allMockMaterialRequests(): MaterialRequest[] {
  return [...mockMaterialRequests.values()].map((mr) => clone(mr));
}

function liveMockMaterialRequest(mrId: number): MaterialRequest {
  const row = [...mockMaterialRequests.values()].find((mr) => mr.id === mrId);
  if (!row) throw new ApiError(404, "The requested resource could not be found.", "not_found");
  return row;
}

function liveMockLine(lineId: number): { mr: MaterialRequest; line: MaterialRequestLine } {
  for (const mr of mockMaterialRequests.values()) {
    const line = mr.lines.find((l) => l.id === lineId);
    if (line) return { mr, line };
  }
  throw new ApiError(404, "The requested resource could not be found.", "not_found");
}

function recomputeMockMrStatus(mr: MaterialRequest) {
  const fullyReserved = mr.lines.every((l) => Number(l.reserved_base) >= Number(l.required_base));
  const anyReserved = mr.lines.some((l) => Number(l.reserved_base) > 0);
  const fullyIssued = fullyReserved && mr.lines.every((l) => Number(l.issued_base) >= Number(l.required_base));
  const anyIssued = mr.lines.some((l) => Number(l.issued_base) > 0);
  mr.status = fullyIssued ? "ISSUED" : anyIssued ? "PARTIALLY_ISSUED" : fullyReserved ? "RESERVED" : anyReserved ? "PARTIALLY_RESERVED" : "SUBMITTED";
}

export function mockCheckAndReserve(mrId: number, key: string): MaterialRequest {
  const scope = `mr-check/${mrId}/${key}`;
  if (replays.has(scope)) return clone(replays.get(scope) as MaterialRequest);
  const mr = liveMockMaterialRequest(mrId);
  if (["CANCELLED", "CLOSED"].includes(mr.status))
    throw new ApiError(409, "This material request is closed.", "invalid_transition");
  for (const line of mr.lines) {
    const remaining = Number(line.required_base) - Number(line.reserved_base);
    if (remaining > 0) {
      // Demo-only: no real stock pool, so grant half of what's outstanding each check, capped
      // at the requirement — enough to show a partial-reservation → re-check → fuller-reservation flow.
      const grant = Math.min(remaining, Math.round(remaining / 2));
      line.reserved_base = String(Number(line.reserved_base) + grant);
      line.version += 1;
    }
    const shortage = Math.max(Number(line.required_base) - Number(line.reserved_base), 0);
    line.shortage_base = String(shortage);
    if (shortage <= 0) line.purchase_ref = "";
    else if (!line.purchase_ref) line.purchase_ref = `PR-${String(line.id).padStart(5, "0")}`;
    line.status = Number(line.reserved_base) >= Number(line.required_base) ? "RESERVED" : Number(line.reserved_base) > 0 ? "PARTIAL" : shortage > 0 ? "SHORT" : "PENDING";
  }
  recomputeMockMrStatus(mr);
  mr.version += 1;
  replays.set(scope, clone(mr));
  return clone(mr);
}

export function mockIssueLine(
  lineId: number,
  data: { version: number; qty: string; location?: number | null; reason?: string },
  key: string,
): MaterialRequestLine {
  const scope = `mr-issue/${lineId}/${key}`;
  if (replays.has(scope)) return clone(replays.get(scope) as MaterialRequestLine);
  const { mr, line } = liveMockLine(lineId);
  checkVersion({ version: line.version } as ProdWorkOrder, data.version);
  const qty = Number(data.qty);
  const available = Number(line.reserved_base) - Number(line.issued_base);
  if (qty > available)
    throw new ApiError(409, `Only ${available} base units are reserved for issue.`, "insufficient_reservation", { available_base: String(available) });
  line.issued_base = String(Number(line.issued_base) + qty);
  line.available_to_issue = String(Number(line.reserved_base) - Number(line.issued_base));
  line.wip_base = String(Number(line.issued_base) - Number(line.consumed_base) - Number(line.returned_base));
  line.available_to_return = line.wip_base;
  line.status = Number(line.reserved_base) >= Number(line.required_base) ? "RESERVED" : Number(line.reserved_base) > 0 ? "PARTIAL" : "SHORT";
  line.version += 1;
  recomputeMockMrStatus(mr);
  mr.version += 1;
  replays.set(scope, clone(line));
  return clone(line);
}

export function mockReturnLine(
  lineId: number,
  data: { version: number; qty: string; location?: number | null; reason: string },
  key: string,
): MaterialRequestLine {
  const scope = `mr-return/${lineId}/${key}`;
  if (replays.has(scope)) return clone(replays.get(scope) as MaterialRequestLine);
  const { mr, line } = liveMockLine(lineId);
  checkVersion({ version: line.version } as ProdWorkOrder, data.version);
  const qty = Number(data.qty);
  const available = Number(line.issued_base) - Number(line.consumed_base) - Number(line.returned_base);
  if (qty > available) throw new ApiError(400, `Only ${available} base units can be returned.`, "validation_error", { qty: [`Only ${available} base units can be returned.`] });
  line.returned_base = String(Number(line.returned_base) + qty);
  line.wip_base = String(Number(line.issued_base) - Number(line.consumed_base) - Number(line.returned_base));
  line.available_to_return = line.wip_base;
  line.version += 1;
  recomputeMockMrStatus(mr);
  mr.version += 1;
  replays.set(scope, clone(line));
  return clone(line);
}

function mockResumeTarget(id: number): string {
  return mockHeldFrom.get(id) ?? "PLANNED";
}

function mockTransition(
  id: number,
  data: { version: number; reason?: string },
  key: string,
  action: string,
  to: string,
): ProdWorkOrder {
  const scope = `${action}/${id}/${key}`;
  if (replays.has(scope)) return clone(replays.get(scope) as ProdWorkOrder);
  const row = requireRow(id);
  checkVersion(row, data.version);
  const from = row.status;
  if (action === "hold") { mockHeldFrom.set(id, from); row.hold_reason = data.reason ?? ""; }
  if (action === "resume") row.hold_reason = "";
  if (action === "short-close") row.close_reason = data.reason ?? "";
  row.status = to as ProdWorkOrder["status"];
  row.version += 1;
  row.updated_at = nowIso();
  addWoHistory(row, from, row.status, data.reason ?? action);
  replays.set(scope, clone(row));
  return clone(row);
}
