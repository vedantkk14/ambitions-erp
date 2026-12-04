import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Module } from "../types";
import * as api from "../api";
export const useDashboardSummary = () =>
  useQuery({
    queryKey: ["dashboard", "summary"],
    queryFn: api.getDashboardSummary,
    select: (r) => r.data,
  });
export const useCashFlow = () =>
  useQuery({
    queryKey: ["dashboard", "cash"],
    queryFn: api.getCashFlow,
    select: (r) => r.data,
  });
export const useYearPerformance = () =>
  useQuery({
    queryKey: ["dashboard", "year"],
    queryFn: api.getYearPerformance,
    select: (r) => r.data,
  });
export const useSalesFunnel = () =>
  useQuery({
    queryKey: ["dashboard", "funnel"],
    queryFn: api.getSalesFunnel,
    select: (r) => r.data,
  });
export const useProductionOrders = () =>
  useQuery({
    queryKey: ["production", "orders"],
    queryFn: api.getProductionOrders,
    select: (r) => r.data,
  });
export const useNotifications = () =>
  useQuery({
    queryKey: ["notifications"],
    queryFn: api.getNotifications,
    select: (r) => r.data,
  });
export const usePayments = () =>
  useQuery({
    queryKey: ["payments"],
    queryFn: api.getPayments,
    select: (r) => r.data,
  });
export const useModuleOverview = (module: Exclude<Module, "Dashboard">) =>
  useQuery({
    queryKey: ["module", module],
    queryFn: () => api.getModuleOverview(module),
    select: (r) => r.data,
  });
export function useCreateProductionOrder() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: api.createProductionOrder,
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["production"] });
      client.invalidateQueries({ queryKey: ["module", "Manufacturing"] });
    },
  });
}
