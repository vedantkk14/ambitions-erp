import { Tip } from "../../components/ui/tooltip";
import { cn } from "../../lib/utils";
import { StatusChip } from "../procurement/components/StatusChip";
import { formatDate } from "../procurement/lib/format";
import { t } from "./i18n";
import type { ItemMaster, MovementType, SourceDoc, StockStatus } from "./types";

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

/** Base-UOM quantity; hovering or focusing shows the secondary unit when the item has one. */
export function Qty({ qty, item, className }: { qty: number; item: Pick<ItemMaster, "uom" | "altUom">; className?: string }) {
  const text = <span className={cn("tabular-nums whitespace-nowrap", className)} tabIndex={item.altUom ? 0 : undefined}>{formatStockQty(qty, item.uom)}</span>;
  return item.altUom ? <Tip label={formatStockQty(qty * item.altUom.factor, item.altUom.uom)}>{text}</Tip> : text;
}

export const movementLabel = (type: MovementType) => t(`inv.mv.${type}`);

/** A reservation/requisition's MR ref is either a real production MaterialRequest id (numeric)
 * or one of inventory's own temp/demo MR numbers (e.g. "TEMP-MR-1002"); link to whichever it is. */
export const mrHref = (ref: string) =>
  /^\d+$/.test(ref)
    ? `#production/material-requests/${ref}`
    : `#inventory/material-requests?mr=${encodeURIComponent(ref)}`;

/** A reservation is held either for a sales order (SO) or a material request. */
export const lockSourceHref = (lock: { sourceType: string; mrId: string }) =>
  lock.sourceType === "SO" ? `#crm/orders/${encodeURIComponent(lock.mrId)}` : mrHref(lock.mrId);

export function SignedQty({ qty, uom }: { qty: number; uom: string }) {
  return <span className={cn("tabular-nums whitespace-nowrap font-medium", qty > 0 ? "text-positive" : "text-[#b4441f]")}>{qty > 0 ? "+" : "−"}{formatStockQty(Math.abs(qty), uom)}</span>;
}

/** Only imports have a page to link to so far. */
export function SourceDocLink({ doc }: { doc: SourceDoc }) {
  if (doc.type === "MR") return <a className="order-link" href={mrHref(doc.id)}>{doc.id}</a>;
  return doc.type === "IMPORT"
    ? <a className="order-link" href={`#inventory/overview?import=${doc.id}`}>{t("inv.doc.import")} {doc.id}</a>
    : <span>{doc.id}</span>;
}
