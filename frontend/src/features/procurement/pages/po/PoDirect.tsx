import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { DataState } from "../../../../components/ui/async-state";
import { formatStockQty } from "../../../inventory/components";
import { Banner, Field, FormSection } from "../../components/Field";
import { navigate } from "../../hooks/use-route";
import { formatDate } from "../../lib/format";
import { procurementPath } from "../../routes";
import { rfqApi } from "../rfq/api";
import { poApi } from "./api";
import { t } from "./i18n";
import "../../../inventory/inventory.css";

/** An order without an RFQ, from approved requisition lines, with the reason why. */
export function PoDirect() {
  const qc = useQueryClient();
  const lines = useQuery({ queryKey: ["purchase", "orders", "open-lines"], queryFn: rfqApi.openLines });
  const [picked, setPicked] = useState<number[]>([]);
  const [supplier, setSupplier] = useState("");
  const [reason, setReason] = useState("");
  const [short, setShort] = useState(false);
  const refs = [...new Set((lines.data ?? []).filter((l) => picked.includes(l.line_id)).map((l) => l.item_ref))].sort();
  const suppliers = useQuery({ queryKey: ["purchase", "orders", "suppliers", refs], queryFn: () => rfqApi.suppliers(refs), enabled: refs.length > 0 });
  const create = useMutation({
    mutationFn: () => poApi.direct({ pr_line_ids: picked, supplier, reason: reason.trim() }),
    onSuccess: async (po) => {
      await qc.invalidateQueries({ queryKey: ["purchase"] });
      // Straight to the editor: prices and dates usually need filling in.
      navigate(procurementPath("purchase-orders", po.number, "edit"));
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 5) { setShort(true); return; }
    if (!create.isPending) create.mutate();
  };

  return (
    <form className="proc-page" onSubmit={submit}>
      <a href={`#${procurementPath("purchase-orders")}`} className="proc-back"><ArrowLeft size={14} className="rtl:rotate-180" />{t("po.title")}</a>
      <h2 className="proc-detail-h">{t("po.directTitle")}</h2>
      <Banner>{t("po.directHint")}</Banner>
      {create.error && <Banner tone="danger">{create.error.message}</Banner>}

      <section className="dashboard-card">
        <h3 className="proc-subhead">{t("po.pickLines")}</h3>
        {lines.isPending ? <div className="skeleton h-24" />
          : lines.isError ? <DataState error onRetry={() => lines.refetch()} title={t("po.pickLines")} />
          : lines.data.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">{t("po.noOpenLines")}</p>
          : (
            <ul className="inv-stockcard">
              {lines.data.map((l) => (
                <li key={l.line_id}>
                  <label className="proc-check-row min-w-0 flex-1">
                    <input type="checkbox" className="proc-check" checked={picked.includes(l.line_id)}
                      onChange={(e) => { setSupplier(""); setPicked(e.target.checked ? [...picked, l.line_id] : picked.filter((x) => x !== l.line_id)); }} />
                    <span className="min-w-0">
                      <span className="font-medium">{l.sku} · {l.name}</span>
                      <span className="block text-[11px] text-muted-foreground">{l.pr_number} · {formatStockQty(l.qty, l.uom)} · {t("po.requiredBy")} {formatDate(l.required_by)}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
      </section>

      <FormSection title={t("po.pickSupplier")}>
        <Field label={t("po.pickSupplier")} required>
          <select className="proc-select" required value={supplier} disabled={!picked.length} onChange={(e) => setSupplier(e.target.value)}>
            <option value="">{t("po.chooseSupplier")}</option>
            {(suppliers.data ?? []).map((s) => <option key={s.code} value={s.code}>{s.name} ({s.currency})</option>)}
          </select>
        </Field>
        <Field label={t("po.directReason")} required wide error={short && reason.trim().length < 5 ? t("po.reasonMin") : undefined}>
          <textarea className="proc-input py-2" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </FormSection>

      <div className="proc-form-bar justify-end">
        <div className="flex gap-2"><Button type="submit" disabled={!picked.length || !supplier || create.isPending}>{t("po.createDraft")}</Button></div>
      </div>
    </form>
  );
}
