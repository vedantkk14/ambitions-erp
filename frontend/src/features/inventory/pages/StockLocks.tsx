import { useState } from "react";
import { Lock } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Modal } from "../../../components/ui/dialog";
import { cn } from "../../../lib/utils";
import { DocListPage, type ListColumn } from "../../procurement/components/DocListPage";
import { StatusChip } from "../../procurement/components/StatusChip";
import { useMe } from "../../procurement/hooks/use-me";
import { useSearchParams } from "../../procurement/hooks/use-route";
import { formatMoney } from "../../procurement/lib/format";
import { locksApi, type LockRow } from "../api/locks";
import { locksKey, useLockSummary } from "../hooks";
import { exactTime, formatStockQty } from "../components";
import { relativeTime } from "../lib/inventory";
import { ReleaseDialog } from "./ReleaseDialog";
import { t } from "../i18n";
import { LOCK_STATUSES } from "../types";
import { SalesReservations } from "../components/SalesReservations";

const TONE = { Active: "info", "Partially issued": "warning", Issued: "success", Released: "neutral" } as const;
const isOpen = (l: LockRow) => l.status === "Active" || l.status === "Partially issued";
const Status = ({ lock }: { lock: LockRow }) => (
  <span className="inline-flex flex-wrap gap-1.5"><StatusChip status={lock.status} tone={TONE[lock.status]} />{lock.orphan && <StatusChip status="orphan" tone="danger" label={t("lock.orphan")} />}</span>
);
const MrLink = ({ lock }: { lock: LockRow }) => <a className="order-link" href={`#inventory/material-requests?mr=${lock.mrId}`}>{lock.mrNumber}</a>;

export function StockLocks() {
  const { can } = useMe();
  const summary = useLockSummary();
  const [params, setParams] = useSearchParams();
  const [viewing, setViewing] = useState<LockRow | null>(null);
  const [releasing, setReleasing] = useState<{ locks: LockRow[]; clear?: () => void } | null>(null);
  const orphan = params.get("orphan") ?? "";
  const s = summary.data;

  const columns: ListColumn<LockRow>[] = [
    { id: "number", header: t("lock.number"), sortKey: "number", cell: (l) => <span className="order-link">{l.number}</span>, csv: (l) => l.number },
    { id: "item", header: t("inv.col.material"), sortKey: "sku", cell: (l) => <span className="block max-w-48"><span className="font-medium">{l.sku}</span><span className="block truncate text-[11px] text-muted-foreground" title={l.name}>{l.name}</span></span>, csv: (l) => l.sku },
    { id: "batch", header: t("inv.col.batch"), cell: (l) => l.batch || "—", csv: (l) => l.batch },
    { id: "location", header: t("inv.col.location"), cell: (l) => l.location, csv: (l) => l.location },
    { id: "qty", header: t("lock.qty"), align: "end", cell: (l) => formatStockQty(l.qty, l.uom), csv: (l) => `${l.qty} ${l.uom}` },
    { id: "issued", header: t("lock.issued"), align: "end", cell: (l) => formatStockQty(l.qtyIssued, l.uom), csv: (l) => `${l.qtyIssued} ${l.uom}` },
    { id: "remaining", header: t("lock.remaining"), align: "end", sortKey: "remaining", cell: (l) => <b className="font-semibold">{formatStockQty(l.remaining, l.uom)}</b>, csv: (l) => `${l.remaining} ${l.uom}` },
    { id: "mr", header: t("lock.request"), cell: (l) => <span><MrLink lock={l} /><span className="block text-[11px] text-muted-foreground">{l.productionRequestId}</span></span>, csv: (l) => `${l.mrNumber} / ${l.productionRequestId}` },
    { id: "status", header: t("inv.col.status"), cell: (l) => <Status lock={l} />, csv: (l) => l.status },
    { id: "age", header: t("lock.age"), sortKey: "createdAt", cell: (l) => <time dateTime={l.createdAt} title={exactTime(l.createdAt)} className="text-muted-foreground">{relativeTime(l.createdAt)}</time>, csv: (l) => l.createdAt },
    ...(can("inventory.lock") ? [{ id: "act", header: "", cell: (l: LockRow) => isOpen(l) ? <Button size="sm" variant="outline" onClick={() => setReleasing({ locks: [l] })}>{t("lock.release")}</Button> : null }] : []),
  ];

  const kpis = [
    { key: "active", label: t("lock.kpi.active"), value: s ? String(s.active) : "—", active: !orphan, onClick: () => setParams({ orphan: null, status: null, page: null }) },
    { key: "value", label: t("lock.kpi.value"), value: s?.valueFils != null ? formatMoney(s.valueFils) : "—", active: false, onClick: undefined },
    { key: "partial", label: t("lock.kpi.partial"), value: s ? String(s.partial) : "—", active: false, onClick: undefined },
    { key: "orphans", label: t("lock.kpi.orphans"), value: s ? String(s.orphans) : "—", active: !!orphan, onClick: () => setParams({ orphan: orphan ? null : "1", status: null, page: null }) },
  ];

  return (
    <>
      <SalesReservations />
      <DocListPage<LockRow>
        queryKey={locksKey}
        fetchList={locksApi.list}
        fetchCounts={locksApi.counts}
        selectable={can("inventory.lock")}
        pageSize={12}
        title={t("lock.title")}
        icon={Lock}
        csvName="stock-locks"
        searchPlaceholder={t("lock.search")}
        extraParams={{ orphan: orphan || undefined }}
        statusTabs={[{ value: "", label: t("inv.tab.all") }, ...LOCK_STATUSES.map((x) => ({ value: x, label: x }))]}
        kpis={() => (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {kpis.map((k) => (
              <button key={k.key} type="button" onClick={k.onClick} disabled={!k.onClick} aria-pressed={k.onClick ? k.active : undefined} className={cn("dashboard-card inv-kpi text-start", k.active && "is-active")}>
                <p className="text-sm text-muted-foreground">{k.label}</p>
                <p className="mt-4 text-3xl font-semibold tracking-tight">{k.value}</p>
              </button>
            ))}
          </div>
        )}
        bulkActions={(rows, clear) => (
          <Button size="sm" disabled={!rows.some(isOpen)} onClick={() => setReleasing({ locks: rows.filter(isOpen), clear })}>{t("lock.releaseSelected")}</Button>
        )}
        columns={columns}
        onRowClick={setViewing}
        emptyTitle={t("lock.empty")}
        emptyBody={t("lock.emptyBody")}
        renderCard={(l) => (
          <div className="inv-card">
            <div className="flex items-center justify-between gap-2"><span className="order-link">{l.number}</span><Status lock={l} /></div>
            <p className="inv-card-qty">{formatStockQty(l.remaining, l.uom)}</p>
            <p className="truncate text-[13px] font-medium">{l.sku} · {l.name}</p>
            <p className="text-[11px] text-muted-foreground">{l.mrNumber} · {l.location}{l.batch && ` · ${l.batch}`} · {relativeTime(l.createdAt)}</p>
          </div>
        )}
      />
      <Modal open={!!viewing} onOpenChange={(o) => !o && setViewing(null)} title={viewing?.number ?? ""} description={viewing ? `${viewing.sku} · ${viewing.name}` : undefined} sheet side>
        {viewing && (
          <div className="inv-sheet">
            <Status lock={viewing} />
            <dl className="proc-meta is-plain">
              <div><dt>{t("lock.qty")}</dt><dd>{formatStockQty(viewing.qty, viewing.uom)}</dd></div>
              <div><dt>{t("lock.issued")}</dt><dd>{formatStockQty(viewing.qtyIssued, viewing.uom)}</dd></div>
              <div><dt>{t("lock.released")}</dt><dd>{formatStockQty(viewing.qtyReleased, viewing.uom)}</dd></div>
              <div><dt>{t("lock.remaining")}</dt><dd>{formatStockQty(viewing.remaining, viewing.uom)}</dd></div>
              <div><dt>{t("inv.col.location")}</dt><dd>{viewing.location}{viewing.batch && ` · ${viewing.batch}`}</dd></div>
              <div><dt>{t("lock.request")}</dt><dd><MrLink lock={viewing} /> · {viewing.productionRequestId}</dd></div>
              <div><dt>{t("lock.created")}</dt><dd>{exactTime(viewing.createdAt)} · {viewing.createdBy}</dd></div>
              {viewing.releasedAt && <div><dt>{t("lock.reason")}</dt><dd>{viewing.reason}<span className="block text-[11px] font-normal text-muted-foreground">{exactTime(viewing.releasedAt)} · {viewing.releasedBy}</span></dd></div>}
            </dl>
            {can("inventory.lock") && isOpen(viewing) && (
              <div className="inv-sticky-action"><Button className="w-full" onClick={() => { setReleasing({ locks: [viewing] }); setViewing(null); }}>{t("lock.release")}</Button></div>
            )}
          </div>
        )}
      </Modal>
      {releasing && <ReleaseDialog locks={releasing.locks} onClose={() => setReleasing(null)} onDone={releasing.clear} />}
    </>
  );
}
