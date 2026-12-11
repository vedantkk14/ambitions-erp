import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/salesOrdersClient";
import { getLatestQuotationRevision } from "../api/quotationsClient";
import { getAvailability as getMockAvailability } from "../api/inventoryMock";
import { getAvailability as getRealAvailability } from "../api/salesOrdersApi";
import { useMockMasters } from "../api/masters";
import type { SalesOrderListParams } from "../types/salesOrder";

/** Real mode has no concept of "excluding this order's own reservation" from availability
 * (the backend's reserve already only takes what's free); the orderId is mock-only. */
const getAvailability = (ids: string[], excludeOrderId?: string) =>
  useMockMasters ? getMockAvailability(ids, excludeOrderId) : getRealAvailability(ids);

export const salesOrderKeys = {
  all: ["sales-orders"] as const,
  list: (params: SalesOrderListParams) => ["sales-orders", "list", params] as const,
  summary: ["sales-orders", "summary"] as const,
  detail: (id: string) => ["sales-orders", "detail", id] as const,
  lookups: ["sales-order-lookups"] as const,
  availability: (ids: string[], orderId?: string) => ["sales-orders", "availability", ids, orderId ?? ""] as const,
  lpo: (customerId: string, lpo: string, excludeId?: string) => ["sales-orders", "lpo", customerId, lpo, excludeId ?? ""] as const,
  prefill: (quoteId: string) => ["sales-orders", "prefill", quoteId] as const,
  quoteLatest: (quoteId: string) => ["sales-orders", "quote-latest", quoteId] as const,
};

export const useSalesOrderList = (params: SalesOrderListParams) =>
  useQuery({ queryKey: salesOrderKeys.list(params), queryFn: () => api.listSalesOrders(params), placeholderData: keepPreviousData });
export const useSalesOrderSummary = () => useQuery({ queryKey: salesOrderKeys.summary, queryFn: api.getSalesOrderSummary });
export const useSalesOrder = (id: string | undefined) =>
  useQuery({ queryKey: salesOrderKeys.detail(id ?? ""), queryFn: () => api.getSalesOrder(id!), enabled: Boolean(id) });
export const useSalesOrderLookups = () =>
  useQuery({ queryKey: salesOrderKeys.lookups, queryFn: api.getSalesOrderLookups, staleTime: Infinity });

/** Free FG stock per item (null for services), excluding the order's own reservations. */
export function useAvailability(itemIds: string[], orderId?: string) {
  const ids = [...new Set(itemIds)].sort();
  return useQuery({
    queryKey: salesOrderKeys.availability(ids, orderId),
    queryFn: () => getAvailability(ids, orderId),
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}
export const useLpoDuplicates = (customerId: string, lpo: string, excludeId?: string) =>
  useQuery({
    queryKey: salesOrderKeys.lpo(customerId, lpo.trim().toLowerCase(), excludeId),
    queryFn: () => api.findOrdersByLpo(customerId, lpo, excludeId),
    enabled: Boolean(customerId && lpo.trim()),
  });
export const useQuotationPrefill = (quoteId: string | undefined) =>
  useQuery({
    queryKey: salesOrderKeys.prefill(quoteId ?? ""),
    queryFn: () => api.getOrderPrefillFromQuotation(quoteId!),
    enabled: Boolean(quoteId),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
/** Polls for a newer quotation revision while an order made from it is being edited. */
export const useLatestQuotationRevision = (quoteId: string | null | undefined) =>
  useQuery({
    queryKey: salesOrderKeys.quoteLatest(quoteId ?? ""),
    queryFn: () => getLatestQuotationRevision(quoteId!),
    enabled: Boolean(quoteId),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });

function useInvalidate() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: salesOrderKeys.all });
    void client.invalidateQueries({ queryKey: ["quotations"] });
    void client.invalidateQueries({ queryKey: ["inventory"] });
    void client.invalidateQueries({ queryKey: ["dispatches"] });
  };
}
export function useSaveSalesOrder() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: api.saveSalesOrder, onSuccess: invalidate });
}
export function useAmendSalesOrder() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: api.amendSalesOrder, onSuccess: invalidate });
}
export function useSalesOrderAction() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string } & Parameters<typeof api.salesOrderAction>[1]) => api.salesOrderAction(id, input),
    onSuccess: invalidate,
  });
}
