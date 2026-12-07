import { StatusChip } from "../procurement/components/StatusChip";
import { formatDate } from "../procurement/lib/format";
import { t } from "./i18n";
import type { StockStatus } from "./types";

const qtyFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });

/** Quantity with its own UOM — quantities of different units are never added. */
export const formatStockQty = (qty: number, uom: string) => `${qtyFmt.format(qty)} ${uom}`;

export const exactTime = (iso: string) =>
  `${formatDate(iso)} · ${new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" }).format(new Date(iso))} GST`;

const TONE = { available: "success", low: "warning", out: "danger", check: "danger" } as const;
const LABEL = { available: "inv.status.available", low: "inv.status.low", out: "inv.status.out", check: "inv.status.check" } as const;

/** Green / amber / red stock chip; negative quantities show a red "Check". */
export function StockStatusChip({ status }: { status: StockStatus }) {
  return <StatusChip status={status} tone={TONE[status]} label={t(LABEL[status])} />;
}

export function ReorderNotSet() {
  return <span className="inv-badge" title={t("inv.reorderNotSetHint")}>{t("inv.reorderNotSet")}</span>;
}
