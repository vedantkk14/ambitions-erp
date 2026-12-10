import { PackageCheck } from "lucide-react";
import { DocListPage, type ListColumn } from "../../components/DocListPage";
import { formatDate } from "../../lib/format";
import { procurementPath } from "../../routes";
import { allowed } from "../po/api";
import { receiptApi, type ReceiptRow } from "./api";
import { ReceiptChip, receiptKey } from "./shared";
import { t } from "./i18n";

const href = (r: ReceiptRow) => `#${procurementPath("receiving", r.number)}`;

const columns: ListColumn<ReceiptRow>[] = [
  { id: "number", header: t("rcv.number"), cell: (r) => <a className="order-link" href={href(r)}>{r.number}</a>, csv: (r) => r.number },
  { id: "po", header: t("rcv.po"), cell: (r) => r.po_number, csv: (r) => r.po_number },
  { id: "supplier", header: t("rcv.supplier"), cell: (r) => <span className="block max-w-56 truncate">{r.supplier}</span>, csv: (r) => r.supplier },
  { id: "items", header: t("rcv.items"), cell: (r) => <span className="block max-w-48 truncate">{r.items.join(", ")}</span>, csv: (r) => r.items.join("; ") },
  { id: "dn", header: t("rcv.dn"), cell: (r) => r.supplier_dn_no || "—", csv: (r) => r.supplier_dn_no },
  { id: "when", header: t("rcv.when"), cell: (r) => formatDate(r.received_at), csv: (r) => r.received_at },
  { id: "status", header: t("rcv.status"), cell: (r) => <ReceiptChip tab={r.tab} />, csv: (r) => t(`rcv.tab.${r.tab}`) },
];

export function ReceiptList() {
  return (
    <DocListPage<ReceiptRow>
      queryKey={receiptKey}
      fetchList={receiptApi.list}
      fetchCounts={receiptApi.counts}
      tabParam="tab"
      title={t("rcv.title")}
      icon={PackageCheck}
      csvName="receipts"
      searchPlaceholder={t("rcv.search")}
      statusTabs={[{ value: "", label: "All" }, ...(["DRAFT", "PENDING", "CANCELLED"] as const).map((v) => ({ value: v, label: t(`rcv.tab.${v}`) }))]}
      columns={columns}
      rowHref={href}
      newHref={allowed("receiving.create") ? `#${procurementPath("receiving", "new")}` : undefined}
      newLabel={t("rcv.new")}
      emptyTitle={t("rcv.empty")}
      emptyBody={t("rcv.emptyBody")}
      renderCard={(r) => (
        <a className="proc-mobile-card block" href={href(r)}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><p className="text-[11px] text-muted-foreground">{r.number} · {r.po_number}</p><p className="truncate font-medium">{r.supplier}</p></div>
            <ReceiptChip tab={r.tab} />
          </div>
          <p className="mt-2 truncate text-[11px]">{r.items.join(", ")} · {formatDate(r.received_at)}</p>
        </a>
      )}
    />
  );
}
