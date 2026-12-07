import { ApiError, http } from "./http";
import {
  quotationListSchema, quotationLookupsSchema, quotationRevisionSchema, quotationSchema, quotationSummarySchema,
  type QuotationForm, type QuotationListParams, type ServerQuotationAction, type LostReason,
} from "../types/quotation";
import type { SessionUser } from "../lib/permissions";

// Real Django endpoints under /api/v1/sales/quotations/. The server reads the acting
// user from the headers added in http.ts, so the `user` arguments are not sent.

const BASE = "/api/v1/sales/quotations/";
const one = (id: string, suffix = "") => {
  if (!/^\d+$/.test(id)) throw new ApiError(404, "This quotation doesn't exist.", "not_found");
  return `${BASE}${id}/${suffix}`;
};
const doc = async (request: Promise<unknown>) => quotationSchema.parse(await request);

/** Turns DRF field errors into one readable sentence. */
function readable(error: unknown): never {
  if (error instanceof ApiError && error.code === "validation_error") {
    const first = (value: unknown, path: string): string => {
      if (typeof value === "string") return `${path}: ${value}`;
      for (const [key, child] of Object.entries((value ?? {}) as Record<string, unknown>)) {
        const found = first(child, Array.isArray(value) ? path : key);
        if (found) return found;
      }
      return "";
    };
    throw new ApiError(error.status, first(error.details, "") || error.message, error.code, error.details);
  }
  throw error;
}

export const listQuotations = async (params: QuotationListParams) =>
  quotationListSchema.parse(await http(BASE, { query: { ...params } }));
export const getQuotationSummary = async () => quotationSummarySchema.parse(await http(`${BASE}summary/`));
export const getQuotation = async (id: string) => doc(http(one(id)));
export const getQuotationRevisions = async (number: string) => {
  const found = quotationListSchema.parse(await http(BASE, { query: { q: number } })).results.find((r) => r.number === number);
  return found ? quotationRevisionSchema.array().parse(await http(one(found.id, "revisions/"))) : [];
};
export const getQuotationLookups = async () => quotationLookupsSchema.parse(await http(`${BASE}lookups/`));

export const saveQuotation = async (input: { id?: string; version?: number; form: QuotationForm; submit: boolean; user: SessionUser }) =>
  doc(
    http(input.id ? one(input.id) : BASE, {
      method: input.id ? "PUT" : "POST",
      body: { ...input.form, submit: input.submit, version: input.version },
    }),
  ).catch(readable);

export const quotationAction = async (
  id: string,
  input: { action: ServerQuotationAction; user: SessionUser; reason?: LostReason; note?: string },
) => doc(http(one(id, "action/"), { method: "POST", body: { action: input.action, reason: input.reason, note: input.note } }));

export const getLatestQuotationRevision = (id: string) =>
  http<{ id: string; number: string; revision: number }>(one(id, "latest/"));
export const convertibleQuotation = async (id: string) => doc(http(one(id, "convertible/")));
export const linkQuotationToSalesOrder = async (quoteId: string, order: { id: string; number: string }) => {
  await http(one(quoteId, "link-order/"), { method: "POST", body: { salesOrderId: order.id, salesOrderRef: order.number } });
};
/** The simulated concurrent edit only exists in the mock. */
export const simulateExternalEdit = async (_id: string) => {};

export interface RepriceRequest {
  fromRate: number;
  toCurrency: string;
  /** Omit to use the Currency master's rate. */
  toRate?: number;
  lines: { itemId: string | null; unitPrice: number | null; unitCost: number | null }[];
}
export interface RepriceResult {
  exchangeRate: number;
  lines: { unitPrice: number | null; unitCost: number | null }[];
}
export const repriceLines = (body: RepriceRequest) =>
  http<RepriceResult>(`${BASE}reprice/`, { method: "POST", body }).catch(readable);
