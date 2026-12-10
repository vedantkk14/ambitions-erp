import { Warehouse } from "lucide-react";
import { DocListPage, type ListColumn } from "../../components/DocListPage";
import { StatusChip } from "../../components/StatusChip";
import { formatDate } from "../../lib/format";
import { procurementPath } from "../../routes";
import { grnApi, type GrnRow, type GrnTab } from "./api";
import { t } from "./i18n";

export const grnKey = ["purchase", "grns"] as const;

export const GrnChip = ({ tab }: { tab: GrnTab }) => <StatusChip status={tab} label={t(`grn.tab.${tab}`)} tone={tab === "POSTED" ? "success" : "warning"} />;

const href = (r: GrnRow) => `#${r.number ? procurementPath("grn", r.number) : `${procurementPath("grn", "new")}?inspection=${r.inspection_number}`}`;

const columns: ListColumn<GrnRow>[] = [
  { id: "inspection", header: t("grn.inspection"), cell: (r) => <a className="order-link" href={href(r)}>{r.inspection_number}</a>, csv: (r) => r.inspection_number },
  { id: "number", header: t("grn.number"), cell: (r) => r.number || "—", csv: (r) => r.number },
  { id: "po", header: t("grn.po"), cell: (r) => r.po_number, csv: (r) => r.po_number },
  { id: "supplier", header: t("grn.supplier"), cell: (r) => <span className="block max-w-56 truncate">{r.supplier}</span>, csv: (r) => r.supplier },
  { id: "items", header: t("grn.items"), cell: (r) => <span className="block max-w-48 truncate">{r.items.join(", ")}</span>, csv: (r) => r.items.join("; ") },
  { id: "posted", header: t("grn.when"), cell: (r) => formatDate(r.posted_at), csv: (r) => r.posted_at ?? "" },
  { id: "status", header: t("grn.status"), cell: (r) => <GrnChip tab={r.tab} />, csv: (r) => t(`grn.tab.${r.tab}`) },
];

export function GrnList() {
  return (
    <DocListPage<GrnRow>
      queryKey={grnKey}
      fetchList={grnApi.queue}
      fetchCounts={grnApi.counts}
      tabParam="tab"
      title={t("grn.title")}
      icon={Warehouse}
      csvName="goods-receipt-notes"
      searchPlaceholder={t("grn.search")}
      statusTabs={[{ value: "", label: "All" }, ...(["READY", "POSTED"] as const).map((v) => ({ value: v, label: t(`grn.tab.${v}`) }))]}
      columns={columns}
      rowHref={href}
      emptyTitle={t("grn.empty")}
      emptyBody={t("grn.emptyBody")}
      renderCard={(r) => (
        <a className="proc-mobile-card block" href={href(r)}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><p className="text-[11px] text-muted-foreground">{r.inspection_number}{r.number && ` · ${r.number}`}</p><p className="truncate font-medium">{r.supplier}</p></div>
            <GrnChip tab={r.tab} />
          </div>
          <p className="mt-2 truncate text-[11px]">{r.po_number} · {r.items.join(", ")}</p>
        </a>
      )}
    />
  );
}
