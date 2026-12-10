import { apiRequest, ApiError } from "../../../shared/auth/api";
import type { Paginated } from "../../../api/http";
import { useMockProduction } from "./engineering";
import type { JobCard, JobCardTimeLogEntry, ProdWorkOrder, ProductionOutput } from "../types";

const BASE = "/api/v1/production/job-cards/";
const OUTPUT_BASE = "/api/v1/production/production-outputs/";

function request<T>(path: string, body?: unknown, method?: string, key?: string): Promise<T> {
  return apiRequest<T>(path, body, method, undefined, key ? { "Idempotency-Key": key } : undefined);
}

/** `JobCardViewSet.filterset_fields` only covers status/work_order/machine (see views.py);
 * there is no server-side filter for operator, shift or date. Board/table filters for those
 * fall back to a bounded client-side scan, the same tradeoff used on Work Orders/Capacity. */
export interface JobCardListParams {
  status?: string;
  work_order?: number;
  machine?: number;
  search?: string;
  page?: number;
  page_size?: number;
}

/* ---------- mock store (VITE_USE_MOCK_MASTERS=true) ----------
   Mock work orders are created with an empty `operations: []` (see api/requests.ts), so there
   is nothing for a mock release to turn into job cards — the board/list are correctly empty in
   demo mode. This mirrors the real backend's rule (`release_work_order` requires operations to
   exist) rather than inventing operations data no other mock page has. TODO: once the mock plan
   flow synthesizes operations, extend this store to create one JobCard per operation on release. */
const mockCards: JobCard[] = [];
const mockOutputs: ProductionOutput[] = [];
const replays = new Map<string, unknown>();
let cardSeq = 1;
let outputSeq = 1;
const clone = <T>(value: T): T => structuredClone(value);
const nowIso = () => new Date().toISOString();

export function registerMockJobCardsForRelease(wo: ProdWorkOrder) {
  wo.operations.forEach((op, index) => {
    mockCards.push({
      id: cardSeq++,
      number: `JC-${String(cardSeq).padStart(5, "0")}`,
      work_order: wo.id,
      operation: Number((op as { id?: number }).id ?? 0),
      planned_qty_base: wo.qty_base,
      machine: (op.planned_machine as number | null) ?? null,
      shift: null,
      operators: [],
      planned_start: op.planned_start,
      planned_end: op.planned_end,
      actual_start: null,
      actual_end: null,
      status: index === 0 ? "READY" : "PENDING",
      hold_reason: "",
      is_rework: false,
      rework_of: null,
      time_logs: [],
      version: 1,
    });
  });
}

function requireCard(id: number): JobCard {
  const row = mockCards.find((c) => c.id === id);
  if (!row) throw new ApiError(404, "The requested resource could not be found.", "not_found");
  return row;
}

function checkVersion(version: number, expected: number) {
  if (version !== expected)
    throw new ApiError(409, "This record was changed by someone else. Reload and try again.", "version_conflict");
}

function mockList(params: JobCardListParams): Paginated<JobCard> {
  const rows = mockCards.filter(
    (r) =>
      (!params.status || r.status === params.status) &&
      (!params.work_order || r.work_order === params.work_order) &&
      (!params.machine || r.machine === params.machine) &&
      (!params.search || r.number.toLowerCase().includes(params.search.toLowerCase())),
  );
  const pageSize = params.page_size ?? 50;
  const page = params.page ?? 1;
  const start = (page - 1) * pageSize;
  return {
    count: rows.length,
    next: start + pageSize < rows.length ? "x" : null,
    previous: page > 1 ? "x" : null,
    results: rows.slice(start, start + pageSize).map(clone),
  };
}

