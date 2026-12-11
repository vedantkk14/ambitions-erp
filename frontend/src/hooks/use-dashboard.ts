import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Module } from "../types";
import * as api from "../api";

/** Dashboard data is live: refresh every minute and whenever the tab regains focus. */
const LIVE = { staleTime: 30_000, refetchInterval: 60_000, refetchOnWindowFocus: true } as const;

export const useDashboardSummary = () =>
  useQuery({
    queryKey: ["dashboard", "summary"],
    queryFn: api.getDashboardSummary,
    select: (r) => r.data,
    ...LIVE,
  });
export const useCashFlow = () =>
  useQuery({
    queryKey: ["dashboard", "cash"],
    queryFn: api.getCashFlow,
    select: (r) => r.data,
    ...LIVE,
  });
export const useYearPerformance = () =>
  useQuery({
    queryKey: ["dashboard", "year"],
    queryFn: api.getYearPerformance,
    select: (r) => r.data,
    ...LIVE,
  });
export const useSalesFunnel = () =>
  useQuery({
    queryKey: ["dashboard", "funnel"],
    queryFn: api.getSalesFunnel,
    select: (r) => r.data,
    ...LIVE,
  });
export const useProductionOrders = () =>
  useQuery({
    queryKey: ["dashboard", "production-orders"],
    queryFn: api.getProductionOrders,
    select: (r) => r.data,
    ...LIVE,
  });
export const useNotifications = () =>
  useQuery({
    queryKey: ["dashboard", "notifications"],
    queryFn: api.getNotifications,
    select: (r) => r.data,
    ...LIVE,
  });
export const usePayments = () =>
  useQuery({
    queryKey: ["dashboard", "payments"],
    queryFn: api.getPayments,
    select: (r) => r.data,
    ...LIVE,
  });
export const useItemOptions = () =>
  useQuery({ queryKey: ["dashboard", "item-options"], queryFn: api.getItemOptions, staleTime: 300_000 });
export const useModuleOverview = (module: Exclude<Module, "Dashboard">) =>
  useQuery({
    queryKey: ["module", module],
    queryFn: () => api.getModuleOverview(module),
    select: (r) => r.data,
  });
export function useCreateProductionRequest() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: api.createProductionRequest,
    onSuccess: () => {
      api.refreshDashboard();
      client.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}
