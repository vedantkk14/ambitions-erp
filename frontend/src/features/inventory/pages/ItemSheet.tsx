import { useState } from "react";
import { History, Upload } from "lucide-react";
import { Modal } from "../../../components/ui/dialog";
import { Button } from "../../../components/ui/button";
import { DataState } from "../../../components/ui/async-state";
import { formatMoney } from "../../procurement/lib/format";
import { navigate } from "../../procurement/hooks/use-route";
import { locationName } from "../api";
import { useItemLocks, useStockCard } from "../hooks";
import { StatusChip } from "../../procurement/components/StatusChip";
import { cn } from "../../../lib/utils";
import { exactTime, formatStockQty, movementLabel, Qty, ReorderNotSet, SignedQty, SourceDocLink, StockStatusChip } from "../components";
import { t } from "../i18n";
import type { InventoryItem } from "../types";
import { SalesReservations } from "../components/SalesReservations";

const TYPE_LABEL = { RM: "inv.type.RM", FG: "inv.type.FG", Consumable: "inv.type.Consumable", Spare: "inv.type.Spare" } as const;

/** Item summary and stock card: right drawer on desktop, bottom sheet on mobile. Radix traps focus. */
export function ItemSheet({ item, onClose, canImport, showValue }: { item: InventoryItem | null; onClose: () => void; canImport: boolean; showValue: boolean }) {
  const card = useStockCard(item?.id);
  const locks = useItemLocks(item?.id);
  const [tab, setTab] = useState<"stock" | "locks">("stock");
  return (
    <Modal open={!!item} onOpenChange={(o) => !o && onClose()} title={item?.name ?? ""} description={item ? `${item.sku} · ${t(TYPE_LABEL[item.type])}` : undefined} sheet side>
      {item && (
        <div className="inv-sheet">
          <div className="flex flex-wrap items-center gap-2">
            <StockStatusChip status={item.status} />
            {item.reorderLevel == null && <ReorderNotSet />}
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t("inv.col.available")}</p>
            <p className="inv-sheet-qty"><Qty qty={item.available} item={item} /></p>
          </div>
          {item.spec && <p className="text-sm text-muted-foreground">{item.spec}</p>}

          <dl className="proc-meta is-plain">
            <div><dt>{t("inv.col.onHand")}</dt><dd><Qty qty={item.onHand} item={item} /></dd></div>
            <div><dt>{t("inv.col.locked")}</dt><dd><Qty qty={item.locked} item={item} /></dd></div>
            <div><dt>{t("inv.col.inInspection")}</dt><dd><Qty qty={item.inInspection} item={item} /></dd></div>
            <div><dt>{t("inv.sheet.reorder")}</dt><dd>{item.reorderLevel == null ? t("inv.reorderNotSet") : formatStockQty(item.reorderLevel, item.uom)}</dd></div>
            {showValue && <div><dt>{t("inv.col.value")}</dt><dd>{formatMoney(item.valueFils)}</dd></div>}
            {showValue && <div><dt>{t("inv.sheet.unitCost")}</dt><dd>{formatMoney(item.unitCostFils)} / {item.uom}</dd></div>}
          </dl>

          <SalesReservations itemId={item.id} />

          <div className="proc-tabs !px-0" role="tablist">
            {(["stock", "locks"] as const).map((x) => (
              <button key={x} type="button" role="tab" aria-selected={tab === x} className={cn("proc-tab", tab === x && "is-active")} onClick={() => setTab(x)}>
                {t(x === "stock" ? "inv.sheet.tabStock" : "inv.sheet.tabLocks")}
              </button>
            ))}
          </div>

          {tab === "locks" ? (
            locks.isPending ? <div className="skeleton h-24" />
              : locks.isError ? <DataState error onRetry={() => locks.refetch()} />
              : !locks.data.length ? <p className="text-sm text-muted-foreground">{t("lock.empty")}</p>
              : (
                <ul className="inv-stockcard">
                  {locks.data.map((l) => (
                    <li key={l.id}>
                      <div>
                        <p className="font-medium">{l.number}</p>
                        <p className="text-[11px] text-muted-foreground">{l.location}{l.batch && ` · ${l.batch}`} · <a className="order-link" href={`#inventory/material-requests?mr=${l.mrId}`}>{l.mrNumber}</a></p>
                      </div>
                      <div className="text-end"><p className="tabular-nums">{formatStockQty(l.remaining, l.uom)}</p><StatusChip status={l.status} tone={l.orphan ? "danger" : "neutral"} /></div>
                    </li>
                  ))}
                </ul>
              )
          ) : (<>
          <section>
            <h3 className="proc-subhead">{t("inv.sheet.byLocation")}</h3>
            {item.stock.length === 0 ? <p className="text-sm text-muted-foreground">{t("inv.sheet.noStock")}</p> : (
              <table className="inv-sheet-table">
                <tbody>
                  {item.stock.map((s) => (
                    <tr key={`${s.location}|${s.batch}`}>
                      <th scope="row">
                        <span className="font-medium">{s.location}</span> <span className="text-muted-foreground">{locationName(s.location)}</span>
                        {s.batch && <span className="block text-[11px] text-muted-foreground">{t("inv.col.batch")} {s.batch}</span>}
                      </th>
                      <td><Qty qty={s.qty} item={item} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section>
            <h3 className="proc-subhead">{t("inv.sheet.card")}</h3>
            {card.isPending ? <div className="skeleton h-32" />
              : card.isError ? <DataState error onRetry={() => card.refetch()} />
              : !card.data.length ? <p className="text-sm text-muted-foreground">{t("ledger.empty")}</p>
              : (
                <ul className="inv-stockcard">
                  {card.data.map((m) => (
                    <li key={m.id}>
                      <div>
                        <p className="font-medium">{movementLabel(m.type)}</p>
                        <p className="text-[11px] text-muted-foreground">{exactTime(m.createdAt)} · {m.locationId}{m.batch && ` · ${m.batch}`}</p>
                        <p className="text-[11px]"><SourceDocLink doc={m.sourceDoc} /></p>
                      </div>
                      <div className="text-end">
                        <p><SignedQty qty={m.qty} uom={m.uom} /></p>
                        <p className="text-[11px] text-muted-foreground tabular-nums">{t("ledger.balance")} {formatStockQty(m.balance ?? 0, m.uom)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
          </section>
          </>)}

          <div className="flex flex-col gap-2">
            <Button variant="outline" className="w-full" onClick={() => { onClose(); navigate("inventory/ledger", { item: item.id }); }}>
              <History size={14} />{t("inv.sheet.openLedger")}
            </Button>
            {canImport && (
              <Button variant="outline" className="w-full" onClick={() => { onClose(); navigate("inventory/import"); }}>
                <Upload size={14} />{t("inv.sheet.importUpdate")}
              </Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
