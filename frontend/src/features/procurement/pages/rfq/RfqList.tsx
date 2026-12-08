import { useQuery } from "@tanstack/react-query";
import { AlarmClock, CheckCircle2, Clock, Mail, Scale } from "lucide-react";
import { DocListPage, type ListColumn } from "../../components/DocListPage";
import { KpiStrip } from "../../components/KpiStrip";
import { StatusChip } from "../../components/StatusChip";
import { useMe } from "../../hooks/use-me";
import { useSearchParams } from "../../hooks/use-route";
import { formatDate } from "../../lib/format";
import { procurementPath } from "../../routes";
import { usePrItems } from "../requisitions/shared";
import { rfqApi, type RfqRow } from "./api";
import { RFQ_STATUSES, RfqChip, rfqKey, statusText } from "./shared";
import { t } from "./i18n";

const href = (r: RfqRow) => `#${procurementPath("rfqs", r.number)}`;
const due = (r: RfqRow) => <span className="flex items-center gap-2">{formatDate(r.reply_by)}{r.overdue && <StatusChip status="overdue" tone="danger" label={t("rfq.overdue")} />}</span>;

const columns: ListColumn<RfqRow>[] = [
  { id: "number", header: t("rfq.number"), sortKey: "number", cell: (r) => <a className="order-link" href={href(r)}>{r.number}</a>, csv: (r) => r.number },
  { id: "title", header: t("rfq.subject"), cell: (r) => <div className="min-w-0"><p className="max-w-64 truncate">{r.title}</p><p className="max-w-64 truncate text-[10px] text-muted-foreground">{r.items.join(", ")}</p></div>, csv: (r) => r.title },
  { id: "suppliers", header: t("rfq.supplier"), cell: (r) => <span className="block max-w-56 truncate">{r.suppliers.join(", ") || "—"}</span>, csv: (r) => r.suppliers.join("; ") },
  { id: "replies", header: t("rfq.replies"), align: "end", cell: (r) => `${r.replied} / ${r.suppliers.length}`, csv: (r) => `${r.replied}/${r.suppliers.length}` },
  { id: "replyBy", header: t("rfq.replyBy"), sortKey: "replyBy", cell: due, csv: (r) => r.reply_by },
  { id: "status", header: "Status", cell: (r) => <RfqChip status={r.status} />, csv: (r) => statusText(r.status) },
];

const fetchCounts = async (params: Parameters<typeof rfqApi.overview>[0]) => {
  const d = await rfqApi.overview(params);
  return { ...d.status_counts, awaiting: d.awaiting, ready: d.ready, overdue: d.overdue };
};

export function RfqList() {
  const { can } = useMe();
  const [params, setParams] = useSearchParams();
  const items = usePrItems();
  const suppliers = useQuery({ queryKey: [...rfqKey, "names"], queryFn: async () => (await rfqApi.overview()).suppliers });
  const replyBy = params.get("reply_by") ?? "";
  const status = params.get("status") ?? "";
  const toggle = (value: string) => () => setParams({ status: status === value ? null : value, page: null });
  return (
    <DocListPage<RfqRow>
      queryKey={rfqKey}
      fetchList={rfqApi.list}
      fetchCounts={fetchCounts}
      title={t("rfq.title")}
      icon={Mail}
      csvName="rfqs"
      searchPlaceholder={t("rfq.search")}
      extraParams={{ reply_by: replyBy || undefined }}
      toolbarExtra={
        <label className="proc-filter flex items-center gap-1 text-[11px] text-muted-foreground">
          {t("rfq.replyByUpTo")}<input type="date" className="proc-input" value={replyBy} onChange={(e) => setParams({ reply_by: e.target.value || null, page: null })} />
        </label>
      }
      kpis={(c, loading) => (
        <KpiStrip loading={loading} tiles={[
          { key: "awaiting", label: t("rfq.kpi.awaiting"), icon: Clock, value: c?.awaiting ?? 0 },
          { key: "ready", label: t("rfq.kpi.ready"), icon: Scale, value: c?.ready ?? 0, active: status === "ALL_RECEIVED", onClick: toggle("ALL_RECEIVED") },
          { key: "overdue", label: t("rfq.kpi.overdue"), icon: AlarmClock, value: c?.overdue ?? 0, tone: "warning" },
          { key: "evaluated", label: t("rfq.kpi.evaluated"), icon: CheckCircle2, value: c?.EVALUATED ?? 0, active: status === "EVALUATED", onClick: toggle("EVALUATED") },
        ]} />
      )}
      statusTabs={[{ value: "", label: "All" }, ...RFQ_STATUSES.map((s) => ({ value: s, label: statusText(s) }))]}
      filters={[
        { key: "supplier", label: t("rfq.supplier"), options: (suppliers.data ?? []).map((n) => ({ value: n, label: n })) },
        { key: "item", label: t("rfq.item"), options: (items.data ?? []).map((i) => ({ value: i.sku, label: i.sku })) },
      ]}
      columns={columns}
      rowHref={href}
      newHref={can("rfq.create") ? `#${procurementPath("rfqs", "new")}` : undefined}
      newLabel={t("rfq.new")}
      emptyTitle={t("rfq.empty")}
      emptyBody={t("rfq.emptyBody")}
      renderCard={(r) => (
        <div className="proc-mobile-card">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><p className="text-[11px] text-muted-foreground">{r.number}</p><p className="truncate font-medium">{r.title}</p></div>
            <RfqChip status={r.status} />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
            <span>{t("rfq.replies")} {r.replied} / {r.suppliers.length}</span>{due(r)}
          </div>
        </div>
      )}
    />
  );
}
