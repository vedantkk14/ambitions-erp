import { ApiError, http } from "./http";
import { customerSchema } from "../types/quotation";
import {
  enquiryDashboardSchema, enquiryListSchema, enquiryLookupsSchema, enquirySchema,
  type DuplicateEnquiry, type EnquiryInput, type EnquiryOption, type EnquiryListParams, type ImportResult, type MobileCheck,
} from "../types/enquiry";

// Real Django endpoints under /api/v1/sales/enquiries/. The acting user comes from the dev headers in http.ts.
const BASE = "/api/v1/sales/enquiries/";
const one = (id: number, suffix = "") => `${BASE}${id}/${suffix}`;

export const PAGE_SIZE = 20;
export const listEnquiries = async (params: EnquiryListParams) =>
  enquiryListSchema.parse(await http(BASE, { query: { ...params } }));
export const exportEnquiries = async (params: Omit<EnquiryListParams, "page">) =>
  enquirySchema.array().parse((await http<{ results: unknown }>(`${BASE}export/`, { query: { ...params } })).results);
export const getEnquiryDashboard = async () => enquiryDashboardSchema.parse(await http(`${BASE}dashboard/`));
export const getEnquiry = async (id: number) => enquirySchema.parse(await http(one(id)));
export const getEnquiryLookups = async () => enquiryLookupsSchema.parse(await http(`${BASE}lookups/`));

export const saveEnquiry = async (input: { id?: number; version?: number; data: EnquiryInput; confirmDuplicate: boolean }) =>
  enquirySchema.parse(
    await http(input.id ? one(input.id) : BASE, {
      method: input.id ? "PUT" : "POST",
      body: { ...input.data, confirmDuplicate: input.confirmDuplicate, version: input.version },
    }),
  );
export const setEnquiryStatus = async (id: number, statusId: number) =>
  enquirySchema.parse(await http(one(id, "status/"), { method: "POST", body: { statusId } }));
export const assignEnquiry = async (id: number, userId: string | null) =>
  enquirySchema.parse(await http(one(id, "assign/"), { method: "POST", body: { userId } }));
export const enquiryOptions = () => http<EnquiryOption[]>(`${BASE}options/`);
export const convertEnquiry = async (id: number) => {
  const result = await http<{ enquiry: unknown; customer: unknown }>(one(id, "convert-to-customer/"), { method: "POST" });
  return { enquiry: enquirySchema.parse(result.enquiry), customer: customerSchema.parse(result.customer) };
};
export const deleteEnquiry = (id: number) => http<void>(one(id), { method: "DELETE" });
export const checkMobile = (body: { mobile: string; mobileCountryId: number | null; excludeId?: number }) =>
  http<MobileCheck>(`${BASE}check-mobile/`, { method: "POST", body });
export const importEnquiries = (rows: Record<string, unknown>[]) =>
  http<ImportResult>(`${BASE}import/`, { method: "POST", body: { rows } });

/** Field errors from the server as { field: "message" } (camelCase field names). */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError) || error.code !== "validation_error" || typeof error.details !== "object" || !error.details) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(error.details as Record<string, unknown>))
    out[key] = Array.isArray(value) ? String(value[0]) : String(value);
  return out;
}
export const duplicatesOf = (error: unknown): DuplicateEnquiry[] =>
  error instanceof ApiError && error.code === "duplicate_mobile"
    ? ((error.details as { duplicates?: DuplicateEnquiry[] } | undefined)?.duplicates ?? [])
    : [];
