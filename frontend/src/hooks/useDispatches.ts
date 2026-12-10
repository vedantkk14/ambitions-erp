import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../api/dispatches";
import type { DispatchListParams } from "../types/dispatch";

export const dispatchKeys = {
  all: ["dispatches"] as const,
  list: (params: DispatchListParams) => ["dispatches", "list", params] as const,
  detail: (id: string) => ["dispatches", "detail", id] as const,
  plan: (orderId: string) => ["dispatches", "plan", orderId] as const,
};

export const useDispatchList = (params: DispatchListParams) =>
  useQuery({ queryKey: dispatchKeys.list(params), queryFn: () => api.listDispatches(params) });
export const useDispatch = (id: string | null | undefined) =>
  useQuery({ queryKey: dispatchKeys.detail(id ?? ""), queryFn: () => api.getDispatch(id!), enabled: Boolean(id) });
export const useDispatchPlan = (orderId: string | null | undefined) =>
  useQuery({ queryKey: dispatchKeys.plan(orderId ?? ""), queryFn: () => api.getDispatchPlan(orderId!), enabled: Boolean(orderId), gcTime: 0 });

/** Dispatches change order quantities and status, so both caches are refreshed. */
function useInvalidate() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: dispatchKeys.all });
    void client.invalidateQueries({ queryKey: ["sales-orders"] });
    void client.invalidateQueries({ queryKey: ["inventory"] });
  };
}
export function useCreateDispatch() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: api.createDispatch, onSuccess: invalidate });
}
export function useDispatchAction() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Parameters<typeof api.dispatchAction>[1] }) => api.dispatchAction(id, input),
    onSuccess: invalidate,
  });
}
