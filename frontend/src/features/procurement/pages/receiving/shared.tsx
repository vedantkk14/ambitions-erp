import { useQuery } from "@tanstack/react-query";
import { StatusChip, type Tone } from "../../components/StatusChip";
import { receiptApi, type ReceiptTab } from "./api";
import { t } from "./i18n";

export const receiptKey = ["purchase", "receipts"] as const;
export const useReceipt = (number?: string) =>
  useQuery({ queryKey: [...receiptKey, "detail", number], queryFn: () => receiptApi.get(number!), enabled: !!number });

const TONE: Record<ReceiptTab, Tone> = { DRAFT: "neutral", PENDING: "warning", INSPECTED: "success", CANCELLED: "neutral" };
export const ReceiptChip = ({ tab }: { tab: ReceiptTab }) => <StatusChip status={tab} label={t(`rcv.tab.${tab}`)} tone={TONE[tab]} />;
