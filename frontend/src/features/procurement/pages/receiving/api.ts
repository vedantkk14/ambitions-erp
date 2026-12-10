/** Material receipts: `/api/v1/purchase/receipts/…`. */
import { apiRequest, ApiError as HttpError } from "../../../../shared/auth/api";
import { ApiError, type ListParams } from "../../api/http";
import type { Paginated } from "../../types";

export type ReceiptStatus = "DRAFT" | "POSTED" | "CANCELLED";
export type ReceiptTab = "DRAFT" | "PENDING" | "INSPECTED" | "CANCELLED";

export interface ReceiptRow {
  id: string; number: string; po_number: string; supplier: string; supplier_dn_no: string; status: ReceiptStatus;
  inspection_status: string; tab: ReceiptTab; received_at: string; received_by: string; items: string[]; version: number;
}
export interface ReceiptLine {
  id: number; po_line: number; sku: string; name: string; qty: number; purchase_uom: string; stock_qty: number;
  stock_uom: string; batch: string; batch_tracked: boolean; packages: number | null; net_weight: number | null; remarks: string;
}
export interface Receipt extends ReceiptRow {
  inspection: { number: string; status: "DRAFT" | "COMPLETED"; result: "PASS" | "PARTIAL" | "FAIL" | ""; accepted: number; rejected: number; hold: number } | null;
  vehicle_no: string; driver: string; over_reason: string; cancel_reason: string; location: string; lines: ReceiptLine[];
  events: { id: string; action: string; note: string; by: string; at: string }[];
  actions: ("edit" | "post" | "cancel")[]; warnings: string[];
}
export interface OpenOrderLine {
  po_line: number; sku: string; name: string; purchase_uom: string; conversion: number; stock_uom: string;
  ordered: number; balance: number; batch_tracked: boolean;
}
export interface OpenOrder { number: string; supplier: string; expected_delivery: string | null; lines: OpenOrderLine[] }
export interface ReceiptInput {
  supplier_dn_no: string; vehicle_no: string; driver: string; over_reason: string;
  lines: { po_line: number; qty: string; batch: string; packages: number | null; net_weight: string | null; remarks: string }[];
}

async function call<T>(path: string, body?: unknown, method?: "PUT"): Promise<T> {
  try {
    return await apiRequest<T>(`/api/v1/purchase/receipts/${path}`, body, method);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    const status = e.status === 409 && e.code !== "version_conflict" ? 400 : e.status;
    throw new ApiError(status, e.message);
  }
}
const one = (number: string, action = "") => `${encodeURIComponent(number)}/${action}`;

export const receiptApi = {
  list: async (params: ListParams = {}): Promise<Paginated<ReceiptRow>> => {
    const q = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") q.set(key, String(value));
    const page = await call<Paginated<ReceiptRow>>(`?${q}`);
    return { ...page, results: page.results.map((r) => ({ ...r, id: r.number })) };
  },
  counts: () => call<Record<string, number>>("counts/"),
  openOrders: () => call<OpenOrder[]>("open-orders/"),
  get: (number: string) => call<Receipt>(one(number)),
  create: (po_number: string, body: ReceiptInput) => call<Receipt>("", { po_number, ...body }),
  update: (number: string, version: number, body: ReceiptInput) => call<Receipt>(one(number), { version, ...body }, "PUT"),
  post: (number: string, version: number) => call<Receipt>(one(number, "post/"), { version }),
  cancel: (number: string, version: number, reason: string) => call<Receipt>(one(number, "cancel/"), { version, reason }),
};
