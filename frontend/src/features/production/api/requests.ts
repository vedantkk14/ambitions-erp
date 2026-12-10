import { apiRequest, ApiError } from "../../../shared/auth/api";
import type { Paginated } from "../../../api/http";
import { itemApi } from "../../../api/items";
import { useMockProduction } from "./engineering";
import { registerMockWorkOrder } from "./workOrders";
import { registerMockJobCardsForRelease } from "./jobCards";
import type {
  NewRequestInput,
  PlanPreviewResult,
  PlanSplitInput,
  ProdRequest,
  ProdRequestDetail,
  ProdWorkOrder,
  RequestHistoryEntry,
} from "../types";

const BASE = "/api/v1/production/requests/";

export interface RequestListParams {
  status?: string;
  source_type?: string;
  item?: number;
  priority?: string;
  needs_engineering?: boolean;
  required_by__gte?: string;
  required_by__lte?: string;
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
   Minimal in-memory stand-in: covers status transitions and planning well enough to
   click through the page without the backend; does not reproduce the real scheduler,
   engineering checks or capacity booking. */
let seq = 1;
const mockRequests: ProdRequestDetail[] = [];
const mockHistory: RequestHistoryEntry[] = [];
const replays = new Map<string, unknown>();
const clone = <T>(value: T): T => structuredClone(value);
const nowIso = () => new Date().toISOString();

function addHistory(request: ProdRequestDetail, from: string, to: string, reason: string) {
  const entry: RequestHistoryEntry = {
    id: mockHistory.length + 1,
    document_type: "production.request",
    document_id: request.id,
    from_status: from,
    to_status: to,
    reason,
    user: null,
    at: nowIso(),
  };
  mockHistory.push(entry);
  request.history = mockHistory.filter((h) => h.document_id === request.id);
}

function checkVersion(row: ProdRequestDetail, version: number) {
  if (row.version !== version)
    throw new ApiError(409, "This record was changed by someone else. Reload and try again.", "version_conflict", {
      current_version: row.version,
    });
}

function requireRow(id: number): ProdRequestDetail {
  const row = mockRequests.find((r) => r.id === id);
  if (!row) throw new ApiError(404, "The requested resource could not be found.", "not_found");
  return row;
}

function mockList(params: RequestListParams): Paginated<ProdRequest> {
  let rows = mockRequests.filter(
    (r) =>
      (!params.status || r.status === params.status) &&
      (!params.source_type || r.source_type === params.source_type) &&
      (!params.item || r.item === params.item) &&
      (!params.priority || r.priority === params.priority) &&
      (params.needs_engineering === undefined || r.needs_engineering === params.needs_engineering) &&
      (params.at_risk === undefined || r.at_risk === params.at_risk) &&
      (!params.search ||
        r.number.toLowerCase().includes(params.search.toLowerCase()) ||
        r.notes.toLowerCase().includes(params.search.toLowerCase())),
  );
  rows = [...rows].sort((a, b) => a.required_by.localeCompare(b.required_by));
  const pageSize = params.page_size ?? 20;
  const page = params.page ?? 1;
  const start = (page - 1) * pageSize;
  const results = rows.slice(start, start + pageSize).map((r) => ({ ...clone(r), work_orders: undefined, history: undefined }) as unknown as ProdRequest);
  return {
    count: rows.length,
    next: start + pageSize < rows.length ? "x" : null,
    previous: page > 1 ? "x" : null,
    results,
  };
}

/** Demo requests + work orders covering every status, so every page has something
 *  real to show without the backend. Seeded lazily (items.list() is async) on first
 *  read, matching the connected chain the backend demo seed builds. */
let seeded = false;
async function ensureSeeded() {
  if (seeded || mockRequests.length) return;
  seeded = true;
  let items: { id: number; base_uom: number }[] = [];
  try {
    items = (await itemApi.list()).filter((i) => i.is_active);
  } catch {
    return;
  }
  if (!items.length) return;
  const pick = (index: number) => items[index % items.length];
  const scenarios: {
    tag: string;
    status: ProdRequestDetail["status"];
    item: number;
    uom: number;
    qty: string;
    days: number;
    notes: string;
    workOrder: "none" | "planned" | "released" | "completed";
  }[] = [
    { tag: "A", status: "NEW", item: pick(0).id, uom: pick(0).base_uom, qty: "500", days: 10, notes: "Stock replenishment ahead of expected demand.", workOrder: "none" },
    { tag: "B", status: "PLANNED", item: pick(1).id, uom: pick(1).base_uom, qty: "200", days: -2, notes: "Replenish stock.", workOrder: "planned" },
    { tag: "C", status: "IN_PROGRESS", item: pick(2).id, uom: pick(2).base_uom, qty: "300", days: 5, notes: "Order for site works.", workOrder: "released" },
    { tag: "D", status: "COMPLETED", item: pick(0).id, uom: pick(0).base_uom, qty: "400", days: 3, notes: "Full production run.", workOrder: "completed" },
    { tag: "E", status: "ON_HOLD", item: pick(1).id, uom: pick(1).base_uom, qty: "150", days: 7, notes: "Paused while the customer confirms final quantity.", workOrder: "planned" },
  ];
  scenarios.forEach((s, index) => {
    const at = nowIso();
    const row: ProdRequestDetail = {
      id: seq++,
      number: `PRQ-${String(seq).padStart(5, "0")}`,
      source_type: "MTS",
      source_id: 0,
      source_line_id: null,
      item: s.item,
      qty: s.qty,
      uom: s.uom,
      qty_base: s.qty,
      required_by: new Date(Date.now() + s.days * 86400000).toISOString().slice(0, 10),
      priority: index % 2 === 0 ? "NORMAL" : "HIGH",
      status: s.workOrder === "none" ? "NEW" : "PLANNED",
      bom: 1,
      routing: 1,
      needs_engineering: false,
      qty_planned_base: s.workOrder === "none" ? "0" : s.qty,
      qty_completed_base: "0",
      qty_accepted_base: s.workOrder === "completed" ? s.qty : "0",
      notes: `[DEMO-PRQ-${s.tag}] ${s.notes}`,
      hold_reason: "",
      cancel_reason: "",
      at_risk: s.days < 0,
      at_risk_reasons: s.days < 0 ? ["The required-by date has already passed."] : [],
      engineering_reasons: [],
      expected_completion: null,
      version: 1,
      is_active: true,
      created_at: at,
      updated_at: at,
      created_by: { id: 0, name: "Demo" },
      updated_by: { id: 0, name: "Demo" },
      work_orders: [],
      history: [],
    };
    mockRequests.push(row);
    addHistory(row, "", "NEW", "Created");
    if (s.workOrder === "none") return;
    addHistory(row, "NEW", "PLANNED", "Planned");
    const machine = (index % 3) + 1;
    const start = new Date(Date.now() + s.days * 86400000).toISOString();
    const end = new Date(new Date(start).getTime() + 8 * 60 * 60 * 1000).toISOString();
    const status = s.workOrder === "planned" ? "PLANNED" : s.workOrder === "released" ? "IN_PROGRESS" : "COMPLETED";
    const wo: ProdWorkOrder = {
      id: row.id * 100 + 1,
      number: `WO-${String(row.id).padStart(5, "0")}-1`,
      production_request: row.id,
      item: s.item,
      qty: s.qty,
      uom: s.uom,
      qty_base: s.qty,
      bom: 1,
      routing: 1,
      status,
      priority: row.priority,
      planned_start: start,
      planned_end: end,
      actual_start: status === "PLANNED" ? null : start,
      actual_end: status === "COMPLETED" ? end : null,
      qty_good_base: status === "COMPLETED" ? s.qty : "0",
      qty_rejected_base: "0",
      qty_scrap_base: "0",
      qty_accepted_base: status === "COMPLETED" ? s.qty : "0",
      hold_reason: "",
      close_reason: "",
      at_risk: s.days < 0,
      at_risk_reasons: s.days < 0 ? ["The required-by date has already passed."] : [],
      operations: [
        {
          id: row.id * 10 + 1,
          sequence: 10,
          name: "Primary operation",
          work_centre: machine,
          planned_machine: machine,
          planned_start: start,
          planned_end: end,
          is_qc_point: true,
          status: status === "PLANNED" ? "PENDING" : status === "COMPLETED" ? "DONE" : "RUNNING",
        },
      ],
      version: 1,
      is_active: true,
      created_at: at,
      updated_at: at,
    };
    row.work_orders.push(wo);
    registerMockWorkOrder(wo);
    if (status !== "PLANNED") registerMockJobCardsForRelease(wo);
    if (s.status === "ON_HOLD") {
      row.status = "ON_HOLD";
      row.hold_reason = "Customer asked to pause this order.";
      addHistory(row, "PLANNED", "ON_HOLD", row.hold_reason);
    } else if (status !== "PLANNED") {
      row.status = status === "COMPLETED" ? "COMPLETED" : "IN_PROGRESS";
      addHistory(row, "PLANNED", row.status, status === "COMPLETED" ? "Accepted at final QC" : "Released");
    }
  });
}

export const requestApi = {
  async list(params: RequestListParams = {}): Promise<Paginated<ProdRequest>> {
    if (useMockProduction) {
      await ensureSeeded();
      return mockList(params);
    }
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") query.set(key, String(value));
    return request<Paginated<ProdRequest>>(`${BASE}?${query}`);
  },

  async detail(id: number): Promise<ProdRequestDetail> {
    if (useMockProduction) {
      await ensureSeeded();
      return clone(requireRow(id));
    }
    return request<ProdRequestDetail>(`${BASE}${id}/`);
  },

  async create(data: NewRequestInput, key: string): Promise<ProdRequest> {
    if (!useMockProduction)
      return request<ProdRequest>(
        BASE,
        { source_type: "MTS", source_id: 0, source_line_id: null, ...data },
        "POST",
        key,
      );
    const scope = `create/${key}`;
    if (replays.has(scope)) return clone(replays.get(scope) as ProdRequest);
    if (!data.notes.trim()) throw new ApiError(400, "Give a reason for the replenishment request.", "validation_error", { notes: ["Give a reason for the replenishment request."] });
    const row: ProdRequestDetail = {
      id: seq++,
      number: `PRQ-${String(seq).padStart(5, "0")}`,
      source_type: "MTS",
      source_id: 0,
      source_line_id: null,
      item: data.item,
      qty: data.qty,
      uom: data.uom,
      qty_base: data.qty,
      required_by: data.required_by,
      priority: data.priority,
      status: "NEW",
      bom: 1,
      routing: 1,
      // Demo mode assumes every manufactured item already has engineering ready
      // (matching the backend demo seed's routed/BOM'd items), so planning isn't
      // permanently blocked for requests created from this dialog.
      needs_engineering: false,
      qty_planned_base: "0",
      qty_completed_base: "0",
      qty_accepted_base: "0",
      notes: data.notes,
      hold_reason: "",
      cancel_reason: "",
      at_risk: false,
      at_risk_reasons: [],
      engineering_reasons: [],
      expected_completion: null,
      version: 1,
      is_active: true,
      created_at: nowIso(),
      updated_at: nowIso(),
      created_by: { id: 0, name: "You" },
      updated_by: { id: 0, name: "You" },
      work_orders: [],
      history: [],
    };
    mockRequests.push(row);
    addHistory(row, "", "NEW", "Created");
    replays.set(scope, clone(row));
    return clone(row);
  },

  async cancel(id: number, data: { version: number; reason: string }, key: string): Promise<ProdRequest> {
    if (!useMockProduction) return request<ProdRequest>(`${BASE}${id}/cancel/`, data, "POST", key);
    return mockTransition(id, data, key, "cancel", "CANCELLED");
  },
  async hold(id: number, data: { version: number; reason: string }, key: string): Promise<ProdRequest> {
    if (!useMockProduction) return request<ProdRequest>(`${BASE}${id}/hold/`, data, "POST", key);
    return mockTransition(id, data, key, "hold", "ON_HOLD");
  },
  async resume(id: number, data: { version: number }, key: string): Promise<ProdRequest> {
    if (!useMockProduction) return request<ProdRequest>(`${BASE}${id}/resume/`, data, "POST", key);
    return mockTransition(id, { ...data, reason: "Resumed" }, key, "resume", mockResumeTarget(id));
  },
  async shortClose(id: number, data: { version: number; reason: string }, key: string): Promise<ProdRequest> {
    if (!useMockProduction) return request<ProdRequest>(`${BASE}${id}/short-close/`, data, "POST", key);
    return mockTransition(id, data, key, "short-close", "SHORT_CLOSED");
  },

  async plan(
    id: number,
    data: { version: number; splits: PlanSplitInput[]; preview_signature?: string },
    key: string,
  ): Promise<ProdWorkOrder[]> {
    if (!useMockProduction) return request<ProdWorkOrder[]>(`${BASE}${id}/plan/`, data, "POST", key);
    const scope = `plan/${id}/${key}`;
    if (replays.has(scope)) return clone(replays.get(scope) as ProdWorkOrder[]);
    const row = requireRow(id);
    checkVersion(row, data.version);
    if (row.needs_engineering) throw new ApiError(409, "Planning needs engineering first.", "needs_engineering", { reasons: row.engineering_reasons });
    const remaining = Number(row.qty_base) - Number(row.qty_planned_base);
    const total = data.splits.reduce((sum, s) => sum + Number(s.qty), 0);
    if (total > remaining) throw new ApiError(400, `Only ${remaining} base units remain unplanned.`, "validation_error", { splits: `Only ${remaining} base units remain unplanned.` });
    const orders: ProdWorkOrder[] = data.splits.map((split, index) => {
      const start = split.planned_start ?? nowIso();
      const end = new Date(new Date(start).getTime() + 60 * 60 * 1000).toISOString();
      return {
        id: row.work_orders.length + index + 1 + seq * 100,
        number: `WO-${String(seq).padStart(5, "0")}-${index + 1}`,
        production_request: row.id,
        item: row.item,
        qty: split.qty,
        uom: row.uom,
        qty_base: split.qty,
        bom: row.bom ?? 0,
        routing: row.routing ?? 0,
        status: "PLANNED",
        priority: row.priority,
        planned_start: start,
        planned_end: end,
        actual_start: null,
        actual_end: null,
        qty_good_base: "0",
        qty_rejected_base: "0",
        qty_scrap_base: "0",
        qty_accepted_base: "0",
        hold_reason: "",
        close_reason: "",
        at_risk: false,
        at_risk_reasons: [],
        operations: [],
        version: 1,
        is_active: true,
        created_at: nowIso(),
        updated_at: nowIso(),
      };
    });
    row.work_orders.push(...orders);
    orders.forEach(registerMockWorkOrder);
    row.qty_planned_base = String(Number(row.qty_planned_base) + total);
    const from = row.status;
    if (row.status === "NEW") row.status = "PLANNED";
    row.version += 1;
    row.updated_at = nowIso();
    addHistory(row, from, row.status, "Planned");
    replays.set(scope, clone(orders));
    return clone(orders);
  },

  async preview(id: number, data: { version: number; splits: PlanSplitInput[] }): Promise<PlanPreviewResult> {
    if (!useMockProduction) return request<PlanPreviewResult>(`${BASE}${id}/preview/`, data, "POST");
    const row = requireRow(id);
    checkVersion(row, data.version);
    const work_orders = data.splits.map((split) => {
      const start = split.planned_start ?? nowIso();
      const end = new Date(new Date(start).getTime() + 60 * 60 * 1000).toISOString();
      return { qty: split.qty, qty_base: split.qty, planned_start: start, planned_end: end, at_risk_reasons: [] as string[], operations: [] };
    });
    return { work_orders, signature: `mock-${id}-${JSON.stringify(data.splits).length}`, at_risk: false };
  },
};

function mockResumeTarget(id: number): "NEW" | "PLANNED" | "IN_PROGRESS" {
  const row = requireRow(id);
  return Number(row.qty_planned_base) > 0 ? "PLANNED" : "NEW";
}

function mockTransition(
  id: number,
  data: { version: number; reason?: string },
  key: string,
  action: string,
  to: string,
): ProdRequest {
  const scope = `${action}/${id}/${key}`;
  if (replays.has(scope)) return clone(replays.get(scope) as ProdRequest);
  const row = requireRow(id);
  checkVersion(row, data.version);
  const from = row.status;
  if (action === "hold" || action === "short-close" || action === "cancel") row.cancel_reason = action === "cancel" ? data.reason ?? "" : row.cancel_reason;
  if (action === "hold") row.hold_reason = data.reason ?? "";
  if (action === "resume") row.hold_reason = "";
  row.status = to as ProdRequestDetail["status"];
  row.version += 1;
  row.updated_at = nowIso();
  addHistory(row, from, row.status, data.reason ?? action);
  replays.set(scope, clone(row));
  return clone(row);
}
