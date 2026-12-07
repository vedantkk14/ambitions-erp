import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as api from "../api/quotationsClient";
import type { QuotationListParams } from "../types/quotation";

export const quotationKeys = {
  all: ["quotations"] as const,
  list: (params: QuotationListParams) => ["quotations", "list", params] as const,
  summary: ["quotations", "summary"] as const,
  detail: (id: string) => ["quotations", "detail", id] as const,
  revisions: (number: string) => ["quotations", "revisions", number] as const,
  lookups: ["quotation-lookups"] as const,
};

export const useQuotationList = (params: QuotationListParams) =>
  useQuery({
    queryKey: quotationKeys.list(params),
    queryFn: () => api.listQuotations(params),
    placeholderData: keepPreviousData,
  });
export const useQuotationSummary = () =>
  useQuery({ queryKey: quotationKeys.summary, queryFn: api.getQuotationSummary });
export const useQuotation = (id: string | undefined) =>
  useQuery({
    queryKey: quotationKeys.detail(id ?? ""),
    queryFn: () => api.getQuotation(id!),
    enabled: Boolean(id),
  });
export const useQuotationRevisions = (number: string | undefined) =>
  useQuery({
    queryKey: quotationKeys.revisions(number ?? ""),
    queryFn: () => api.getQuotationRevisions(number!),
    enabled: Boolean(number),
  });
export const useQuotationLookups = () =>
  useQuery({
    queryKey: quotationKeys.lookups,
    queryFn: api.getQuotationLookups,
    // Items are managed under Master Data, so refetch when a form is opened again.
    staleTime: 0,
  });

export function useSaveQuotation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: api.saveQuotation,
    onSuccess: () => client.invalidateQueries({ queryKey: quotationKeys.all }),
  });
}
export function useQuotationAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string } & Parameters<typeof api.quotationAction>[1]) =>
      api.quotationAction(id, input),
    onSuccess: () => client.invalidateQueries({ queryKey: quotationKeys.all }),
  });
}
