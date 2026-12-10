import { useState } from "react";
import { ArrowDownToLine, Boxes, RotateCw, X } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Tip } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";
import { DocListPage, type ListColumn } from "../../procurement/components/DocListPage";
import { useMe } from "../../procurement/hooks/use-me";
import { useSearchParams } from "../../procurement/hooks/use-route";
import { formatMoney } from "../../procurement/lib/format";
import { inventoryApi, locationName } from "../api";
import { inventoryKey, useInventorySummary, useLocations, useRefreshInventory } from "../hooks";
import { relativeTime } from "../lib/inventory";
import { formatStockQty, Qty, ReorderNotSet, StockStatusChip } from "../components";
import { ItemSheet } from "./ItemSheet";
import { t } from "../i18n";
import { ITEM_TYPES, type InventoryItem } from "../types";

const TYPE_LABEL = { RM: "inv.type.RM", FG: "inv.type.FG", Consumable: "inv.type.Consumable", Spare: "inv.type.Spare" } as const;
const compactFmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const compactAed = (fils: number) => `AED ${compactFmt.format(fils / 100)}`;
const STATUS_LABEL = { available: "inv.status.available", low: "inv.status.low", out: "inv.status.out", check: "inv.status.check" } as const;
const FILTER_STATUSES = ["available", "low", "out"] as const;

