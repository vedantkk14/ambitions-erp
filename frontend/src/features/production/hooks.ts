import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "../procurement/hooks/use-route";
import { nowMs, parseFilters, productionApi } from "./api";
import { useMockProduction } from "./api/engineering";
import { realMachine, realMachines } from "./api/machines";
import type { ProdFilters } from "./types";

/** Live widgets refresh every minute; TanStack pauses the interval while the tab is hidden. */
const LIVE = {
  refetchInterval: 60_000,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
  staleTime: 30_000,
  placeholderData: keepPreviousData,
} as const;

export const prodKey = (name: string, ...rest: unknown[]) => ["production", name, ...rest] as const;

/** Filters from the URL (`#production/dashboard?range=week&shift=day…`). */
export function useProdFilters(): [ProdFilters, (patch: Record<string, string | null | undefined>) => void, URLSearchParams] {
  const [params, setParams] = useSearchParams();
  const qs = params.toString();
  const filters = useMemo(() => parseFilters(Object.fromEntries(new URLSearchParams(qs))), [qs]);
  return [filters, setParams, params];
}

const scope = (f: ProdFilters) => ({ range: f.range, from: f.from, to: f.to, shift: f.shift, line: f.line, family: f.family });

export const useKpis = (f: ProdFilters) => useQuery({ queryKey: prodKey("kpis", scope(f)), queryFn: () => productionApi.kpis(f), ...LIVE });
export const useSeries = (f: ProdFilters) => useQuery({ queryKey: prodKey("series", scope(f)), queryFn: () => productionApi.series(f), ...LIVE });
export const useLosses = (f: ProdFilters) => useQuery({ queryKey: prodKey("losses", scope(f)), queryFn: () => productionApi.losses(f), ...LIVE });
export const useAttention = (f: ProdFilters, enabled = true) =>
  useQuery({ queryKey: prodKey("attention", f.line, f.family, f.shift), queryFn: () => productionApi.attention(f), enabled, ...LIVE });
export const useMachines = (f: ProdFilters, enabled = true) =>
  useQuery({ queryKey: prodKey("machines", f.line, f.family), queryFn: () => useMockProduction ? productionApi.machines(f) : realMachines(f), enabled, ...LIVE });
export const useMachine = (id: string | null) =>
  useQuery({ queryKey: prodKey("machine", id), queryFn: () => useMockProduction ? productionApi.machine(id!) : realMachine(id!), enabled: !!id, ...LIVE, placeholderData: undefined });
export const useWorkOrders = (f: ProdFilters, tab: string, enabled = true) =>
  useQuery({ queryKey: prodKey("wos", f.line, f.family, tab), queryFn: () => productionApi.workOrders({ ...f, tab }), enabled, ...LIVE });
export const useWorkOrder = (id: string | null) =>
  useQuery({ queryKey: prodKey("wo", id), queryFn: () => productionApi.workOrder(id!), enabled: !!id, ...LIVE, placeholderData: undefined });
/** Header "On the floor" pill — same work-order data as the dashboard. */
export const useFloorStatus = () => useQuery({ queryKey: prodKey("floor"), queryFn: productionApi.floor, ...LIVE });

/** Refetches every production widget in place (keeps scroll, open sheets and filters). */
export function useRefreshProduction() {
  const qc = useQueryClient();
  return () => { window.dispatchEvent(new Event(CLOCK_EVENT)); return qc.invalidateQueries({ queryKey: ["production"] }); };
}

export const CLOCK_EVENT = "prd:clock";

/** Ticking server clock for relative times (time in state, ages, staleness). */
export function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(nowMs);
  useEffect(() => {
    const tick = () => setNow(nowMs());
    const id = window.setInterval(tick, intervalMs);
    // Data refreshes (and the demo clock toggle) re-sync immediately.
    window.addEventListener(CLOCK_EVENT, tick);
    return () => { window.clearInterval(id); window.removeEventListener(CLOCK_EVENT, tick); };
  }, [intervalMs]);
  return now;
}