export const jobCardApi = {
  async list(params: JobCardListParams = {}): Promise<Paginated<JobCard>> {
    if (useMockProduction) return mockList(params);
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") query.set(key, String(value));
    return request<Paginated<JobCard>>(`${BASE}?${query}`);
  },

  async detail(id: number): Promise<JobCard> {
    if (useMockProduction) return clone(requireCard(id));
    return request<JobCard>(`${BASE}${id}/`);
  },

  async assign(
    id: number,
    data: { version: number; machine?: number | null; operators?: number[]; shift?: number | null },
    key: string,
  ): Promise<JobCard> {
    if (!useMockProduction) return request<JobCard>(`${BASE}${id}/assign/`, data, "POST", key);
    const scope = `assign/${id}/${key}`;
    if (replays.has(scope)) return clone(replays.get(scope) as JobCard);
    const row = requireCard(id);
    checkVersion(data.version, row.version);
    if (row.status === "RUNNING") throw new ApiError(409, "Cannot reassign a running job card.", "invalid_transition");
    if (data.machine !== undefined) row.machine = data.machine;
    if (data.operators !== undefined) row.operators = data.operators;
    if (data.shift !== undefined) row.shift = data.shift;
    row.version += 1;
    replays.set(scope, clone(row));
    return clone(row);
  },

  async start(id: number, data: { version: number }, key: string): Promise<JobCard> {
    if (!useMockProduction) return request<JobCard>(`${BASE}${id}/start/`, data, "POST", key);
    return mockTimeTransition(id, data, key, "start", "RUNNING", ["READY", "PAUSED"]);
  },

  async resume(id: number, data: { version: number }, key: string): Promise<JobCard> {
    if (!useMockProduction) return request<JobCard>(`${BASE}${id}/resume/`, data, "POST", key);
    return mockTimeTransition(id, data, key, "resume", "RUNNING", ["READY", "PAUSED"]);
  },

  async pause(id: number, data: { version: number; reason_code: number; note?: string }, key: string): Promise<JobCard> {
    if (!useMockProduction) return request<JobCard>(`${BASE}${id}/pause/`, data, "POST", key);
    const scope = `pause/${id}/${key}`;
    if (replays.has(scope)) return clone(replays.get(scope) as JobCard);
    const row = requireCard(id);
    checkVersion(data.version, row.version);
    if (row.status !== "RUNNING") throw new ApiError(409, "Only a running job card can be paused.", "invalid_transition");
    const log = row.time_logs.find((l) => !l.ended_at);
    if (log) log.ended_at = nowIso();
    row.hold_reason = data.note || "Paused";
    row.status = "PAUSED";
    row.version += 1;
    replays.set(scope, clone(row));
    return clone(row);
  },

  async complete(id: number, data: { version: number }, key: string): Promise<JobCard> {
    if (!useMockProduction) return request<JobCard>(`${BASE}${id}/complete/`, data, "POST", key);
    const scope = `complete/${id}/${key}`;
    if (replays.has(scope)) return clone(replays.get(scope) as JobCard);
    const row = requireCard(id);
    checkVersion(data.version, row.version);
    if (!["RUNNING", "PAUSED"].includes(row.status)) throw new ApiError(409, `Cannot complete a ${row.status} job card.`, "invalid_transition");
    const log = row.time_logs.find((l) => !l.ended_at);
    if (log) log.ended_at = nowIso();
    row.actual_end = nowIso();
    row.status = "DONE";
    row.version += 1;
    replays.set(scope, clone(row));
    return clone(row);
  },

  async cancel(id: number, data: { version: number; reason: string }, key: string): Promise<JobCard> {
    if (!useMockProduction) return request<JobCard>(`${BASE}${id}/cancel/`, data, "POST", key);
    const scope = `cancel/${id}/${key}`;
    if (replays.has(scope)) return clone(replays.get(scope) as JobCard);
    const row = requireCard(id);
    checkVersion(data.version, row.version);
    if (!["PENDING", "READY", "PAUSED"].includes(row.status)) throw new ApiError(409, `Cannot cancel a ${row.status} job card.`, "invalid_transition");
    row.status = "CANCELLED";
    row.version += 1;
    replays.set(scope, clone(row));
    return clone(row);
  },

  async recordOutput(
    id: number,
    data: {
      version: number;
      good?: string;
      rejected?: string;
      scrap?: string;
      shift?: number | null;
      rejected_reason?: number | null;
      scrap_reason?: number | null;
      note?: string;
    },
    key: string,
  ): Promise<ProductionOutput> {
    if (!useMockProduction) return request<ProductionOutput>(`${BASE}${id}/record-output/`, data, "POST", key);
    const scope = `record-output/${id}/${key}`;
    if (replays.has(scope)) return clone(replays.get(scope) as ProductionOutput);
    const row = requireCard(id);
    checkVersion(data.version, row.version);
    if (!["RUNNING", "PAUSED"].includes(row.status)) throw new ApiError(409, `Cannot record output on a ${row.status} job card.`, "invalid_transition");
    const total = Number(data.good ?? 0) + Number(data.rejected ?? 0) + Number(data.scrap ?? 0);
    if (total <= 0) throw new ApiError(400, "Record at least one unit of output.", "validation_error", { good: ["Record at least one unit of output."] });
    const output: ProductionOutput = {
      id: outputSeq++,
      job_card: id,
      shift: data.shift ?? null,
      good_base: String(data.good ?? 0),
      rejected_base: String(data.rejected ?? 0),
      scrap_base: String(data.scrap ?? 0),
      rejected_disposed_base: "0",
      rejected_reason: data.rejected_reason ?? null,
      scrap_reason: data.scrap_reason ?? null,
      note: data.note ?? "",
      is_correction: false,
      corrects: null,
      at: nowIso(),
      created_by: { id: 0, full_name: "Demo user" },
      version: 1,
    };
    mockOutputs.push(output);
    row.version += 1;
    replays.set(scope, clone(output));
    return clone(output);
  },
};

