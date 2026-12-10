import { apiRequest } from "../../../shared/auth/api";
import type { Paginated } from "../../../api/http";
import { useMockProduction } from "./engineering";
import type { QCInspectionRow } from "../types";

const WO_BASE = "/api/v1/production/work-orders/";
const QC_BASE = "/api/v1/production/qc-inspections/";

function request<T>(path: string, body?: unknown, method?: string, key?: string): Promise<T> {
  return apiRequest<T>(path, body, method, undefined, key ? { "Idempotency-Key": key } : undefined);
}

export interface QCListParams {
  work_order?: number;
  status?: string;
  page?: number;
  page_size?: number;
}

/* ---------- mock store (VITE_USE_MOCK_MASTERS=true) ----------
   Mock work orders are created with empty `operations: []` (see api/requests.ts), so there is never
   any production output or pending QC in demo mode — this store exists only so the create/complete
   calls have somewhere consistent to land if a future mock-plan flow starts synthesizing operations. */
const mockInspections: QCInspectionRow[] = [];
let seq = 1;
const clone = <T>(value: T): T => structuredClone(value);
const replays = new Map<string, unknown>();

export const qcApi = {
  async list(params: QCListParams = {}): Promise<Paginated<QCInspectionRow>> {
    if (useMockProduction) {
      const rows = mockInspections.filter(
        (r) => (!params.work_order || r.work_order === params.work_order) && (!params.status || r.status === params.status),
      );
      return { count: rows.length, next: null, previous: null, results: rows.map(clone) };
    }
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") query.set(key, String(value));
    return request<Paginated<QCInspectionRow>>(`${QC_BASE}?${query}`);
  },

  async detail(id: number): Promise<QCInspectionRow> {
    if (useMockProduction) {
      const row = mockInspections.find((r) => r.id === id);
      if (!row) throw new Error("Inspection not found");
      return clone(row);
    }
    return request<QCInspectionRow>(`${QC_BASE}${id}/`);
  },

  async create(workOrderId: number, data: { version: number; qty: string }, key: string): Promise<QCInspectionRow> {
    if (!useMockProduction) return request<QCInspectionRow>(`${WO_BASE}${workOrderId}/create-qc-inspection/`, data, "POST", key);
    const scope = `qc-create/${workOrderId}/${key}`;
    if (replays.has(scope)) return clone(replays.get(scope) as QCInspectionRow);
    const row: QCInspectionRow = {
      id: seq++,
      number: `QC-${String(seq).padStart(5, "0")}`,
      work_order: workOrderId,
      qty_base: data.qty,
      accepted_base: "0",
      rework_base: "0",
      scrap_base: "0",
      status: "DRAFT",
      inspector: 0,
      override_reason: "",
      at: null,
      results: [],
      version: 1,
    };
    mockInspections.push(row);
    replays.set(scope, clone(row));
    return clone(row);
  },

  /** `complete_qc_inspection` takes ONE call with the full checklist results plus the
   * accepted/rework/scrap split — unlike rejection disposition, this is not split across
   * sequential requests (confirmed in output_serializers.py / services/qc.py). */
  async complete(
    id: number,
    data: {
      version: number;
      results: { result_id: number; value?: string; passed: boolean }[];
      accepted?: string;
      rework?: string;
      scrap?: string;
      rework_operation?: number | null;
      scrap_reason?: number | null;
      override_reason?: string;
      location?: number | null;
    },
    key: string,
  ): Promise<QCInspectionRow> {
    if (!useMockProduction) return request<QCInspectionRow>(`${QC_BASE}${id}/complete/`, data, "POST", key);
    const scope = `qc-complete/${id}/${key}`;
    if (replays.has(scope)) return clone(replays.get(scope) as QCInspectionRow);
    const row = mockInspections.find((r) => r.id === id);
    if (!row) throw new Error("Inspection not found");
    row.status = "COMPLETED";
    row.accepted_base = data.accepted ?? "0";
    row.rework_base = data.rework ?? "0";
    row.scrap_base = data.scrap ?? "0";
    row.override_reason = data.override_reason ?? "";
    row.at = new Date().toISOString();
    row.version += 1;
    replays.set(scope, clone(row));
    return clone(row);
  },
};
