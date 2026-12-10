import { ClipboardCheck } from "lucide-react";
import { DocListPage, type ListColumn } from "../../components/DocListPage";
import { formatDate } from "../../lib/format";
import { procurementPath } from "../../routes";
import { inspectionApi, type QueueRow } from "./api";
import { inspectionKey, QueueChip, ResultChip } from "./shared";
import { t } from "./i18n";

const href = (r: QueueRow) => `#${r.number ? procurementPath("inspection", r.number) : `${procurementPath("inspection", "new")}?receipt=${r.receipt_number}`}`;

const columns: ListColumn<QueueRow>[] = [
  { id: "receipt", header: t("qc.receipt"), cell: (r) => <a className="order-link" href={href(r)}>{r.receipt_number}</a>, csv: (r) => r.receipt_number },
  { id: "number", header: t("qc.number"), cell: (r) => r.number || "—", csv: (r) => r.number },
  { id: "supplier", header: t("qc.supplier"), cell: (r) => <span className="block max-w-56 truncate">{r.supplier}</span>, csv: (r) => r.supplier },
  { id: "items", header: t("qc.items"), cell: (r) => <span className="block max-w-48 truncate">{r.items.join(", ")}</span>, csv: (r) => r.items.join("; ") },
  { id: "received", header: t("qc.received"), cell: (r) => formatDate(r.received_at), csv: (r) => r.received_at },
  { id: "status", header: t("qc.status"), cell: (r) => <span className="flex gap-1"><QueueChip tab={r.tab} />{r.result && <ResultChip result={r.result} />}</span>, csv: (r) => t(`qc.tab.${r.tab}`) },
];

export function InspectionList() {
  return (
    <DocListPage<QueueRow>
      queryKey={inspectionKey}
      fetchList={inspectionApi.queue}
      fetchCounts={inspectionApi.counts}
      tabParam="tab"
      title={t("qc.title")}
      icon={ClipboardCheck}
      csvName="inspections"
      searchPlaceholder={t("qc.search")}
      statusTabs={[{ value: "", label: "All" }, ...(["PENDING", "ON_HOLD", "COMPLETED"] as const).map((v) => ({ value: v, label: t(`qc.tab.${v}`) }))]}
      columns={columns}
      rowHref={href}
      emptyTitle={t("qc.empty")}
      emptyBody={t("qc.emptyBody")}
      renderCard={(r) => (
        <a className="proc-mobile-card block" href={href(r)}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><p className="text-[11px] text-muted-foreground">{r.receipt_number}{r.number && ` · ${r.number}`}</p><p className="truncate font-medium">{r.supplier}</p></div>
            <QueueChip tab={r.tab} />
          </div>
          <p className="mt-2 truncate text-[11px]">{r.items.join(", ")} · {formatDate(r.received_at)}</p>
        </a>
      )}
    />
  );
}
