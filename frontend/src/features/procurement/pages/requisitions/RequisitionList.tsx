import { CheckCircle2, Clock, FileText, Wallet } from "lucide-react";
import { DocListPage, type ListColumn } from "../../components/DocListPage";
import { KpiStrip } from "../../components/KpiStrip";
import { useMe } from "../../hooks/use-me";
import { useSearchParams } from "../../hooks/use-route";
import { formatCompactMoney, formatDate, formatMoney } from "../../lib/format";
import { procurementPath } from "../../routes";
import { useQuery } from "@tanstack/react-query";
import { requisitionsApi, type PrRow } from "./api";
import { PastChip, prKey, PR_STATUSES, PrStatusChip, statusText, usePrItems } from "./shared";
import { t } from "./i18n";

const href = (r: PrRow) => `#${procurementPath("requisitions", r.number)}`;
const open = (r: PrRow) => !["APPROVED", "ORDERED", "CLOSED", "CANCELLED"].includes(r.status);

const columns: ListColumn<PrRow>[] = [
  { id: "number", header: t("pr.number"), sortKey: "number", cell: (r) => <a className="order-link" href={href(r)}>{r.number}</a>, csv: (r) => r.number },
  { id: "purpose", header: t("pr.purpose"), cell: (r) => <div className="min-w-0"><p className="max-w-64 truncate">{r.purpose || "—"}</p><p className="max-w-64 truncate text-[10px] text-muted-foreground">{r.items.join(", ")}</p></div>, csv: (r) => r.purpose },
  { id: "requester", header: t("pr.requester"), cell: (r) => r.requested_by, csv: (r) => r.requested_by },
  { id: "priority", header: t("pr.priority"), cell: (r) => r.priority, csv: (r) => r.priority },
  { id: "required", header: t("pr.requiredBy"), sortKey: "requiredBy", cell: (r) => <span className="flex items-center gap-2">{formatDate(r.required_by)}{open(r) && <PastChip date={r.required_by} />}</span>, csv: (r) => r.required_by ?? "" },
  { id: "lines", header: t("pr.lines"), align: "end", cell: (r) => r.line_count, csv: (r) => String(r.line_count) },
  { id: "total", header: t("pr.total"), sortKey: "estTotal", align: "end", cell: (r) => formatMoney(r.est_total), csv: (r) => String(r.est_total / 100) },
  { id: "status", header: "Status", cell: (r) => <PrStatusChip status={r.status} />, csv: (r) => statusText(r.status) },
];

const fetchCounts = async (params: Parameters<typeof requisitionsApi.overview>[0]) => {
  const d = await requisitionsApi.overview(params);
  return { ...d.status_counts, est_value: d.est_value };
};

export function RequisitionList() {
  const { can } = useMe();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "";
  const items = usePrItems();
  const requesters = useQuery({ queryKey: [...prKey, "requesters"], queryFn: async () => (await requisitionsApi.overview()).requesters });
  const from = params.get("date_from") ?? "";
  const to = params.get("date_to") ?? "";
  const tile = (key: string, label: string, icon: typeof Clock, value: number, tone?: "warning") => ({
    key, label, icon, value, tone, active: status === key, onClick: () => setParams({ status: status === key ? null : key, page: null }),
  });

  return (
    <DocListPage<PrRow>
      queryKey={prKey}
      fetchList={requisitionsApi.list}
      fetchCounts={fetchCounts}
      title={t("pr.title")}
      icon={FileText}
      csvName="purchase-requisitions"
      searchPlaceholder={t("pr.search")}
      extraParams={{ date_from: from || undefined, date_to: to || undefined }}
      toolbarExtra={
        <>
          <a className="proc-filter text-[11px]" href={`#${procurementPath("requisitions", "drafts")}`}>{t("pr.draftsTab")}</a>
          {([["date_from", t("pr.from"), from], ["date_to", t("pr.to"), to]] as const).map(([key, label, value]) => (
            <label key={key} className="proc-filter flex items-center gap-1 text-[11px] text-muted-foreground">
              {label}<input type="date" className="proc-input" value={value} onChange={(e) => setParams({ [key]: e.target.value || null, page: null })} />
            </label>
          ))}
        </>
      }
      kpis={(c, loading) => (
        <KpiStrip loading={loading} tiles={[
          tile("DRAFT", statusText("DRAFT"), FileText, c?.DRAFT ?? 0),
          tile("SUBMITTED", statusText("SUBMITTED"), Clock, c?.SUBMITTED ?? 0, "warning"),
          tile("APPROVED", t("pr.kpi.awaiting"), CheckCircle2, c?.APPROVED ?? 0),
          { key: "value", label: t("pr.kpi.value"), icon: Wallet, value: formatCompactMoney(c?.est_value ?? 0) },
        ]} />
      )}
      statusTabs={[{ value: "", label: "All" }, ...PR_STATUSES.map((s) => ({ value: s, label: statusText(s) }))]}
      filters={[
        { key: "priority", label: t("pr.priority"), options: ["Normal", "High", "Urgent"].map((p) => ({ value: p, label: p })) },
        { key: "requester", label: t("pr.requester"), options: (requesters.data ?? []).map((n) => ({ value: n, label: n })) },
        { key: "item", label: t("pr.item"), options: (items.data ?? []).map((i) => ({ value: i.sku, label: i.sku })) },
      ]}
      columns={columns}
      rowHref={href}
      newHref={can("purchase_requisition.create") ? `#${procurementPath("requisitions", "new")}` : undefined}
      newLabel={t("pr.new")}
      emptyTitle={t("pr.empty")}
      emptyBody={t("pr.emptyBody")}
      renderCard={(r) => (
        <div className="proc-mobile-card">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] text-muted-foreground">{r.number} · {r.requested_by}</p>
              <p className="truncate font-medium">{r.purpose || r.items.join(", ")}</p>
            </div>
            <PrStatusChip status={r.status} />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
            <span>{formatMoney(r.est_total)}</span>
            <span>· {t("pr.requiredBy")} {formatDate(r.required_by)}</span>
            <span>· {r.priority}</span>
          </div>
        </div>
      )}
    />
  );
}
