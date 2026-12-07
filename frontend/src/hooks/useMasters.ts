import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { masterApi, convertUom } from "../api/masters";
import type { MasterKey } from "../masters/registry";
import type { MasterRecord, MasterWriteData } from "../masters/types";

export const masterKeyOf = (key: MasterKey, extra?: unknown) => (extra === undefined ? ["masters", key] : ["masters", key, extra]);

/** All records of one master. `activeOnly` filters on the server; `search` is matched on code or name. */
export function useMasterList(key: MasterKey, options: { activeOnly?: boolean; search?: string } = {}) {
  const search = options.search?.trim() || undefined;
  const isActive = options.activeOnly ? true : undefined;
  return useQuery({
    queryKey: masterKeyOf(key, { list: { isActive, search } }),
    queryFn: () => masterApi.list(key, { isActive, search }),
    staleTime: 30_000,
    placeholderData: (previous) => previous,
  });
}

export function useMasterUsage(key: MasterKey, id: number | undefined) {
  return useQuery({
    queryKey: masterKeyOf(key, { usage: id }),
    queryFn: () => masterApi.usage(key, id as number),
    enabled: id !== undefined,
  });
}

export function useMasterMutations(key: MasterKey) {
  const queryClient = useQueryClient();
  const done = () => queryClient.invalidateQueries({ queryKey: ["masters", key] });
  const options = { onSuccess: done };
  return {
    create: useMutation({ mutationFn: (data: MasterWriteData) => masterApi.create(key, data), ...options }),
    update: useMutation({ mutationFn: ({ id, data }: { id: number; data: MasterWriteData }) => masterApi.update(key, id, data), ...options }),
    activate: useMutation({ mutationFn: (r: MasterRecord) => masterApi.activate(key, r.id, r.version), ...options }),
    deactivate: useMutation({ mutationFn: (r: MasterRecord) => masterApi.deactivate(key, r.id, r.version), ...options }),
    setDefault: useMutation({ mutationFn: (r: MasterRecord) => masterApi.setDefault(key, r.id, r.version), ...options }),
    reorder: useMutation({ mutationFn: (ids: number[]) => masterApi.reorder(key, ids), ...options }),
    remove: useMutation({ mutationFn: (r: MasterRecord) => masterApi.remove(key, r.id, r.version), ...options }),
  };
}

export function useUomConversions() {
  return useQuery({ queryKey: ["masters", "uoms", "conversions"], queryFn: () => masterApi.listConversions() });
}
export function useConversionMutations() {
  const queryClient = useQueryClient();
  const options = {
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["masters", "uoms"] });
    },
  };
  return {
    create: useMutation({ mutationFn: masterApi.createConversion, ...options }),
    update: useMutation({ mutationFn: ({ id, ...data }: { id: number; from_uom: number; to_uom: number; factor: string; version: number }) => masterApi.updateConversion(id, data), ...options }),
    remove: useMutation({ mutationFn: (id: number) => masterApi.deleteConversion(id), ...options }),
  };
}

export function useUomConvert() {
  return useMutation({ mutationFn: ({ from, to, qty }: { from: string | number; to: string | number; qty: string }) => convertUom(from, to, qty) });
}

/** Active currency codes from the Currency master; `current` stays listed even if deactivated. */
export function useCurrencyCodes(current?: string) {
  const { data } = useMasterList("currencies", { activeOnly: true });
  const codes = data?.map((r) => r.code) ?? ["AED"];
  return current && !codes.includes(current) ? [...codes, current] : codes;
}
