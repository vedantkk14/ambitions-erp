import { CalendarX, Link2, PackageSearch, Plus, Star, Trash2, Upload, ListPlus, PauseCircle } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../../components/ui/button";
import { DataState } from "../../../../components/ui/async-state";
import { DocListPage, type ListColumn } from "../../components/DocListPage";
import { KpiStrip } from "../../components/KpiStrip";
import { StatusChip } from "../../components/StatusChip";
import { StockLine } from "../../components/ItemPicker";
import { ConfirmDialog } from "../../components/Dialogs";
import { HiddenValue } from "../suppliers/SupplierDetail";
import { mappingsApi, itemsApi } from "../../api";
import { mappingsKey, useListQuery, useMappingActions } from "../../hooks/queries";
import { useMe } from "../../hooks/use-me";
import { useSearchParams } from "../../hooks/use-route";
import { procurementPath } from "../../routes";
import { formatDate, formatMoney, formatQty } from "../../lib/format";
import { cn } from "../../../../lib/utils";
import { t } from "../../i18n";
import type { Item, Mapping } from "../../types";

const base = (...rest: string[]) => `#${procurementPath("item-supplier-mapping", ...rest)}`;

export function MappingList() {
  const { can } = useMe();
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "supplier" ? "supplier" : "item";
  const status = params.get("status") ?? "";
  const actions = useMappingActions();
  const [toDelete, setToDelete] = useState<{ rows: Mapping[]; clear: () => void } | null>(null);
  const canEdit = can("mapping.edit");

  const columns: ListColumn<Mapping>[] = [
    view === "item"
      ? { id: "supplier", header: t("col.supplier"), sortKey: "supplierName", cell: (m) => <SupplierCell m={m} />, csv: (m) => `${m.supplierCode} ${m.supplierName}` }
      : { id: "item", header: t("col.item"), sortKey: "itemCode", cell: (m) => <div><a className="order-link" href={base(m.id)}>{m.itemCode}</a><p className="max-w-56 truncate text-[10px] text-muted-foreground">{m.itemName}</p></div>, csv: (m) => `${m.itemCode} ${m.itemName}` },
    { id: "supplierItemCode", header: t("col.supplierItemCode"), cell: (m) => m.supplierItemCode || "—", csv: (m) => m.supplierItemCode },
    { id: "uom", header: t("col.purchaseUom"), cell: (m) => <span>{m.purchaseUom}{m.conversion !== 1 && <span className="text-muted-foreground"> = {formatQty(m.conversion, m.baseUom)}</span>}</span>, csv: (m) => `${m.purchaseUom}=${m.conversion} ${m.baseUom}` },
    { id: "price", header: t("col.lastPrice"), sortKey: "lastPriceMinor", align: "end", cell: (m) => (m.lastPriceMinor == null ? <HiddenValue /> : <span className={cn(m.expired && "text-muted-foreground line-through")}>{formatMoney(m.lastPriceMinor, m.currency)}</span>), csv: (m) => (m.lastPriceMinor == null ? "" : `${m.currency} ${(m.lastPriceMinor / 100).toFixed(2)}`) },
    { id: "moq", header: t("col.moq"), align: "end", cell: (m) => formatQty(m.moq, m.purchaseUom), csv: (m) => String(m.moq) },
    { id: "lead", header: t("col.leadTime"), sortKey: "leadTimeDays", align: "end", cell: (m) => t("supplier.leadDays", { n: m.leadTimeDays }), csv: (m) => String(m.leadTimeDays) },
    { id: "valid", header: t("col.validTill"), sortKey: "validTill", cell: (m) => (m.expired ? <StatusChip status="Expired" label={t("mapping.expiredOn", { date: formatDate(m.validTill) })} /> : formatDate(m.validTill)), csv: (m) => m.validTill },
    {
      id: "preferred", header: t("mapping.preferred"),
      cell: (m) => m.preferred ? <StatusChip status="Preferred" label={t("mapping.preferred")} /> : canEdit ? (
        <Button size="sm" variant="ghost" className="!h-8" disabled={actions.setPreferred.isPending || m.supplierStatus === "Blacklisted"} onClick={() => actions.setPreferred.mutate(m.id)} aria-label={t("mapping.makePreferredFor", { item: m.itemCode, supplier: m.supplierName })}><Star size={13} />{t("mapping.makePreferred")}</Button>
      ) : null,
      csv: (m) => (m.preferred ? "yes" : "no"),
    },
  ];

  const groupBy = view === "item"
    ? (m: Mapping) => ({ key: m.itemId, label: <span><b className="font-medium">{m.itemCode}</b> · {m.itemName} <span className="text-muted-foreground">({m.baseUom})</span></span> })
    : (m: Mapping) => ({ key: m.supplierId, label: <span><b className="font-medium">{m.supplierCode}</b> · {m.supplierName} {m.supplierStatus !== "Active" && <StatusChip status={m.supplierStatus} />}</span> });

  const toggle = (
    <div className="segment" role="group" aria-label={t("mapping.view")}>
      <button type="button" data-state={view === "item" ? "active" : undefined} aria-pressed={view === "item"} onClick={() => setParams({ view: null, sort: null, page: null })}>{t("mapping.byItem")}</button>
      <button type="button" data-state={view === "supplier" ? "active" : undefined} aria-pressed={view === "supplier"} onClick={() => setParams({ view: "supplier", sort: null, page: null })}>{t("mapping.bySupplier")}</button>
    </div>
  );

  return (
    <>
      <DocListPage<Mapping>
        queryKey={mappingsKey}
        fetchList={mappingsApi.list}
        fetchCounts={mappingsApi.counts}
        extraParams={{ view }}
        title={t("nav.mapping")}
        icon={Link2}
        csvName="item-supplier-mapping"
        pageSize={15}
        kpis={(c, loading) => (
          <KpiStrip loading={loading} tiles={[
            { key: "all", label: t("mapping.kpiPairs"), value: c?.all, icon: Link2 },
            { key: "expired", label: t("mapping.kpiExpired"), value: c?.expired, icon: CalendarX, tone: "danger", active: status === "expired", onClick: () => setParams({ status: status === "expired" ? null : "expired", page: null }) },
            { key: "on_hold", label: t("mapping.kpiOnHold"), value: c?.on_hold, icon: PauseCircle, tone: "warning", active: status === "on_hold", onClick: () => setParams({ status: status === "on_hold" ? null : "on_hold", page: null }) },
            { key: "unmapped", label: t("mapping.kpiUnmapped"), value: c?.unmapped, icon: PackageSearch, tone: "warning", active: status === "unmapped", onClick: () => setParams({ status: status === "unmapped" ? null : "unmapped", page: null }) },
          ]} />
        )}
        statusTabs={[
          { value: "", label: t("common.all") },
          { value: "preferred", label: t("mapping.preferred") },
          { value: "expired", label: t("mapping.tabExpired") },
          { value: "on_hold", label: t("mapping.tabOnHold") },
          { value: "unmapped", label: t("mapping.tabUnmapped") },
        ]}
        filters={[{ key: "currency", label: t("col.currency"), options: ["AED", "USD", "EUR"].map((c) => ({ value: c, label: c })) }]}
        toolbarExtra={toggle}
        headerActions={canEdit && <>
          <Button size="sm" variant="outline" asChild><a href={base("import")}><Upload size={13} />{t("mapping.import")}</a></Button>
          <Button size="sm" variant="outline" asChild className="max-md:!hidden"><a href={base("bulk")}><ListPlus size={13} />{t("mapping.bulkAdd")}</a></Button>
        </>}
        columns={columns}
        groupBy={groupBy}
        rowHref={(m) => base(m.id)}
        newHref={canEdit ? base("new") : undefined}
        newLabel={t("mapping.new")}
        emptyTitle={t("mapping.empty")}
        emptyBody={t("mapping.emptyBody")}
        bulkActions={canEdit ? (rows, clear) => <Button size="sm" variant="outline" onClick={() => setToDelete({ rows, clear })}><Trash2 size={13} />{t("common.delete")}</Button> : undefined}
        override={status === "unmapped" ? <UnmappedItems canEdit={canEdit} search={params.get("q") ?? ""} /> : undefined}
        renderCard={(m) => (
          <div className="proc-mobile-card">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] text-muted-foreground">{m.itemCode}</p>
                <p className="truncate font-medium">{view === "item" ? m.itemName : m.supplierName}</p>
                <p className="truncate text-[12px] text-muted-foreground">{view === "item" ? m.supplierName : m.itemName}</p>
              </div>
              {m.preferred && <StatusChip status="Preferred" label={t("mapping.preferred")} />}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
              <span className="font-medium">{m.lastPriceMinor == null ? <HiddenValue /> : formatMoney(m.lastPriceMinor, m.currency)}</span>
              <span className="text-muted-foreground">/ {m.purchaseUom} · {t("supplier.leadDays", { n: m.leadTimeDays })}</span>
              {m.expired && <StatusChip status="Expired" label={t("mapping.expired")} />}
              {m.supplierStatus !== "Active" && <StatusChip status={m.supplierStatus} />}
            </div>
          </div>
        )}
      />
      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={t("mapping.deleteTitle", { n: toDelete?.rows.length ?? 0 })}
        description={t("mapping.deleteBody")}
        confirmLabel={t("common.delete")}
        danger
        onConfirm={async () => {
          for (const m of toDelete!.rows) await actions.remove.mutateAsync(m.id);
          toDelete!.clear();
          setToDelete(null);
        }}
      />
    </>
  );
}

