import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShoppingCart } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { Modal } from "../../../../components/ui/dialog";
import { Banner } from "../../components/Field";
import { navigate } from "../../hooks/use-route";
import { formatDate, formatMoney, formatQty } from "../../lib/format";
import { procurementPath } from "../../routes";
import { poApi } from "./api";
import { t } from "./i18n";

/** On an evaluated RFQ: preview what each winning supplier gets, then make the drafts. */
export function CreatePos({ rfq, version }: { rfq: string; version: number }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const preview = useQuery({ queryKey: ["purchase", "orders", "preview", rfq, version], queryFn: () => poApi.preview(rfq), enabled: open });
  const create = useMutation({
    mutationFn: () => poApi.createFromRfq(rfq, version),
    onSuccess: async ({ orders }) => {
      await qc.invalidateQueries({ queryKey: ["purchase"] });
      setOpen(false);
      navigate(orders.length === 1 ? procurementPath("purchase-orders", orders[0].number) : procurementPath("purchase-orders"));
    },
  });
  const groups = preview.data ?? [];
  return (
    <>
      <Button size="sm" onClick={() => { create.reset(); setOpen(true); }}><ShoppingCart size={13} />{t("po.create")}</Button>
      <Modal open={open} onOpenChange={setOpen} title={t("po.createTitle")} description={t("po.createBody")} sheet>
        {create.error && <Banner tone="danger">{create.error.message}</Banner>}
        {preview.error ? <Banner tone="danger">{preview.error.message}</Banner>
          : preview.isPending ? <div className="skeleton h-24" />
          : groups.length === 0 ? <p className="text-sm text-muted-foreground">{t("po.nothingToOrder")}</p>
          : groups.map((g) => (
            <section key={g.supplier_code} className="mb-3 rounded-2xl border p-4 text-[13px]">
              <div className="flex justify-between gap-3"><b className="font-medium">{g.supplier_name}</b><span className="tabular-nums">{formatMoney(g.total_aed)}</span></div>
              <p className="text-[11px] text-muted-foreground">{[g.currency, g.payment_terms, g.delivery_terms, g.quote_ref].filter(Boolean).join(" · ")}</p>
              {g.lines.map((l) => (
                <p key={l.sku} className="mt-1 text-[12px]">{l.sku} · {formatQty(l.qty, l.uom)} · {formatMoney(l.total_aed)} · {t("po.expected")} {formatDate(l.expected_delivery)}</p>
              ))}
            </section>
          ))}
        <div className="proc-dialog-actions">
          <Button disabled={!groups.length || create.isPending} onClick={() => create.mutate()}>{t("po.createN", { n: groups.length })}</Button>
        </div>
      </Modal>
    </>
  );
}
