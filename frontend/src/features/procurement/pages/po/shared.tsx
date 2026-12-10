import { useQuery } from "@tanstack/react-query";
import { StatusChip, type Tone } from "../../components/StatusChip";
import { poApi, type PoStatus } from "./api";
import { t } from "./i18n";

export const poKey = ["purchase", "orders"] as const;
export const usePo = (number: string) => useQuery({ queryKey: [...poKey, "detail", number], queryFn: () => poApi.get(number) });

export const PO_STATUSES: PoStatus[] = [
  "DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED", "SHORT_CLOSED", "CANCELLED",
];
const TONE: Record<PoStatus, Tone> = {
  DRAFT: "neutral", PENDING_APPROVAL: "warning", APPROVED: "success", SENT: "info", PARTIALLY_RECEIVED: "accent",
  RECEIVED: "success", CLOSED: "neutral", SHORT_CLOSED: "neutral", CANCELLED: "neutral",
};
export const statusText = (s: PoStatus) => t(`po.status.${s}`);
export const PoChip = ({ status }: { status: PoStatus }) => <StatusChip status={status} label={statusText(status)} tone={TONE[status]} />;
export const OverdueChip = () => <StatusChip status="overdue" tone="danger" label={t("po.overdue")} />;
