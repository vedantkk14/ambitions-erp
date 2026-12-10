import { StatusChip, type Tone } from "../../components/StatusChip";
import type { QueueTab, Result } from "./api";
import { t } from "./i18n";

export const inspectionKey = ["purchase", "inspections"] as const;

const TAB: Record<QueueTab, Tone> = { PENDING: "warning", ON_HOLD: "accent", COMPLETED: "success" };
const RESULT: Record<Result, Tone> = { PASS: "success", PARTIAL: "warning", FAIL: "danger" };
export const QueueChip = ({ tab }: { tab: QueueTab }) => <StatusChip status={tab} label={t(`qc.tab.${tab}`)} tone={TAB[tab]} />;
export const ResultChip = ({ result }: { result: Result }) => <StatusChip status={result} label={t(`qc.result.${result}`)} tone={RESULT[result]} />;
