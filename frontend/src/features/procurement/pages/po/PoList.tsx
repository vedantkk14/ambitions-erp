import { useQuery } from "@tanstack/react-query";
import { AlarmClock, Banknote, Clock, ShoppingCart, Truck } from "lucide-react";
import { DocListPage, type ListColumn } from "../../components/DocListPage";
import { KpiStrip } from "../../components/KpiStrip";
import { useSearchParams } from "../../hooks/use-route";
import { formatCompactMoney, formatDate, formatMoney } from "../../lib/format";
import { procurementPath } from "../../routes";
import { allowed, poApi, type PoRow } from "./api";
import { OverdueChip, PO_STATUSES, PoChip, poKey, statusText } from "./shared";
import { t } from "./i18n";

const href = (r: PoRow) => `#${procurementPath("purchase-orders", r.number)}`;
const expected = (r: PoRow) => <span className="flex items-center gap-2">{formatDate(r.expected_delivery)}{r.overdue && <OverdueChip />}</span>;

const columns: ListColumn<PoRow>[] = [
  { id: "number", header: t("po.number"), sortKey: "number", cell: (r) => <a className="order-link" href={href(r)}>{r.number}{r.revision_no > 0 && ` · ${t("po.rev", { n: r.revision_no })}`}</a>, csv: (r) => r.number },
  { id: "supplier", header: t("po.supplier"), sortKey: "supplier", cell: (r) => <span className="block max-w-56 truncate">{r.supplier}</span>, csv: (r) => r.supplier },
  { id: "items", header: t("po.items"), cell: (r) => <span className="block max-w-48 truncate">{r.items.join(", ")}</span>, csv: (r) => r.items.join("; ") },
  { id: "total", header: t("po.total"), sortKey: "totalAed", align: "end", cell: (r) => formatMoney(r.total, r.currency), csv: (r) => `${r.currency} ${(r.total / 100).toFixed(2)}` },
  { id: "expected", header: t("po.expected"), sortKey: "expectedDelivery", cell: expected, csv: (r) => r.expected_delivery ?? "" },
  { id: "buyer", header: t("po.buyer"), cell: (r) => r.buyer, csv: (r) => r.buyer },
  { id: "status", header: t("po.status"), cell: (r) => <PoChip status={r.status} />, csv: (r) => statusText(r.status) },
];

export function PoList() {
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "";
  const overdue = params.get("overdue") === "true";
  const from = params.get("date_from") ?? "";
  const to = params.get("date_to") ?? "";
  const all = useQuery({ queryKey: [...poKey, "options"], queryFn: async () => (await poApi.list({ page_size: 100 })).results });
  const board = useQuery({ queryKey: [...poKey, "board"], queryFn: () => poApi.overview() });
  const options = (values: string[]) => [...new Set(values)].sort().map((v) => ({ value: v, label: v }));
  const toggle = (value: string) => () => setParams({ status: status === value ? null : value, overdue: null, page: null });
  const date = (key: string, value: string, label: string) => (
    <label className="proc-filter flex items-center gap-1 text-[11px] text-muted-foreground">
      {label}<input type="date" className="proc-input" value={value} onChange={(e) => setParams({ [key]: e.target.value || null, page: null })} />
    </label>
  );
  return (
    <DocListPage<PoRow>
      queryKey={poKey}
      fetchList={poApi.list}
      fetchCounts={async (p) => (await poApi.overview(p)).status_counts}
      title={t("po.title")}
      icon={ShoppingCart}
      csvName="purchase-orders"
      searchPlaceholder={t("po.search")}
      extraParams={{ overdue: overdue ? "true" : undefined, date_from: from || undefined, date_to: to || undefined }}
      toolbarExtra={<>{date("date_from", from, t("po.from"))}{date("date_to", to, t("po.to"))}</>}
      kpis={() => (
        <KpiStrip loading={board.isPending} tiles={[
          { key: "pending", label: t("po.kpi.pending"), icon: Clock, value: board.data?.pending_approval ?? 0, active: status === "PENDING_APPROVAL", onClick: toggle("PENDING_APPROVAL") },
          { key: "awaiting", label: t("po.kpi.awaiting"), icon: Truck, value: board.data?.awaiting_delivery ?? 0, active: status === "SENT", onClick: toggle("SENT") },
          { key: "overdue", label: t("po.kpi.overdue"), icon: AlarmClock, tone: "warning", value: board.data?.overdue ?? 0, active: overdue, onClick: () => setParams({ overdue: overdue ? null : "true", status: null, page: null }) },
          { key: "value", label: t("po.kpi.value"), icon: Banknote, value: formatCompactMoney(board.data?.open_value_aed ?? 0) },
        ]} />
      )}
      statusTabs={[{ value: "", label: "All" }, ...PO_STATUSES.map((s) => ({ value: s, label: statusText(s) }))]}
      filters={[
        { key: "supplier", label: t("po.supplier"), options: options((all.data ?? []).map((r) => r.supplier)) },
        { key: "buyer", label: t("po.buyer"), options: options((all.data ?? []).map((r) => r.buyer)) },
        { key: "item", label: t("po.item"), options: options((all.data ?? []).flatMap((r) => r.items)) },
      ]}
      columns={columns}
      rowHref={href}
      newHref={allowed("purchase_order.create") ? `#${procurementPath("purchase-orders", "new")}` : undefined}
      newLabel={t("po.direct")}
      emptyTitle={t("po.empty")}
      emptyBody={t("po.emptyBody")}
      renderCard={(r) => (
        <a className="proc-mobile-card block" href={href(r)}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><p className="text-[11px] text-muted-foreground">{r.number}</p><p className="truncate font-medium">{r.supplier}</p></div>
            <PoChip status={r.status} />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            {expected(r)}<b className="font-medium tabular-nums">{formatMoney(r.total, r.currency)}</b>
          </div>
        </a>
      )}
    />
  );
}
