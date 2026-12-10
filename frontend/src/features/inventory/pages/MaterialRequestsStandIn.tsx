import { useState } from "react";
import { DataState } from "../../../components/ui/async-state";
import { Button } from "../../../components/ui/button";
import { Banner } from "../../procurement/components/Field";
import { ConfirmDialog } from "../../procurement/components/Dialogs";
import { StatusChip } from "../../procurement/components/StatusChip";
import { useSearchParams } from "../../procurement/hooks/use-route";
import { formatDate } from "../../procurement/lib/format";
import { useCancelMr, useMaterialRequests } from "../hooks";
import { formatStockQty } from "../components";
import { CheckLockButton, MrLineChips, MrStatusChip } from "../mr/MrStock";
import { t } from "../i18n";

/** TEMPORARY: replaced by Production's Material Request page. */
export function MaterialRequestsStandIn() {
  const query = useMaterialRequests();
  const cancel = useCancelMr();
  const [params, setParams] = useSearchParams();
  const [cancelling, setCancelling] = useState<{ id: string; number: string } | null>(null);
  const only = params.get("mr");

  if (query.isPending) return <div className="dashboard-card"><div className="skeleton h-48" /></div>;
  if (query.isError) return <div className="dashboard-card"><DataState error onRetry={() => query.refetch()} /></div>;
  const list = query.data.filter((m) => !only || m.id === only);

  return (
    <div className="proc-page">
      <Banner tone="warning">{t("mr.standIn")}</Banner>
      {cancel.isError && <Banner tone="danger">{cancel.error.message}</Banner>}
      {!!cancel.data?.warnings.length && <Banner tone="warning">{cancel.data.warnings.join(" ")}</Banner>}
      {only && <div><Button variant="ghost" size="sm" onClick={() => setParams({ mr: null })}>{t("mr.showAll")}</Button></div>}
      {!list.length && <div className="dashboard-card"><DataState title={t("mr.empty")} /></div>}
      {list.map((mr) => (
        <section key={mr.id} className="dashboard-card inv-mr" aria-label={mr.number}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">{mr.number}</h2>
              <p className="text-[11px] text-muted-foreground">{mr.productionRequestId} · {mr.source.type} {mr.source.ref} · {t("mr.requiredBy")} {formatDate(mr.requiredBy)} · {mr.priority}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {mr.status === "Open" ? <MrStatusChip status={mr.material.status} /> : <StatusChip status={mr.status} tone="danger" />}
              <CheckLockButton mrId={mr.id} mrNumber={mr.number} disabled={mr.status !== "Open"} />
              {mr.status === "Open" && <Button size="sm" variant="ghost" onClick={() => setCancelling(mr)}>{t("mr.cancel")}</Button>}
            </div>
          </div>
          <ul className="inv-stockcard">
            {mr.lines.map((line) => {
              const info = mr.lineItems[line.id];
              const material = mr.material.lines.find((l) => l.mrLineId === line.id)!;
              return (
                <li key={line.id} className="flex-wrap items-center">
                  <span><span className="font-medium">{info.sku}</span> <span className="text-muted-foreground">{info.name}</span></span>
                  <span className="flex flex-wrap items-center gap-3">
                    <MrLineChips line={material} uom={info.uom} />
                    <span className="tabular-nums">{formatStockQty(line.qty, line.uom)}{line.uom !== info.uom && ` (${formatStockQty(material.required, info.uom)})`}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <ConfirmDialog
        open={!!cancelling}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={t("mr.cancelTitle", { number: cancelling?.number ?? "" })}
        description={t("mr.cancelBody")}
        confirmLabel={t("mr.cancel")}
        danger
        onConfirm={() => { cancel.mutate(cancelling!.id); setCancelling(null); }}
      />
    </div>
  );
}
