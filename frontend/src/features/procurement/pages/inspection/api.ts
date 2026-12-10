/** Inspections: `/api/v1/purchase/inspections/…`. */
import { apiRequest, ApiError as HttpError } from "../../../../shared/auth/api";
import { ApiError, type ListParams } from "../../api/http";
import type { Paginated } from "../../types";

export type QueueTab = "PENDING" | "ON_HOLD" | "COMPLETED";
export type Result = "PASS" | "PARTIAL" | "FAIL";

export interface QueueRow {
  id: string; receipt_number: string; number: string; po_number: string; supplier: string; items: string[];
  received_at: string; received_by: string; tab: QueueTab; result: Result | "";
}
export interface Check { parameter: number; name: string; unit: string; min: number | null; max: number | null; value: number | null; passed: boolean | null }
export interface InspectionLine {
  id: number; sku: string; name: string; received: number; uom: string; batch: string; qty_accepted: number;
  qty_rejected: number; qty_hold: number; mtc_attached: boolean; reason: string; checks: Check[]; returns: string[];
}
export interface Inspection {
  number: string; receipt_number: string; po_number: string; supplier: string; received_by: string;
  status: "DRAFT" | "COMPLETED"; result: Result | ""; tab: QueueTab; inspector: string; inspected_at: string | null;
  version: number; lines: InspectionLine[]; events: { id: string; action: string; note: string; by: string; at: string }[];
  actions: ("edit" | "complete" | "resolve")[]; blocked: string;
}
export interface LineInput {
  id: number; qty_accepted: string; qty_rejected: string; qty_hold: string; mtc_attached: boolean; reason: string;
  results: { parameter: number; value: string | null }[];
}
export interface HoldInput { id: number; qty_accepted: string; qty_rejected: string; reason: string }

async function call<T>(path: string, body?: unknown, method?: "PUT"): Promise<T> {
  try {
    return await apiRequest<T>(`/api/v1/purchase/inspections/${path}`, body, method);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    const status = e.status === 409 && e.code !== "version_conflict" ? 400 : e.status;
    throw new ApiError(status, e.message);
  }
}
const one = (number: string, action = "") => `${encodeURIComponent(number)}/${action}`;

export const inspectionApi = {
  queue: async (params: ListParams = {}): Promise<Paginated<QueueRow>> => {
    const q = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") q.set(key, String(value));
    const page = await call<Paginated<QueueRow>>(`?${q}`);
    return { ...page, results: page.results.map((r) => ({ ...r, id: r.receipt_number })) };
  },
  counts: () => call<Record<string, number>>("counts/"),
  get: (number: string) => call<Inspection>(one(number)),
  start: (receipt_number: string) => call<Inspection>("", { receipt_number }),
  save: (number: string, version: number, lines: LineInput[]) => call<Inspection>(one(number), { version, lines }, "PUT"),
  complete: (number: string, version: number) => call<Inspection>(one(number, "complete/"), { version }),
  resolve: (number: string, version: number, lines: HoldInput[]) => call<Inspection>(one(number, "resolve-hold/"), { version, lines }),
};
