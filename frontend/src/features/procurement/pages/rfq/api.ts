/** RFQs and quotes: `/api/v1/purchase/…`. */
import { apiRequest, ApiError as HttpError } from "../../../../shared/auth/api";
import { ApiError, type ListParams } from "../../api/http";
import type { Paginated } from "../../types";

export type RfqStatus = "DRAFT" | "SENT" | "PARTLY_RECEIVED" | "ALL_RECEIVED" | "EVALUATED" | "CLOSED" | "CANCELLED";
export type EntryStatus = "PENDING" | "SENT" | "RECEIVED" | "NO_RESPONSE" | "EXPIRED" | "DECLINED";

export interface RfqRow {
  id: string; number: string; title: string; status: RfqStatus; reply_by: string; overdue: boolean; items: string[];
  suppliers: string[]; replied: number; created_by: string; created_at: string; version: number;
}
export interface RfqLine { id: number; item_ref: string; sku: string; name: string; qty: number; uom: string; required_by: string | null; pr_number: string; sources: string[] }
export interface QuoteLine { rfq_line: number; can_supply: boolean; unit_price: number | null; quoted_uom?: string; conversion?: number | null; lead_time_days: number | null; remarks: string }
export interface Entry {
  id: number; code: string; name: string; supplier_status: string; email: string; status: EntryStatus; sent_at: string | null;
  reminders_sent: number; entry_method: string; entered_by: string; quote_ref: string; quote_date: string | null;
  valid_until: string | null; currency: string; payment_terms: string; delivery_terms: string; attachment_name: string;
  lead_time_days: number; item_lead_times: Record<string, number>; quotes: QuoteLine[];
}
export interface Rfq extends RfqRow {
  terms: string; delivery_location: string; lines: RfqLine[]; entries: Entry[];
  events: { id: string; action: string; note: string; by: string; at: string }[];
  selected: { supplier_name: string; lines: { sku: string; qty: number; uom: string; total_aed: number }[] }[];
  actions: ("send" | "chase" | "quote" | "select" | "cancel")[]; warnings: string[];
}
export interface Offer {
  rfq_supplier: number; can_supply: boolean; eligible: boolean; unit_price: number | null; currency: string; quoted_uom: string;
  price_aed: number | null; total_aed: number | null; lead_time_days: number | null; expected_delivery: string | null;
  late_by_days: number; remarks: string; lowest: boolean; fastest: boolean; recommended: boolean;
}
export interface Compare {
  suppliers: { rfq_supplier: number; name: string; status: EntryStatus; supplier_status: string; currency: string; total_aed: number; lines_quoted: number }[];
  lines: { rfq_line: number; sku: string; name: string; qty: number; uom: string; required_by: string | null; offers: Offer[]; selections: { rfq_supplier: number; qty: number; reason: string }[] }[];
}
export interface OpenLine { line_id: number; pr_number: string; item_ref: string; sku: string; name: string; qty: number; uom: string; required_by: string | null; priority: string }
export interface SupplierOption { id: number; code: string; name: string; country: string; email: string; currency: string; lead_time_days: number; on_hold: boolean; preferred: boolean; items: string[] }
export interface Overview { status_counts: Record<string, number>; awaiting: number; ready: number; overdue: number; suppliers: string[] }
export interface RowError { row: number; error: string }
export interface Selection { rfq_line: number; rfq_supplier: number; qty: number; reason: string }
export interface FilePayload { name: string; content: string }

const BASE = "/api/v1/purchase/";

export class RfqError extends ApiError {
  constructor(status: number, message: string, public rows: RowError[] = []) { super(status, message); }
}
async function call<T>(path: string, body?: unknown): Promise<T> {
  try {
    return await apiRequest<T>(`${BASE}${path}`, body);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    const status = e.status === 409 && e.code !== "version_conflict" ? 400 : e.status;
    throw new RfqError(status, e.message, (e.details as { rows?: RowError[] } | undefined)?.rows);
  }
}
const query = (params: ListParams) => {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") q.set(key, String(value));
  const text = q.toString();
  return text ? `?${text}` : "";
};
const one = (number: string, action = "") => `rfqs/${encodeURIComponent(number)}/${action}`;
const sup = (number: string, entry: number, action: string) => one(number, `suppliers/${entry}/${action}/`);

export const rfqApi = {
  list: async (params: ListParams = {}): Promise<Paginated<RfqRow>> => {
    const page = await call<Paginated<RfqRow>>(`rfqs/${query(params)}`);
    return { ...page, results: page.results.map((r) => ({ ...r, id: r.number })) };
  },
  overview: (params: ListParams = {}) => call<Overview>(`rfqs/overview/${query({ ...params, status: undefined })}`),
  openLines: () => call<OpenLine[]>("rfqs/pr-lines/"),
  suppliers: (itemRefs: string[]) => call<SupplierOption[]>(`rfqs/supplier-options/${query({ items: itemRefs.join(",") })}`),
  create: (body: { pr_line_ids: number[]; title: string; reply_by: string; delivery_location: string; terms: string }) => call<Rfq>("rfqs/", body),
  get: (number: string) => call<Rfq>(one(number)),
  compare: (number: string) => call<Compare>(one(number, "compare/")),
  send: (number: string, version: number, ids: number[]) => call<Rfq>(one(number, "send/"), { version, supplier_ids: ids }),
  select: (number: string, version: number, selections: Selection[]) => call<Rfq>(one(number, "select/"), { version, selections }),
  selectRecommended: (number: string, version: number, reason: string) => call<Rfq>(one(number, "select-recommended/"), { version, reason }),
  cancel: (number: string, version: number) => call<Rfq>(one(number, "cancel/"), { version }),
  quote: (number: string, entry: number, body: unknown) => call<Rfq>(sup(number, entry, "quote"), body),
  importExcel: (number: string, entry: number, version: number, file: FilePayload) => call<Rfq>(sup(number, entry, "import"), { version, file }),
  chase: (number: string, entry: number, action: "remind" | "no-response" | "decline", version: number) => call<Rfq>(sup(number, entry, action), { version }),
  download: async (number: string, entry: number, kind: "pdf" | "template" | "attachment") => {
    const file = await call<{ name: string; content_type: string; content: string }>(sup(number, entry, `files/${kind}`));
    const bytes = Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: file.content_type }));
    Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
    URL.revokeObjectURL(url);
  },
};

export const readFile = (file: File) =>
  new Promise<FilePayload>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, content: String(reader.result).split(",")[1] ?? "" });
    reader.onerror = () => reject(new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });
