import { History, X } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { DocListPage, type ListColumn } from "../../procurement/components/DocListPage";
import { useMe } from "../../procurement/hooks/use-me";
import { useSearchParams } from "../../procurement/hooks/use-route";
import { formatMoney } from "../../procurement/lib/format";
import { ledgerApi, locationName } from "../api";
import { ledgerKey, useItemOptions, useLocations } from "../hooks";
import { exactTime, formatStockQty, movementLabel, SignedQty, SourceDocLink } from "../components";
import { t } from "../i18n";
import { MOVEMENT_TYPES, type LedgerRow } from "../types";

/** `#inventory/ledger`: every stock movement. Running balance appears for one item + location. */
export function StockLedger() {
  const { can } = useMe();
  const [params, setParams] = useSearchParams();
  const items = useItemOptions();
  const locations = useLocations();
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const showBalance = !!(params.get("item") && params.get("location"));

  const columns: ListColumn<LedgerRow>[] = [
    { id: "date", header: t("ledger.date"), cell: (m) => <time dateTime={m.createdAt} className="whitespace-nowrap">{exactTime(m.createdAt)}</time>, csv: (m) => m.createdAt },
    { id: "item", header: t("inv.col.material"), cell: (m) => <span className="block max-w-56"><span className="order-link">{m.sku}</span><span className="block truncate text-[11px] text-muted-foreground" title={m.name}>{m.name}</span></span>, csv: (m) => m.sku },
    { id: "location", header: t("inv.col.location"), cell: (m) => <span title={locationName(m.locationId)}>{m.locationId}</span>, csv: (m) => m.locationId },
    { id: "batch", header: t("inv.col.batch"), cell: (m) => m.batch || <span className="text-muted-foreground">—</span>, csv: (m) => m.batch },
    { id: "type", header: t("ledger.type"), cell: (m) => movementLabel(m.type), csv: (m) => m.type },
    { id: "qty", header: t("ledger.qty"), align: "end", cell: (m) => <SignedQty qty={m.qty} uom={m.uom} />, csv: (m) => `${m.qty} ${m.uom}` },
    ...(showBalance ? [{ id: "balance", header: t("ledger.balance"), align: "end" as const, cell: (m: LedgerRow) => formatStockQty(m.balance ?? 0, m.uom), csv: (m: LedgerRow) => `${m.balance} ${m.uom}` }] : []),
    ...(can("inventory.value") ? [{ id: "cost", header: t("ledger.cost"), align: "end" as const, cell: (m: LedgerRow) => formatMoney(m.unitCost), csv: (m: LedgerRow) => ((m.unitCost ?? 0) / 100).toFixed(2) }] : []),
    { id: "doc", header: t("ledger.source"), cell: (m) => <SourceDocLink doc={m.sourceDoc} />, csv: (m) => m.sourceDoc.id },
    { id: "by", header: t("ledger.by"), cell: (m) => m.createdBy, csv: (m) => m.createdBy },
  ];

  return (
    <DocListPage<LedgerRow>
      queryKey={ledgerKey}
      fetchList={ledgerApi.list}
      selectable={false}
      pageSize={20}
      tabParam="tab"
      title={t("ledger.title")}
      icon={History}
      csvName="stock-ledger"
      searchPlaceholder={t("ledger.search")}
      extraParams={{ from: from || undefined, to: to || undefined }}
      filters={[
        { key: "item", label: t("inv.col.material"), options: items.data ?? [] },
        { key: "location", label: t("inv.col.location"), options: (locations.data ?? []).map((l) => ({ value: l.code, label: l.code })) },
        { key: "type", label: t("ledger.type"), options: MOVEMENT_TYPES.map((x) => ({ value: x, label: movementLabel(x) })) },
      ]}
      toolbarExtra={
        <span className="inv-dates">
          <label>{t("ledger.from")}<input type="date" className="proc-select" value={from} max={to || undefined} onChange={(e) => setParams({ from: e.target.value || null, page: null })} /></label>
          <label>{t("ledger.to")}<input type="date" className="proc-select" value={to} min={from || undefined} onChange={(e) => setParams({ to: e.target.value || null, page: null })} /></label>
          {(from || to) && <Button variant="ghost" size="sm" onClick={() => setParams({ from: null, to: null, page: null })}><X size={13} />{t("ledger.clearDates")}</Button>}
        </span>
      }
      columns={columns}
      emptyTitle={t("ledger.empty")}
      emptyBody={t("ledger.emptyBody")}
      renderCard={(m) => (
        <div className="inv-card">
          <div className="flex items-center justify-between gap-2"><span className="order-link">{m.sku}</span><SignedQty qty={m.qty} uom={m.uom} /></div>
          <p className="text-[13px] font-medium">{movementLabel(m.type)} · {m.locationId}{m.batch && ` · ${m.batch}`}</p>
          <p className="text-[11px] text-muted-foreground">{exactTime(m.createdAt)} · {m.sourceDoc.id}{showBalance && ` · ${t("ledger.balance")} ${formatStockQty(m.balance ?? 0, m.uom)}`}</p>
        </div>
      )}
    />
  );
}
