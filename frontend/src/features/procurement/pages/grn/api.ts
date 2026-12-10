/** GRNs and purchase returns: `/api/v1/purchase/grns/…` and `/returns/…`. */
import { apiRequest, ApiError as HttpError } from "../../../../shared/auth/api";
import { ApiError, type ListParams } from "../../api/http";
import type { Paginated } from "../../types";

export type GrnTab = "READY" | "POSTED";

export interface GrnRow {
  id: string; number: string; inspection_number: string; receipt_number: string; po_number: string; supplier: string;
  items: string[]; tab: GrnTab; posted_at: string | null; inspected_at: string | null;
}
export interface GrnPreview {
  line: number; sku: string; uom: string; qty: number; avg_cost: number; new_avg_cost: number; po_balance: number;
  locks: { mr: string; qty: number; short: number }[]; free: number;
}
export interface Grn extends Omit<GrnRow, "id"> {
  status: "DRAFT" | "POSTED"; version: number; location: string; location_name: string;
  locations: { code: string; name: string }[]; posted_by: string; invoice_match_status: "PENDING";
  lines: { id: number; sku: string; name: string; qty: number; uom: string; batch: string; unit_cost: number }[];
  preview: GrnPreview[];
  locks: { mr: string; line: string; sku: string; qty: number; uom: string; reservation: string; mr_status: string }[];
  returns: { number: string; status: "DRAFT" | "POSTED" }[];
  chain: { kind: "MR" | "PR" | "RFQ" | "PO" | "RCV" | "QI" | "GRN"; number: string }[];
  actions: "post"[];
}
export interface PurchaseReturn {
  number: string; status: "DRAFT" | "POSTED"; version: number; supplier: string; po_number: string;
  receipt_number: string; inspection_number: string; sku: string; name: string; qty: number; uom: string; batch: string;
  reason: string; posted_at: string | null; posted_by: string; actions: "post"[];
}

async function call<T>(path: string, body?: unknown, method?: "PUT"): Promise<T> {
  try {
    return await apiRequest<T>(`/api/v1/purchase/${path}`, body, method);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    const status = e.status === 409 && e.code !== "version_conflict" ? 400 : e.status;
    throw new ApiError(status, e.message);
  }
}
const grn = (number: string, action = "") => `grns/${encodeURIComponent(number)}/${action}`;
const ret = (number: string, action = "") => `returns/${encodeURIComponent(number)}/${action}`;

export const grnApi = {
  queue: async (params: ListParams = {}): Promise<Paginated<GrnRow>> => {
    const q = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") q.set(key, String(value));
    const page = await call<Paginated<GrnRow>>(`grns/?${q}`);
    return { ...page, results: page.results.map((r) => ({ ...r, id: r.inspection_number })) };
  },
  counts: () => call<Record<string, number>>("grns/counts/"),
  get: (number: string) => call<Grn>(grn(number)),
  create: (inspection_number: string) => call<Grn>("grns/", { inspection_number }),
  setLocation: (number: string, version: number, location: string) => call<Grn>(grn(number), { version, location }, "PUT"),
  post: (number: string, version: number) => call<Grn>(grn(number, "post/"), { version }),
  getReturn: (number: string) => call<PurchaseReturn>(ret(number)),
  postReturn: (number: string, version: number) => call<PurchaseReturn>(ret(number, "post/"), { version }),
};
