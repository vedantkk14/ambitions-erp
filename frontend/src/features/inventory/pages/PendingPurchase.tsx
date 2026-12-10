import { ChevronDown, ShoppingCart } from "lucide-react";
import { DataState } from "../../../components/ui/async-state";
import { Button } from "../../../components/ui/button";
import { StatusChip } from "../../procurement/components/StatusChip";
import { formatDate } from "../../procurement/lib/format";
import { useShortages } from "../hooks";
import { formatStockQty } from "../components";
import { t } from "../i18n";
import "../inventory.css";

/** `#procurement/pending-purchase`: open shortages grouped by item. Read-only until Stage 4. */
export function PendingPurchase() {
  const query = useShortages();
  return (
    <div className="proc-page">
      <section className="dashboard-card proc-list-card">
        <div className="proc-list-head">
          <div className="card-heading"><div><span className="card-icon"><ShoppingCart size={13} /></span><h2>{t("short.title")}</h2>{query.data && <span className="count-chip">{query.data.length}</span>}</div></div>
          <div className="proc-list-actions"><Button size="sm" disabled title={t("short.createHint")}>{t("short.create")}</Button></div>
        </div>
        {query.isPending ? <div className="skeleton mx-6 mb-6 h-32" />
          : query.isError ? <DataState error onRetry={() => query.refetch()} />
          : !query.data.length ? <DataState title={t("short.empty")} />
          : query.data.map((g) => (
            <details key={g.itemId} className="inv-short">
              <summary>
                <ChevronDown size={14} aria-hidden="true" />
                <span className="min-w-0 flex-1"><span className="font-medium">{g.sku}</span><span className="block truncate text-[11px] text-muted-foreground">{g.name}</span></span>
                <span className="text-end"><b className="tabular-nums">{formatStockQty(g.qty, g.uom)}</b><span className="block text-[11px] text-muted-foreground">{t("short.summary", { date: formatDate(g.requiredBy), n: g.mrCount })}</span></span>
              </summary>
              <ul className="inv-stockcard">
                {g.lines.map((l) => (
                  <li key={l.id} className="flex-wrap items-center">
                    <span><a className="order-link" href={`#inventory/material-requests?mr=${l.mrId}`}>{l.mrNumber}</a><span className="block text-[11px] text-muted-foreground">{l.source.type} {l.source.ref} · {t("mr.requiredBy")} {formatDate(l.requiredBy)} · {l.priority}</span></span>
                    <span className="flex items-center gap-3"><StatusChip status={l.status} tone="warning" /><span className="tabular-nums">{formatStockQty(l.qty, l.uom)}</span></span>
                  </li>
                ))}
              </ul>
            </details>
          ))}
      </section>
    </div>
  );
}
