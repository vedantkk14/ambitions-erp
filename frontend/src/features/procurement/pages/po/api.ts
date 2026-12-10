/** Purchase orders: `/api/v1/purchase/purchase-orders/…`. Money is in minor units. */
import { apiRequest, ApiError as HttpError } from "../../../../shared/auth/api";
import { tokenStore } from "../../../../shared/auth/tokenStore";
import { ApiError, type ListParams } from "../../api/http";
import type { Paginated } from "../../types";

export type PoStatus =
  | "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "SENT" | "PARTIALLY_RECEIVED"
  | "RECEIVED" | "CLOSED" | "SHORT_CLOSED" | "CANCELLED";
export type VatCode = "VAT5" | "ZERO" | "REVERSE_CHARGE";
export type PoAction = "edit" | "submit" | "approve" | "reject" | "send" | "amend" | "cancel" | "short_close";

export interface PoRow {
  id: string; number: string; supplier: string; supplier_code: string; buyer: string; status: PoStatus;
  currency: string; total: number; total_aed: number; expected_delivery: string | null; overdue: boolean;
  items: string[]; rfq: string; direct: boolean; revision_no: number; created_at: string; version: number;
}
export interface PoLine {
  id: number; sku: string; name: string; item_ref: string; supplier_item_code: string; qty: number;
  purchase_uom: string; conversion: number; stock_qty: number; stock_uom: string; unit_price: number;
  discount_pct: number; vat_code: VatCode; net_amount: number; vat_amount: number; line_total: number;
  required_by: string | null; expected_delivery: string | null; late_by_days: number; qty_received: number;
  qty_closed: number; qty_rejected: number; qty_balance: number; price_jump: number; over_reason: string; pr_number: string; sources: string[];
}
export interface Po extends PoRow {
  payment_terms: string; delivery_terms: string; delivery_location: string; delivery_location_code: string;
  notes: string; other_charges: number; subtotal: number; discount_total: number; vat_total: number;
  fx_rate_to_aed: number; direct_reason: string; reject_reason: string; cancel_reason: string;
  short_close_reason: string; submitted_by: string; approved_by: string; approved_at: string | null;
  sent_at: string | null; approval_block: string; approval_limit_aed: number; lines: PoLine[];
  events: { id: string; action: string; note: string; by: string; at: string }[];
  actions: PoAction[]; warnings: string[]; send_warnings?: string[];
}
export interface Revision { revision_no: number; changed_by: string; changed_at: string; summary: string; changes: string[] }
export interface PoOverview { status_counts: Record<string, number>; pending_approval: number; awaiting_delivery: number; overdue: number; open_value_aed: number }
export interface PreviewGroup {
  supplier_code: string; supplier_name: string; currency: string; payment_terms: string; delivery_terms: string;
  quote_ref: string; total_aed: number;
  lines: { sku: string; qty: number; uom: string; price_aed: number; total_aed: number; expected_delivery: string | null }[];
}
export interface LineEdit { id: number; qty?: string; unit_price?: number; discount_pct?: string; vat_code?: VatCode; expected_delivery?: string | null; over_reason?: string }
export interface PoEdit {
  version: number; payment_terms: string; delivery_terms: string; delivery_location: string;
  expected_delivery: string | null; notes: string; other_charges: number; lines: LineEdit[];
}

const BASE = "/api/v1/purchase/";

async function call<T>(path: string, body?: unknown, method?: "PUT"): Promise<T> {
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
const one = (number: string, action = "") => `purchase-orders/${encodeURIComponent(number)}/${action}`;

export const poApi = {
  list: async (params: ListParams = {}): Promise<Paginated<PoRow>> => {
    const page = await call<Paginated<PoRow>>(`purchase-orders/${query(params)}`);
    return { ...page, results: page.results.map((r) => ({ ...r, id: r.number })) };
  },
  overview: (params: ListParams = {}) => call<PoOverview>(`purchase-orders/overview/${query({ ...params, status: undefined })}`),
  get: (number: string) => call<Po>(one(number)),
  revisions: (number: string) => call<Revision[]>(one(number, "revisions/")),
  update: (number: string, body: PoEdit) => call<Po>(one(number), body, "PUT"),
  amend: (number: string, body: PoEdit & { reason: string }) => call<Po>(one(number, "amend/"), body),
  act: (number: string, action: "submit" | "approve" | "send", version: number) => call<Po>(one(number, `${action}/`), { version }),
  actWithReason: (number: string, action: "reject" | "cancel" | "short-close", version: number, reason: string) =>
    call<Po>(one(number, `${action}/`), { version, reason }),
  preview: (rfq: string) => call<PreviewGroup[]>(`rfqs/${encodeURIComponent(rfq)}/po-preview/`),
  createFromRfq: (rfq: string, version: number) => call<{ orders: PoRow[] }>(`rfqs/${encodeURIComponent(rfq)}/create-pos/`, { version }),
  direct: (body: { pr_line_ids: number[]; supplier: string; reason: string }) => call<Po>("purchase-orders/direct/", body),
};

/** The signed-in user's real permission (the server checks again). */
export const allowed = (code: string) => !!tokenStore.user()?.permissions.includes(code);
