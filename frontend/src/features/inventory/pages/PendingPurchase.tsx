import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ShoppingCart } from "lucide-react";
import { DataState } from "../../../components/ui/async-state";
import { Button } from "../../../components/ui/button";
import { Modal } from "../../../components/ui/dialog";
import { Banner } from "../../procurement/components/Field";
import { StatusChip } from "../../procurement/components/StatusChip";
import { useMe } from "../../procurement/hooks/use-me";
import { navigate } from "../../procurement/hooks/use-route";
import { formatDate } from "../../procurement/lib/format";
import { requisitionsApi } from "../../procurement/pages/requisitions/api";
import { usePrMutation } from "../../procurement/pages/requisitions/shared";
import { t as tp } from "../../procurement/pages/requisitions/i18n";
import { procurementPath } from "../../procurement/routes";
import { useShortages } from "../hooks";
import { formatStockQty } from "../components";
import { t } from "../i18n";
import "../inventory.css";

function PreviewDialog({ ids, open, onClose }: { ids: string[]; open: boolean; onClose: () => void }) {
  const preview = useQuery({ queryKey: ["pr-preview", ids], queryFn: () => requisitionsApi.preview(ids), enabled: open && ids.length > 0, gcTime: 0 });
  const create = usePrMutation(() => requisitionsApi.fromShortages(ids));
  return (
    <Modal open={open} onOpenChange={(o) => !o && onClose()} title={tp("pr.previewTitle")} description={tp("pr.previewBody")} sheet>
      {create.isError && <Banner tone="danger">{create.error.message}</Banner>}
      {preview.isPending ? <div className="skeleton h-20" />
        : preview.isError ? <Banner tone="danger">{preview.error.message}</Banner>
        : (
          <ul className="inv-stockcard">
            {preview.data.map((l) => (
              <li key={l.item_ref} className="flex-wrap items-center">
                <span><b className="font-medium">{l.sku}</b><span className="block text-[11px] text-muted-foreground">{l.sources.join(", ")} · {tp("pr.requiredBy")} {formatDate(l.required_by)}</span></span>
                <b className="tabular-nums">{formatStockQty(l.qty, l.uom)}</b>
              </li>
            ))}
          </ul>
        )}
      <div className="proc-dialog-actions">
        <Button variant="outline" onClick={onClose}>{tp("pr.done")}</Button>
        <Button disabled={!preview.data?.length || create.isPending}
          onClick={() => create.mutate(undefined, { onSuccess: (pr) => navigate(procurementPath("requisitions", pr.number)) })}>
          {tp("pr.create")}
        </Button>
      </div>
    </Modal>
  );
}

/** `#procurement/pending-purchase`: open shortages grouped by item, turned into requisitions. */
export function PendingPurchase() {
  const query = useShortages();
  const { can } = useMe();
  const canCreate = can("purchase_requisition.create");
  const [picked, setPicked] = useState<string[]>([]);
  const [preview, setPreview] = useState(false);
  const free = (query.data ?? []).flatMap((g) => g.lines).filter((l) => l.status === "Pending purchase").map((l) => l.id);
  const selected = picked.filter((id) => free.includes(id));
  const toggle = (ids: string[], on: boolean) => setPicked((p) => on ? [...new Set([...p, ...ids])] : p.filter((x) => !ids.includes(x)));

  return (
    <div className="proc-page">
      <section className="dashboard-card proc-list-card">
        <div className="proc-list-head">
          <div className="card-heading"><div><span className="card-icon"><ShoppingCart size={13} /></span><h2>{t("short.title")}</h2>{query.data && <span className="count-chip">{query.data.length}</span>}</div></div>
          {canCreate && <div className="proc-list-actions"><Button size="sm" disabled={!selected.length} onClick={() => setPreview(true)}>{tp("pr.preview", { n: selected.length })}</Button></div>}
        </div>
        {query.isPending ? <div className="skeleton mx-6 mb-6 h-32" />
          : query.isError ? <DataState error onRetry={() => query.refetch()} />
          : !query.data.length ? <DataState title={t("short.empty")} />
          : query.data.map((g) => {
            const open = g.lines.filter((l) => l.status === "Pending purchase").map((l) => l.id);
            return (
              <details key={g.itemId} className="inv-short">
                <summary>
                  <ChevronDown size={14} aria-hidden="true" />
                  {canCreate && <input type="checkbox" className="proc-check" aria-label={t("short.select", { name: g.sku })} disabled={!open.length}
                    checked={!!open.length && open.every((id) => selected.includes(id))}
                    onClick={(e) => e.stopPropagation()} onChange={(e) => toggle(open, e.target.checked)} />}
                  <span className="min-w-0 flex-1"><span className="font-medium">{g.sku}</span><span className="block truncate text-[11px] text-muted-foreground">{g.name}</span></span>
                  <span className="text-end"><b className="tabular-nums">{formatStockQty(g.qty, g.uom)}</b><span className="block text-[11px] text-muted-foreground">{t("short.summary", { date: formatDate(g.requiredBy), n: g.mrCount })}</span></span>
                </summary>
                <ul className="inv-stockcard">
                  {g.lines.map((l) => (
                    <li key={l.id} className="flex-wrap items-center">
                      <span className="flex items-center gap-2">
                        {canCreate && <input type="checkbox" className="proc-check" aria-label={t("short.select", { name: l.mrNumber })} disabled={l.status !== "Pending purchase"}
                          checked={selected.includes(l.id)} onChange={(e) => toggle([l.id], e.target.checked)} />}
                        <span><a className="order-link" href={`#inventory/material-requests?mr=${l.mrId}`}>{l.mrNumber}</a><span className="block text-[11px] text-muted-foreground">{l.source.type} {l.source.ref} · {t("mr.requiredBy")} {formatDate(l.requiredBy)} · {l.priority}</span></span>
                      </span>
                      <span className="flex items-center gap-3">
                        {l.prNumber && <a className="order-link" href={`#${procurementPath("requisitions", l.prNumber)}`}>{l.prNumber}</a>}
                        <StatusChip status={l.status} tone={l.status === "Pending purchase" ? "warning" : "info"} /><span className="tabular-nums">{formatStockQty(l.qty, l.uom)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
      </section>
      <PreviewDialog ids={selected} open={preview} onClose={() => setPreview(false)} />
    </div>
  );
}
