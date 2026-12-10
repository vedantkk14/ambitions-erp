import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { StatusChip, type Tone } from "../../components/StatusChip";
import { daysUntil } from "../../lib/format";
import { requisitionsApi, type PrSource, type PrStatus } from "./api";
import { t } from "./i18n";

export const prKey = ["purchase", "requisitions"] as const;
export const useRequisition = (number?: string) =>
  useQuery({ queryKey: [...prKey, "detail", number], queryFn: () => requisitionsApi.get(number!), enabled: !!number });
export const usePrItems = () => useQuery({ queryKey: [...prKey, "items"], queryFn: requisitionsApi.items });
export const useLowStock = (enabled: boolean) => useQuery({ queryKey: [...prKey, "low-stock"], queryFn: requisitionsApi.lowStock, enabled });

/** A requisition change also moves shortages and stock. */
export function useRefreshPurchase() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: ["purchase"] }), qc.invalidateQueries({ queryKey: ["inventory"] })]);
}
export function usePrMutation<V, R>(fn: (v: V) => Promise<R>) {
  const refresh = useRefreshPurchase();
  return useMutation({ mutationFn: fn, onSettled: refresh });
}

export const PR_STATUSES: PrStatus[] = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "PARTIALLY_ORDERED", "ORDERED", "CLOSED", "CANCELLED"];
const TONE: Record<PrStatus, Tone> = {
  DRAFT: "neutral", SUBMITTED: "warning", APPROVED: "success", REJECTED: "danger",
  PARTIALLY_ORDERED: "info", ORDERED: "info", CLOSED: "neutral", CANCELLED: "neutral",
};
export const statusText = (s: PrStatus) => t(`pr.status.${s}`);
export const PrStatusChip = ({ status }: { status: PrStatus }) => <StatusChip status={status} label={statusText(status)} tone={TONE[status]} />;
export const SourceChip = ({ source }: { source: PrSource }) => (
  <StatusChip status={source} label={t(`pr.source.${source}`)} tone={source === "SHORTAGE" ? "warning" : source === "LOW_STOCK" ? "info" : "neutral"} />
);
export const isPast = (date: string | null | undefined) => !!date && daysUntil(date) < 0;
export const PastChip = ({ date }: { date: string | null | undefined }) =>
  isPast(date) ? <StatusChip status="past" label={t("pr.past")} tone="danger" /> : null;