function SupplierCell({ m }: { m: Mapping }) {
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0">
        <a className="order-link" href={base(m.id)}>{m.supplierName}</a>
        <p className="text-[10px] text-muted-foreground">{m.supplierCode}</p>
      </div>
      {m.supplierStatus !== "Active" && <StatusChip status={m.supplierStatus} />}
    </div>
  );
}

/** "Unmapped items" tab: items with no supplier, each with a quick "Map supplier" CTA. */
function UnmappedItems({ canEdit, search }: { canEdit: boolean; search: string }) {
  const q = useListQuery(["procurement", "items", "unmapped"], itemsApi.list, { unmapped: true, search: search || undefined, page_size: 100 });
  if (q.isPending) return <div className="skeleton mx-5 my-4 h-32" />;
  if (q.isError) return <DataState error onRetry={() => q.refetch()} />;
  if (!q.data.count) return <DataState title={t("mapping.allMapped")} />;
  return (
    <ul className="proc-unmapped">
      {q.data.results.map((i: Item) => (
        <li key={i.id}>
          <div className="min-w-0 flex-1">
            <p><b className="font-medium">{i.code}</b> · {i.name}</p>
            <p className="text-[11px] text-muted-foreground">{i.spec}</p>
            <StockLine item={i} compact />
          </div>
          {canEdit && <Button size="sm" asChild><a href={`${base("new")}?item=${i.id}`}><Plus size={13} />{t("mapping.mapSupplier")}</a></Button>}
        </li>
      ))}
    </ul>
  );
}
