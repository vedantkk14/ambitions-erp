import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { importsApi, inventoryApi, ledgerApi, locationsApi } from "./api";
import { locksApi, mrApi, shortagesApi } from "./api/locks";

export const inventoryKey = ["inventory", "items"] as const;
export const useLocations = () => useQuery({ queryKey: ["inventory", "locations"], queryFn: locationsApi.list });

export const useInventorySummary = () => useQuery({ queryKey: ["inventory", "summary"], queryFn: inventoryApi.summary });
export const useInventoryItem = (id?: string) =>
  useQuery({ queryKey: ["inventory", "item", id], queryFn: () => inventoryApi.get(id!), enabled: !!id });
export const ledgerKey = ["inventory", "ledger"] as const;
export const useStockCard = (itemId?: string) =>
  useQuery({ queryKey: ["inventory", "card", itemId], queryFn: () => ledgerApi.stockCard(itemId!), enabled: !!itemId });
export const useItemOptions = () => useQuery({ queryKey: ["inventory", "options"], queryFn: inventoryApi.itemOptions });
export const useStockLookup = (enabled: boolean) =>
  useQuery({ queryKey: ["inventory", "lookup"], queryFn: inventoryApi.lookup, enabled, staleTime: 0 });
export const useImportHistory = () => useQuery({ queryKey: ["inventory", "imports"], queryFn: importsApi.list });

export function useRefreshInventory() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["inventory"] });
}

export function useCommitImport() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: importsApi.commit, onSuccess: () => {
    void qc.invalidateQueries({ queryKey: ["inventory"] });
    void qc.invalidateQueries({ queryKey: ["sales-orders"] });
    void qc.invalidateQueries({ queryKey: ["dispatches"] });
  } });
}

export const locksKey = ["inventory", "locks"] as const;
export const useLockSummary = () => useQuery({ queryKey: ["inventory", "lock-summary"], queryFn: locksApi.summary });
export const useItemLocks = (itemId?: string) => useQuery({ queryKey: ["inventory", "item-locks", itemId], queryFn: () => locksApi.forItem(itemId!), enabled: !!itemId });
export const useSalesReservations = (itemId?: string) => useQuery({ queryKey: ["inventory", "sales-reservations", itemId], queryFn: () => locksApi.sales(itemId) });
export const useMaterialRequests = () => useQuery({ queryKey: ["inventory", "mrs"], queryFn: mrApi.list });
export const useMrPreview = (mrId: string) => useQuery({ queryKey: ["inventory", "mr-preview", mrId], queryFn: () => mrApi.preview(mrId), staleTime: 0, gcTime: 0 });
export const useShortages = () => useQuery({ queryKey: ["inventory", "shortages"], queryFn: shortagesApi.grouped });

/** Any lock change moves availability everywhere. */
function useStockMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => {
    void qc.invalidateQueries({ queryKey: ["inventory"] });
    void qc.invalidateQueries({ queryKey: ["sales-orders"] });
    void qc.invalidateQueries({ queryKey: ["dispatches"] });
  } });
}
export const useReleaseLocks = () => useStockMutation((v: { ids: string[]; qty?: number; reason: string }) => locksApi.release(v.ids, v.qty, v.reason));
export const useProcessMr = () => useStockMutation(mrApi.process);
export const useCancelMr = () => useStockMutation(mrApi.cancel);
