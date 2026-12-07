import { AlertTriangle, ArrowUpRight, Ban, CalendarX, ChartColumn, CircleCheck, Link2, PackageSearch, Plus } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { KpiCard } from "../../../components/dashboard/KpiCard";
import { CardSkeleton, DataState } from "../../../components/ui/async-state";
import { StatusChip } from "../components/StatusChip";
import { useProcurementDashboard } from "../hooks/queries";
import { useMe } from "../hooks/use-me";
import { navigate } from "../hooks/use-route";
import { procurementPath } from "../routes";
import { formatDate, formatQty } from "../lib/format";
import { t } from "../i18n";
import type { Kpi } from "../../../types";

const suppliersHref = (q = "") => `#${procurementPath("suppliers")}${q}`;
const mappingHref = (q = "") => `#${procurementPath("item-supplier-mapping")}${q}`;

/** Procurement overview built only from Suppliers and Item-Supplier Mapping. */
export function ProcurementDashboard() {
  const { data, isPending, isError, refetch } = useProcurementDashboard();
  const { can } = useMe();

  if (isError) return <div className="dashboard-card"><DataState error onRetry={() => refetch()} /></div>;

  const kpi = (id: string, label: string, value: number, caption: string, trend: Kpi["trend"] = "neutral", variant: Kpi["variant"] = "default"): Kpi =>
    ({ id, label, value: String(value), caption, description: caption, module: "Reporting", variant, trend, points: [] });

  const k = data?.kpis;
  const tiles: { kpi: Kpi; icon: LucideIcon; href: string }[] = k ? [
    { kpi: kpi("active", t("dash.activeSuppliers"), k.activeSuppliers, t("dash.activeSuppliersCap"), "positive", "dark"), icon: CircleCheck, href: suppliersHref("?status=Active") },
    { kpi: kpi("inactive", t("dash.inactiveSuppliers"), k.inactiveSuppliers, t("dash.inactiveSuppliersCap"), k.inactiveSuppliers ? "warning" : "neutral"), icon: Ban, href: suppliersHref() },
    { kpi: kpi("docs", t("dash.docAlerts"), k.docAlerts, t("dash.docAlertsCap"), k.docAlerts ? "warning" : "positive"), icon: AlertTriangle, href: suppliersHref("?doc_alert=1") },
    { kpi: kpi("pairs", t("dash.mappings"), k.mappings, t("dash.mappingsCap")), icon: Link2, href: mappingHref() },
    { kpi: kpi("expired", t("dash.expiredPrices"), k.expiredPrices, t("dash.expiredPricesCap"), k.expiredPrices ? "warning" : "positive"), icon: CalendarX, href: mappingHref("?status=expired") },
    { kpi: kpi("unmapped", t("dash.unmappedItems"), k.unmappedItems, t("dash.unmappedItemsCap"), k.unmappedItems ? "warning" : "positive"), icon: PackageSearch, href: mappingHref("?status=unmapped") },
  ] : [];

  const heading = (Icon: LucideIcon, title: string, count?: number) => (
    <div className="card-heading"><div><span className="card-icon"><Icon size={13} /></span><h2>{title}</h2>{count !== undefined && <span className="count-chip">{count}</span>}</div></div>
  );

  return (
    <div className="proc-page">
      <div className="proc-dash-kpis">
        {isPending ? Array.from({ length: 6 }, (_, i) => <CardSkeleton key={i} />) :
          tiles.map((x) => <KpiCard key={x.kpi.id} kpi={x.kpi} icon={x.icon} onClick={() => navigate(x.href.slice(1))} />)}
      </div>

      <div className="dashboard-grid">
        <section className="dashboard-card proc-dash-half">
          {heading(AlertTriangle, t("dash.expiringDocs"), data?.expiringDocs.length)}
          {isPending ? <div className="skeleton mt-4 h-32" /> : data!.expiringDocs.length === 0 ? <DataState title={t("dash.noExpiring")} /> : (
            <ul className="proc-dash-list">
              {data!.expiringDocs.slice(0, 6).map((d) => (
                <li key={`${d.supplierId}-${d.docType}`}>
                  <a href={`#${procurementPath("suppliers", d.supplierId)}?tab=documents`} className="proc-dash-link">
                    <div className="min-w-0">
                      <p className="truncate text-[12px] font-medium">{d.supplier}</p>
                      <p className="text-[11px] text-muted-foreground">{d.docType} · {formatDate(d.expiry)}</p>
                    </div>
                    <StatusChip status={d.days < 0 ? "Expired" : "Expiring"} label={d.days < 0 ? t("doc.expiredAgo", { n: -d.days }) : t("doc.expiresIn", { n: d.days })} />
                  </a>
                </li>
              ))}
            </ul>
          )}
          {data && data.expiringDocs.length > 6 && <ViewAll href={suppliersHref("?doc_alert=1")} />}
        </section>

        <section className="dashboard-card proc-dash-half">
          {heading(CalendarX, t("dash.expiredPricesList"), data?.expiredPrices.length)}
          {isPending ? <div className="skeleton mt-4 h-32" /> : data!.expiredPrices.length === 0 ? <DataState title={t("dash.noExpiredPrices")} /> : (
            <ul className="proc-dash-list">
              {data!.expiredPrices.slice(0, 6).map((m) => (
                <li key={m.id}>
                  <a href={`#${procurementPath("item-supplier-mapping", m.id)}`} className="proc-dash-link">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2"><span className="order-link">{m.itemCode}</span><span className="truncate text-[12px]">{m.itemName}</span></p>
                      <p className="truncate text-[11px] text-muted-foreground">{m.supplierName}</p>
                    </div>
                    <StatusChip status="Expired" label={t("doc.expiredAgo", { n: m.days })} />
                  </a>
                </li>
              ))}
            </ul>
          )}
          {data && data.expiredPrices.length > 6 && <ViewAll href={mappingHref("?status=expired")} />}
        </section>

        <section className="dashboard-card proc-dash-half">
          {heading(PackageSearch, t("dash.unmappedList"), data?.unmappedItems.length)}
          {isPending ? <div className="skeleton mt-4 h-32" /> : data!.unmappedItems.length === 0 ? <DataState title={t("mapping.allMapped")} /> : (
            <ul className="proc-dash-list">
              {data!.unmappedItems.slice(0, 6).map((i) => (
                <li key={i.id} className="proc-dash-link">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2"><span className="order-link">{i.code}</span><span className="truncate text-[12px]">{i.name}</span></p>
                    <p className="text-[11px] text-muted-foreground">{t("stock.available")} {formatQty(i.available, i.baseUom)}</p>
                  </div>
                  {can("mapping.edit") && (
                    <a className="attention-link inline-flex shrink-0 items-center gap-1 text-[11px]" href={`${mappingHref("/new")}?item=${i.id}`}><Plus size={12} />{t("mapping.mapSupplier")}</a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="dashboard-card proc-dash-half">
          {heading(ChartColumn, t("dash.suppliersByCategory"))}
          {isPending ? <div className="skeleton mt-4 h-48" /> : (
            <div className="mt-4 h-56" role="img" aria-label={t("dash.categoryChartLabel", { list: data!.suppliersByCategory.map((c) => `${c.category} ${c.count}`).join(", ") })}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data!.suppliersByCategory} layout="vertical" margin={{ left: 8, right: 16 }}>
                  <XAxis type="number" hide allowDecimals={false} />
                  <YAxis type="category" dataKey="category" width={92} axisLine={false} tickLine={false} tick={{ fill: "var(--chart-label)", fontSize: 10 }} />
                  <Tooltip cursor={{ fill: "var(--chart-hover)" }} content={({ active, payload }) => active && payload?.[0] ? (
                    <div className="chart-tooltip"><p className="font-medium">{String(payload[0].payload.category)}</p><p>{t("dash.supplierCount", { n: Number(payload[0].value) })}</p></div>
                  ) : null} />
                  <Bar dataKey="count" fill="#432774" radius={[0, 8, 8, 0]} barSize={14} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function ViewAll({ href }: { href: string }) {
  return <a className="attention-link mt-3 inline-flex items-center gap-1 text-[11px]" href={href}>{t("dash.viewAll")}<ArrowUpRight size={12} /></a>;
}
