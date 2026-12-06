import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { dashboardApi, itemsApi, mappingsApi, suppliersApi, configApi, type ListParams } from "../api";
import type { MappingPayload, SupplierPayload, SupplierStatus } from "../types";

const k = {
  suppliers: ["procurement", "suppliers"] as const,
  mappings: ["procurement", "mappings"] as const,
  items: ["procurement", "items"] as const,
};

/* ---------- Generic list wiring used by DocListPage ---------- */
export function useListQuery<T>(key: readonly unknown[], fn: (p: ListParams) => Promise<T>, params: ListParams) {
  return useQuery({ queryKey: [...key, "list", params], queryFn: () => fn(params), placeholderData: keepPreviousData });
}
export function useCountsQuery(key: readonly unknown[], fn: (p: ListParams) => Promise<Record<string, number>>, params: ListParams) {
  return useQuery({ queryKey: [...key, "counts", params], queryFn: () => fn(params), placeholderData: keepPreviousData });
}

/* ---------- Dashboard / config ---------- */
export const useProcurementDashboard = () => useQuery({ queryKey: ["procurement", "dashboard"], queryFn: dashboardApi.get });
export const useFxRates = () => useQuery({ queryKey: ["procurement", "fx"], queryFn: configApi.fx, staleTime: Infinity });

/* ---------- Items ---------- */
export const useItemSearch = (search: string, extra: ListParams = {}) =>
  useQuery({ queryKey: [...k.items, "list", search, extra], queryFn: () => itemsApi.list({ search, page_size: 8, ...extra }), placeholderData: keepPreviousData });
export const useItem = (id?: string) => useQuery({ queryKey: [...k.items, id], queryFn: () => itemsApi.get(id!), enabled: !!id });

/* ---------- Suppliers ---------- */
export const suppliersKey = k.suppliers;
export const useSupplier = (id?: string) => useQuery({ queryKey: [...k.suppliers, "detail", id], queryFn: () => suppliersApi.get(id!), enabled: !!id });
export const useSupplierSearch = (search: string) =>
  useQuery({ queryKey: [...k.suppliers, "search", search], queryFn: () => suppliersApi.list({ search, page_size: 8, exclude_status: "Blacklisted" }), placeholderData: keepPreviousData });
export const useSupplierDuplicates = (name: string, trn: string, excludeId?: string) =>
  useQuery({ queryKey: [...k.suppliers, "dupes", name, trn, excludeId], queryFn: () => suppliersApi.duplicates(name, trn, excludeId), enabled: name.length > 3 || trn.length === 15 });

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["procurement"] });
}
export function useSaveSupplier(id?: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (p: SupplierPayload) => (id ? suppliersApi.update(id, p) : suppliersApi.create(p)),
    onSuccess: invalidate,
  });
}
export function useSetSupplierStatus(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: { status: SupplierStatus; reason: string; version: number }) => suppliersApi.setStatus(id, v.status, v.reason, v.version),
    onSuccess: invalidate,
  });
}
export function useSupplierAttachments(id: string) {
  const invalidate = useInvalidate();
  const add = useMutation({ mutationFn: (f: { name: string; size: number; type: string; url?: string }) => suppliersApi.addAttachment(id, f), onSuccess: invalidate });
  const remove = useMutation({ mutationFn: (attId: string) => suppliersApi.removeAttachment(id, attId), onSuccess: invalidate });
  return { add, remove };
}

/* ---------- Mappings ---------- */
export const mappingsKey = k.mappings;
export const useMapping = (id?: string) => useQuery({ queryKey: [...k.mappings, "detail", id], queryFn: () => mappingsApi.get(id!), enabled: !!id });
export const useMappingsFor = (params: ListParams, enabled = true) =>
  useQuery({ queryKey: [...k.mappings, "list", params], queryFn: () => mappingsApi.list(params), enabled });
export function useSaveMapping(id?: string) {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (p: MappingPayload) => (id ? mappingsApi.update(id, p) : mappingsApi.create(p)), onSuccess: invalidate });
}
export function useMappingActions() {
  const invalidate = useInvalidate();
  return {
    setPreferred: useMutation({ mutationFn: mappingsApi.setPreferred, onSuccess: invalidate }),
    remove: useMutation({ mutationFn: mappingsApi.remove, onSuccess: invalidate }),
    bulkCreate: useMutation({ mutationFn: mappingsApi.bulkCreate, onSuccess: invalidate }),
  };
}
