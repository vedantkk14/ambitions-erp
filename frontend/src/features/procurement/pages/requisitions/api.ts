/** Purchase requisitions: `/api/v1/purchase/…`. */
import { apiRequest, ApiError as HttpError } from "../../../../shared/auth/api";
import { ApiError, type ListParams } from "../../api/http";
import type { Paginated } from "../../types";

export type PrStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED" | "PARTIALLY_ORDERED" | "ORDERED" | "CLOSED" | "CANCELLED";
export type PrSource = "SHORTAGE" | "LOW_STOCK" | "MANUAL" | "REQUESTED";
export type PrPriority = "Normal" | "High" | "Urgent";
export type PrAction = "edit" | "submit" | "approve" | "reject" | "cancel" | "recheck";

export interface PrRow {
  id: string; number: string; status: PrStatus; priority: PrPriority; department: string; purpose: string;
  requested_by: string; required_by: string | null; est_total: number; line_count: number; items: string[];
  created_at: string; version: number;
}
export interface PrLine {
  id: number; item_ref: string; sku: string; name: string; qty: number; uom: string; required_by: string | null;
  est_rate: number | null; est_amount: number | null; source: PrSource; shortage_qty: number;
  shortages: { shortage_id: string; source_id: string; qty: number }[]; notes: string; rfq_number?: string;
}
export interface Requisition extends PrRow {
  lines: PrLine[];
  events: { id: string; action: string; note: string; by: string; at: string }[];
  reject_reason: string; submitted_by: string; submitted_at: string | null; approved_by: string; approved_at: string | null;
  actions: PrAction[]; approval_block: string;
}
export interface LineInput {
  id?: number; item_ref: string; qty: number; required_by: string | null; est_rate: number | null;
  source?: "LOW_STOCK" | "MANUAL"; notes?: string;
}
export interface HeaderInput { department: string; purpose: string; priority: PrPriority }
export interface StockItem { item_ref: string; sku: string; name: string; uom: string; on_hand: number; locked: number; available: number }
export interface LowStock {
  item_ref: string; sku: string; name: string; uom: string; available: number; on_order: number;
  reorder_level: number; max_level: number | null; qty: number;
}
export interface ProposedLine { item_ref: string; sku: string; name: string; uom: string; qty: number; required_by: string | null; sources: string[] }
export interface Recheck { line_id: number; sku: string; uom: string; qty: number; shortage: number; available: number; lockable: number }
export interface Overview { status_counts: Record<string, number>; est_value: number; requesters: string[] }
export interface DraftSource { source_type: string; source_id: string; source_line_id: string; qty: number }
export interface DraftLine {
  id: number; number: string; status: PrStatus; version: number; item_ref: string; sku: string; name: string;
  qty: number; uom: string; required_by: string | null; sources: DraftSource[];
}

const BASE = "/api/v1/purchase/";

/** Forms and banners understand the procurement `ApiError`; only a stale version is a conflict. */
async function call<T>(path: string, body?: unknown, method?: string): Promise<T> {
  try {
    return await apiRequest<T>(`${BASE}${path}`, body, method);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    const status = e.status === 409 && e.code !== "version_conflict" ? 400 : e.status;
    throw new ApiError(status, e.message);
  }
}
const query = (params: ListParams) => {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") q.set(key, String(value));
  const text = q.toString();
  return text ? `?${text}` : "";
};
const one = (number: string, action = "") => `requisitions/${encodeURIComponent(number)}/${action}`;

export const requisitionsApi = {
  list: async (params: ListParams = {}): Promise<Paginated<PrRow>> => {
    const page = await call<Paginated<PrRow>>(`requisitions/${query(params)}`);
    return { ...page, results: page.results.map((r) => ({ ...r, id: r.number })) };
  },
  overview: (params: ListParams = {}) => call<Overview>(`requisitions/overview/${query({ ...params, status: undefined })}`),
  get: (number: string) => call<Requisition>(one(number)),
  create: (header: HeaderInput, lines: LineInput[]) => call<Requisition>("requisitions/", { ...header, lines }),
  update: (number: string, version: number, header: HeaderInput, lines: LineInput[]) =>
    call<Requisition>(one(number), { ...header, version, lines }, "PUT"),
  preview: (ids: string[]) => call<ProposedLine[]>(`requisitions/from-shortages/?ids=${ids.join(",")}`),
  fromShortages: (ids: string[]) => call<Requisition>("requisitions/from-shortages/", { shortage_ids: ids.map(Number) }),
  act: (number: string, action: "submit" | "approve" | "cancel", version: number) => call<Requisition>(one(number, `${action}/`), { version }),
  reject: (number: string, version: number, reason: string) => call<Requisition>(one(number, "reject/"), { version, reason }),
  recheck: (number: string) => call<Recheck[]>(one(number, "recheck/")),
  lockInstead: (number: string, version: number, lineId: number) => call<Requisition>(one(number, "lock-instead/"), { version, line_id: lineId }),
  items: () => call<StockItem[]>("items/"),
  lowStock: () => call<LowStock[]>("low-stock/"),
  drafts: () => call<DraftLine[]>("requisitions/drafts/"),
  approveDraft: (number: string, version: number) => call<Requisition>(one(number, "draft-approve/"), { version }),
  rejectDraft: (number: string, version: number, reason: string) => call<Requisition>(one(number, "draft-reject/"), { version, reason }),
  mergeDrafts: (lineIds: number[]) => call<Requisition>("requisitions/drafts/merge/", { line_ids: lineIds }),
};
