import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { importsApi, inventoryApi } from "./api";

export const inventoryKey = ["inventory", "items"] as const;

export const useInventorySummary = () => useQuery({ queryKey: ["inventory", "summary"], queryFn: inventoryApi.summary });
export const useInventoryItem = (id?: string) =>
  useQuery({ queryKey: ["inventory", "item", id], queryFn: () => inventoryApi.get(id!), enabled: !!id });
export const useStockLookup = (enabled: boolean) =>
  useQuery({ queryKey: ["inventory", "lookup"], queryFn: inventoryApi.lookup, enabled, staleTime: 0 });
export const useImportHistory = () => useQuery({ queryKey: ["inventory", "imports"], queryFn: importsApi.list });

export function useRefreshInventory() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["inventory"] });
}

export function useCommitImport() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: importsApi.commit, onSuccess: () => qc.invalidateQueries({ queryKey: ["inventory"] }) });
}
