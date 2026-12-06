import { Upload } from "lucide-react";
import { Modal } from "../../../components/ui/dialog";
import { Button } from "../../../components/ui/button";
import { formatMoney } from "../../procurement/lib/format";
import { navigate } from "../../procurement/hooks/use-route";
import { locationName } from "../api";
import { relativeTime } from "../lib/inventory";
import { exactTime, formatStockQty, ReorderNotSet, StockStatusChip } from "../components";
import { t } from "../i18n";
import type { InventoryItem } from "../types";

const TYPE_LABEL = { RM: "inv.type.RM", FG: "inv.type.FG", Consumable: "inv.type.Consumable", Spare: "inv.type.Spare" } as const;

/** Item summary: right drawer on desktop, bottom sheet on mobile. Radix traps focus. */
export function ItemSheet({ item, onClose, canImport, showValue }: { item: InventoryItem | null; onClose: () => void; canImport: boolean; showValue: boolean }) {
  return (
    <Modal open={!!item} onOpenChange={(o) => !o && onClose()} title={item?.name ?? ""} description={item ? `${item.sku} · ${t(TYPE_LABEL[item.type])}` : undefined} sheet side>
      {item && (
        <div className="inv-sheet">
          <div className="flex flex-wrap items-center gap-2">
            <StockStatusChip status={item.status} />
            {item.reorderLevel == null && <ReorderNotSet />}
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t("inv.sheet.onHand")}</p>
            <p className="inv-sheet-qty">{formatStockQty(item.qty, item.uom)}</p>
            {item.qty < 0 && <p className="proc-error">{t("inv.sheet.negative")}</p>}
          </div>
          {item.spec && <p className="text-sm text-muted-foreground">{item.spec}</p>}

          <section>
            <h3 className="proc-subhead">{t("inv.sheet.byLocation")}</h3>
            <table className="inv-sheet-table">
              <tbody>
                {item.stock.map((s) => (
                  <tr key={s.location}>
                    <th scope="row"><span className="font-medium">{s.location}</span> <span className="text-muted-foreground">{locationName(s.location)}</span></th>
                    <td>{formatStockQty(s.qty, item.uom)}</td>
                  </tr>
                ))}
                {item.stock.length > 1 && (
                  <tr className="is-total"><th scope="row">{t("inv.sheet.total")}</th><td>{formatStockQty(item.qty, item.uom)}</td></tr>
                )}
              </tbody>
            </table>
          </section>

          <dl className="proc-meta is-plain">
            {showValue && <div><dt>{t("inv.col.value")}</dt><dd>{formatMoney(item.valueFils)}</dd></div>}
            {showValue && <div><dt>{t("inv.sheet.unitCost")}</dt><dd>{formatMoney(item.unitCostFils)} / {item.uom}</dd></div>}
            <div><dt>{t("inv.sheet.reorder")}</dt><dd>{item.reorderLevel == null ? t("inv.reorderNotSet") : formatStockQty(item.reorderLevel, item.uom)}</dd></div>
            <div><dt>{t("inv.sheet.incoming")}</dt><dd>{item.incomingQty ? formatStockQty(item.incomingQty, item.uom) : "—"}</dd></div>
            <div><dt>{t("inv.col.updated")}</dt><dd>{relativeTime(item.updatedAt)}<span className="block text-[11px] font-normal text-muted-foreground">{exactTime(item.updatedAt)}</span></dd></div>
          </dl>

          {canImport && (
            <Button variant="outline" className="w-full" onClick={() => { onClose(); navigate("inventory/import"); }}>
              <Upload size={14} />{t("inv.sheet.importUpdate")}
            </Button>
          )}
        </div>
      )}
    </Modal>
  );
}