export function InventoryOverview() {
  const { can } = useMe();
  const showValue = can("inventory.value");
  const summary = useInventorySummary();
  const locations = useLocations();
  const refresh = useRefreshInventory();
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<InventoryItem | null>(null);
  const status = params.get("status") ?? "";
  const inspection = params.get("inspection") ?? "";
  const importId = params.get("import") ?? "";

  const columns: ListColumn<InventoryItem>[] = [
    { id: "sku", header: t("inv.col.sku"), sortKey: "sku", cell: (i) => <span className="order-link">{i.sku}</span>, csv: (i) => i.sku },
    {
      id: "name", header: t("inv.col.material"), sortKey: "name",
      cell: (i) => <Tip label={i.name}><span className="block max-w-56 truncate font-medium" tabIndex={-1}>{i.name}</span></Tip>,
      csv: (i) => i.name,
    },
    { id: "spec", header: t("inv.col.spec"), cell: (i) => i.spec ? <span className="block max-w-48 truncate text-muted-foreground" title={i.spec}>{i.spec}</span> : <span className="text-muted-foreground">—</span>, csv: (i) => i.spec },
    {
      id: "location", header: t("inv.col.location"), sortKey: "location",
      cell: (i) => {
        const places = new Set(i.stock.map((s) => s.location)).size;
        return <span title={locationName(i.location)}>{i.location || "—"}{places > 1 && !params.get("location") && <span className="count-chip !inline-flex">+{places - 1}</span>}</span>;
      },
      csv: (i) => i.stock.map((s) => `${s.location}${s.batch ? `/${s.batch}` : ""}:${s.qty}`).join("; "),
    },
    ...(["onHand", "locked", "inInspection", "available"] as const).map((key): ListColumn<InventoryItem> => ({
      id: key, header: t(`inv.col.${key}`), sortKey: key, align: "end",
      cell: (i) => <Qty qty={i[key]} item={i} className={cn(key === "available" && "font-semibold", (key === "locked" || key === "inInspection") && !i[key] && "text-muted-foreground")} />,
      csv: (i) => `${i[key]} ${i.uom}`,
    })),
    {
      id: "onOrder", header: t("inv.col.onOrder"), align: "end",
      cell: (i) => <Qty qty={i.onOrder} item={i} className={i.onOrder ? undefined : "text-muted-foreground"} />,
      csv: (i) => `${i.onOrder} ${i.uom}`,
    },
    ...(showValue ? [{ id: "value", header: t("inv.col.value"), sortKey: "valueFils", align: "end" as const, cell: (i: InventoryItem) => formatMoney(i.valueFils), csv: (i: InventoryItem) => ((i.valueFils ?? 0) / 100).toFixed(2) }] : []),
    {
      id: "status", header: t("inv.col.status"),
      cell: (i) => <span className="inline-flex items-center gap-1.5"><StockStatusChip status={i.status} />{i.reorderLevel == null && i.status !== "check" && <ReorderNotSet />}</span>,
      csv: (i) => t(STATUS_LABEL[i.status]),
    },
  ];

  const s = summary.data;
  const dash = summary.isPending || summary.isError || !s;
  const kpis: { key: string; label: string; value: string; detail: string; active: boolean; onClick: () => void }[] = [
    {
      key: "value", label: t("inv.kpi.value"), value: dash || s.valueFils == null ? "—" : compactAed(s.valueFils),
      detail: dash ? "" : s.valueFils == null ? t("inv.kpi.valueHidden") : t("inv.kpi.valueDetail", { n: s.locations }),
      active: !status && !inspection, onClick: () => setParams({ status: null, inspection: null, page: null }),
    },
    {
      key: "low", label: t("inv.kpi.low"), value: dash ? "—" : String(s.low), detail: t("inv.kpi.lowDetail"),
      active: status === "low", onClick: () => setParams({ status: status === "low" ? null : "low", inspection: null, page: null }),
    },
    {
      key: "out", label: t("inv.kpi.out"), value: dash ? "—" : String(s.out), detail: t("inv.kpi.outDetail"),
      active: status === "out", onClick: () => setParams({ status: status === "out" ? null : "out", inspection: null, page: null }),
    },
    {
      key: "inspection", label: t("inv.kpi.inspection"), value: dash ? "—" : String(s.inInspection), detail: t("inv.kpi.inspectionDetail"),
      active: inspection === "1", onClick: () => setParams({ inspection: inspection ? null : "1", status: null, page: null }),
    },
  ];

  return (
    <>
      <DocListPage<InventoryItem>
        queryKey={inventoryKey}
        fetchList={inventoryApi.list}
        fetchCounts={inventoryApi.counts}
        tabParam="type"
        selectable={false}
        pageSize={12}
        title={t("inv.tableTitle")}
        icon={Boxes}
        csvName="inventory"
        searchPlaceholder={t("inv.search")}
        extraParams={{ import: importId || undefined }}
        topBar={({ exportCsv, count }) => (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-sm text-muted-foreground">{t("inv.description")}</p>
            <Button variant="outline" onClick={() => void exportCsv()} disabled={!count}>
              <ArrowDownToLine size={15} />
              {t("inv.exportCsv")}
            </Button>
          </div>
        )}
        kpis={() => (
          <>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {kpis.map((k) => (
                <button key={k.key} type="button" onClick={k.onClick} aria-pressed={k.active} className={cn("dashboard-card inv-kpi text-start", k.active && "is-active")}>
                  <p className="text-sm text-muted-foreground">{k.label}</p>
                  <p className="mt-4 text-3xl font-semibold tracking-tight">{k.value}</p>
                  <p className="mt-3 text-xs text-muted-foreground">{k.detail}</p>
                </button>
              ))}
            </div>
            {summary.isError && <p className="text-xs text-muted-foreground">{t("inv.kpi.error")} <button type="button" className="underline" onClick={() => summary.refetch()}>{t("inv.retry")}</button></p>}
            {importId && (
              <div className="proc-banner tone-info">
                <span className="flex-1">{t("inv.filteredByImport")}</span>
                <Button size="sm" variant="ghost" onClick={() => setParams({ import: null, page: null })}><X size={13} />{t("inv.showAll")}</Button>
              </div>
            )}
          </>
        )}
        statusTabs={[{ value: "", label: t("inv.tab.all") }, ...ITEM_TYPES.map((x) => ({ value: x, label: t(TYPE_LABEL[x]) }))]}
        filters={[
          { key: "location", label: t("inv.col.location"), options: (locations.data ?? []).map((l) => ({ value: l.code, label: l.code })) },
          { key: "status", label: t("inv.col.status"), options: FILTER_STATUSES.map((x) => ({ value: x, label: t(STATUS_LABEL[x]) })) },
          { key: "inspection", label: t("inv.col.inInspection"), options: [{ value: "1", label: t("inv.kpi.inspectionDetail") }] },
        ]}
        toolbarExtra={
          <span className="inv-updated">
            {t("inv.lastUpdated", { time: summary.dataUpdatedAt ? relativeTime(new Date(summary.dataUpdatedAt).toISOString()) : "—" })}
            <span aria-hidden="true">·</span>
            <button type="button" onClick={() => void refresh()} disabled={summary.isFetching}>
              <RotateCw size={12} className={summary.isFetching ? "animate-spin" : undefined} />{t("inv.refresh")}
            </button>
          </span>
        }
        columns={columns}
        onRowClick={setSelected}
        emptyTitle={t("inv.empty")}
        emptyBody={t("inv.emptyBody")}
        renderCard={(i) => (
          <div className="inv-card">
            <div className="flex items-center justify-between gap-2">
              <span className="order-link">{i.sku}</span>
              <StockStatusChip status={i.status} />
            </div>
            <p className="inv-card-qty">{formatStockQty(i.available, i.uom)}</p>
            <p className="text-[11px] text-muted-foreground">{t("inv.col.onHand")} {formatStockQty(i.onHand, i.uom)} · {t("inv.col.locked")} {formatStockQty(i.locked, i.uom)}{i.inInspection > 0 && ` · ${t("inv.col.inInspection")} ${formatStockQty(i.inInspection, i.uom)}`}{i.onOrder > 0 && ` · ${t("inv.col.onOrder")} ${formatStockQty(i.onOrder, i.uom)}`}</p>
            <p className="truncate text-[13px] font-medium">{i.name}</p>
            <p className="text-[11px] text-muted-foreground">{locationName(i.location)}{showValue && i.valueFils != null && ` · ${formatMoney(i.valueFils)}`}</p>
          </div>
        )}
      />
      <ItemSheet item={selected} onClose={() => setSelected(null)} canImport={can("inventory.import")} showValue={showValue} />
    </>
  );
}