export const productionOutputApi = {
  /** `ProductionOutputViewSet.filterset_fields` covers `job_card`/`is_correction`. */
  async listForJobCard(jobCardId: number): Promise<ProductionOutput[]> {
    if (useMockProduction) return mockOutputs.filter((o) => o.job_card === jobCardId).map(clone);
    const result: ProductionOutput[] = [];
    for (let page = 1; ; page++) {
      const data = await request<Paginated<ProductionOutput>>(`${OUTPUT_BASE}?job_card=${jobCardId}&page=${page}&page_size=100`);
      result.push(...data.results);
      if (!data.next) return result;
    }
  },

  /** `ProductionOutputViewSet.filterset_fields` only covers `job_card`/`is_correction` — there is
   * no "rejected but not fully dispositioned" filter, no work-order/date/reason filter, and no
   * dedicated "pending rejections" endpoint. The Rejections queue page scans real entries
   * (`is_correction=false`) across pages, bounded at 1000 rows, and filters client-side. */
  async listPage(page: number): Promise<Paginated<ProductionOutput>> {
    if (useMockProduction) {
      const rows = mockOutputs.filter((o) => !o.is_correction);
      const pageSize = 100;
      const start = (page - 1) * pageSize;
      return {
        count: rows.length,
        next: start + pageSize < rows.length ? "x" : null,
        previous: page > 1 ? "x" : null,
        results: rows.slice(start, start + pageSize).map(clone),
      };
    }
    return request<Paginated<ProductionOutput>>(`${OUTPUT_BASE}?is_correction=false&page=${page}&page_size=100`);
  },

  /** `DisposeInput`: `reason` is free text on the real API (no ReasonCode FK) — the dialog still
   * offers a ReasonCode picker scoped to REWORK/SCRAP and sends the chosen code's label as this
   * string, so the UI matches the spec's "pick a reason" intent without inventing a field that
   * doesn't exist. One call disposes ONE action (REWORK or SCRAP); splitting a rejection into both
   * requires two sequential calls, each with its own Idempotency-Key. */
  async dispose(
    id: number,
    data: { version: number; qty: string; action: "REWORK" | "SCRAP"; reason: string; rework_operation?: number | null; location?: number | null },
    key: string,
  ): Promise<ProductionOutput> {
    if (!useMockProduction) return request<ProductionOutput>(`${OUTPUT_BASE}${id}/dispose/`, data, "POST", key);
    const scope = `dispose/${id}/${key}`;
    if (replays.has(scope)) return clone(replays.get(scope) as ProductionOutput);
    const original = mockOutputs.find((o) => o.id === id);
    if (!original) throw new ApiError(404, "The requested resource could not be found.", "not_found");
    checkVersion(data.version, original.version);
    const remaining = Number(original.rejected_base) - Number(original.rejected_disposed_base);
    const qty = Number(data.qty);
    if (qty > remaining) throw new ApiError(400, `Only ${remaining} base units are awaiting disposition.`, "validation_error", { qty: [`Only ${remaining} base units are awaiting disposition.`] });
    original.rejected_disposed_base = String(Number(original.rejected_disposed_base) + qty);
    original.version += 1;
    if (data.action === "REWORK") {
      mockCards.push({
        id: cardSeq++,
        number: `JC-${String(cardSeq).padStart(5, "0")}`,
        work_order: 0,
        operation: data.rework_operation ?? 0,
        planned_qty_base: data.qty,
        machine: null,
        shift: null,
        operators: [],
        planned_start: null,
        planned_end: null,
        actual_start: null,
        actual_end: null,
        status: "READY",
        hold_reason: data.reason,
        is_rework: true,
        rework_of: original.job_card,
        time_logs: [],
        version: 1,
      });
    }
    replays.set(scope, clone(original));
    return clone(original);
  },

  async correct(id: number, data: { version: number; reason: string }, key: string): Promise<ProductionOutput> {
    if (!useMockProduction) return request<ProductionOutput>(`${OUTPUT_BASE}${id}/correct/`, data, "POST", key);
    const scope = `correct/${id}/${key}`;
    if (replays.has(scope)) return clone(replays.get(scope) as ProductionOutput);
    const original = mockOutputs.find((o) => o.id === id);
    if (!original) throw new ApiError(404, "The requested resource could not be found.", "not_found");
    checkVersion(data.version, original.version);
    const correction: ProductionOutput = {
      ...clone(original),
      id: outputSeq++,
      good_base: String(-Number(original.good_base)),
      rejected_base: String(-Number(original.rejected_base)),
      scrap_base: String(-Number(original.scrap_base)),
      is_correction: true,
      corrects: original.id,
      note: data.reason,
      at: nowIso(),
      version: 1,
    };
    mockOutputs.push(correction);
    original.version += 1;
    replays.set(scope, clone(correction));
    return clone(correction);
  },
};

function mockTimeTransition(
  id: number,
  data: { version: number },
  key: string,
  action: string,
  to: JobCard["status"],
  from: JobCard["status"][],
): JobCard {
  const scope = `${action}/${id}/${key}`;
  if (replays.has(scope)) return clone(replays.get(scope) as JobCard);
  const row = requireCard(id);
  checkVersion(data.version, row.version);
  if (!from.includes(row.status)) throw new ApiError(409, `Cannot ${action} a ${row.status} job card.`, "invalid_transition");
  const log: JobCardTimeLogEntry = { id: row.time_logs.length + 1, started_at: nowIso(), ended_at: null };
  row.time_logs.push(log);
  if (!row.actual_start) row.actual_start = nowIso();
  row.status = to;
  row.version += 1;
  replays.set(scope, clone(row));
  return clone(row);
}
