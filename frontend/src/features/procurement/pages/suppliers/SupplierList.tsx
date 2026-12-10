import { AlertTriangle, Ban, CircleCheck, PauseCircle, Truck } from "lucide-react";
import { DocListPage, type ListColumn } from "../../components/DocListPage";
import { KpiStrip } from "../../components/KpiStrip";
import { StatusChip } from "../../components/StatusChip";
import { suppliersApi } from "../../api";
import { suppliersKey, useLookups } from "../../hooks/queries";
import { useMe } from "../../hooks/use-me";
import { useSearchParams } from "../../hooks/use-route";
import { procurementPath } from "../../routes";
import { t } from "../../i18n";
import { supplierStatusSchema, type Supplier } from "../../types";
import { statusLabel } from "./supplier-labels";

const COUNTRIES = ["United Arab Emirates", "China", "India", "Germany"];

export function DocAlertChip({ s }: { s: Pick<Supplier, "docAlert"> }) {
  if (!s.docAlert) return null;
  return <StatusChip status={s.docAlert === "expired" ? "Expired" : "Expiring"} label={t(s.docAlert === "expired" ? "supplier.docsExpired" : "supplier.docsExpiring")} />;
}

const columns: ListColumn<Supplier>[] = [
  { id: "code", header: t("col.code"), sortKey: "code", cell: (s) => <a className="order-link" href={`#${procurementPath("suppliers", s.id)}`}>{s.code}</a>, csv: (s) => s.code },
  {
    id: "name", header: t("col.supplier"), sortKey: "name",
    cell: (s) => <div className="min-w-0"><p className="max-w-64 truncate font-medium">{s.name}</p><p className="text-[10px] text-muted-foreground">{[s.city, s.country].filter(Boolean).join(", ")}</p></div>,
    csv: (s) => s.name,
  },
  { id: "type", header: t("col.type"), cell: (s) => s.type, csv: (s) => s.type },
  { id: "categories", header: t("col.categories"), cell: (s) => <span className="block max-w-44 truncate">{s.categories.join(", ")}</span>, csv: (s) => s.categories.join("; ") },
  { id: "trn", header: t("col.trn"), cell: (s) => s.trn || <span className="text-muted-foreground">—</span>, csv: (s) => s.trn },
  { id: "terms", header: t("col.terms"), cell: (s) => `${s.currency} · ${s.paymentTerms}`, csv: (s) => `${s.currency} ${s.paymentTerms}` },
  { id: "lead", header: t("col.leadTime"), sortKey: "leadTimeDays", align: "end", cell: (s) => t("supplier.leadDays", { n: s.leadTimeDays }), csv: (s) => String(s.leadTimeDays) },
  { id: "docs", header: t("col.docs"), cell: (s) => <DocAlertChip s={s} />, csv: (s) => s.docAlert ?? "" },
  { id: "status", header: t("col.status"), cell: (s) => <StatusChip status={s.status} label={statusLabel(s.status)} />, csv: (s) => s.status },
];

export function SupplierList() {
  const lookups = useLookups();
  const { can } = useMe();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "";
  return (
    <DocListPage<Supplier>
      queryKey={suppliersKey}
      fetchList={suppliersApi.list}
      fetchCounts={suppliersApi.counts}
      title={t("nav.suppliers")}
      icon={Truck}
      csvName="suppliers"
      kpis={(c, loading) => (
        <KpiStrip loading={loading} tiles={[
          { key: "Active", label: t("status.active"), value: c?.Active ?? 0, icon: CircleCheck, active: status === "Active", onClick: () => setParams({ status: status === "Active" ? null : "Active", page: null }) },
          { key: "On hold", label: t("status.onHold"), value: c?.["On hold"] ?? 0, icon: PauseCircle, tone: "warning", active: status === "On hold", onClick: () => setParams({ status: status === "On hold" ? null : "On hold", page: null }) },
          { key: "Blacklisted", label: t("status.blacklisted"), value: c?.Blacklisted ?? 0, icon: Ban, tone: "danger", active: status === "Blacklisted", onClick: () => setParams({ status: status === "Blacklisted" ? null : "Blacklisted", page: null }) },
          { key: "docs", label: t("supplier.kpiDocs"), value: c?.doc_alert ?? 0, icon: AlertTriangle, tone: "warning", active: params.get("doc_alert") === "1", onClick: () => setParams({ doc_alert: params.get("doc_alert") ? null : "1", page: null }) },
        ]} />
      )}
      statusTabs={[{ value: "", label: t("common.all") }, ...supplierStatusSchema.options.map((s) => ({ value: s, label: statusLabel(s) }))]}
      filters={[
        { key: "category", label: t("col.category"), options: (lookups.data?.categories ?? []).map((c) => ({ value: c, label: c })) },
        { key: "country", label: t("col.country"), options: COUNTRIES.map((c) => ({ value: c, label: c })) },
        { key: "doc_alert", label: t("col.docs"), options: [{ value: "1", label: t("supplier.docsAlertFilter") }] },
      ]}
      columns={columns}
      rowHref={(s) => `#${procurementPath("suppliers", s.id)}`}
      newHref={can("supplier.edit") ? `#${procurementPath("suppliers", "new")}` : undefined}
      newLabel={t("supplier.new")}
      emptyTitle={t("supplier.empty")}
      emptyBody={t("supplier.emptyBody")}
      renderCard={(s) => (
        <div className="proc-mobile-card">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] text-muted-foreground">{s.code} · {s.country}</p>
              <p className="truncate font-medium">{s.name}</p>
            </div>
            <StatusChip status={s.status} label={statusLabel(s.status)} />
          </div>
          <p className="mt-1 text-[12px] text-muted-foreground">{s.categories.join(", ")}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
            <span>{s.currency} · {s.paymentTerms}</span>
            <span>· {t("supplier.leadDays", { n: s.leadTimeDays })}</span>
            <DocAlertChip s={s} />
          </div>
        </div>
      )}
    />
  );
}
